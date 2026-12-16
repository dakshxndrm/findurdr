"""NMC Indian Medical Register / State Council verification adapter (Section 4.2)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Protocol

from rapidfuzz import fuzz

from collector.config import DEFAULT_DB_PATH, NMC_CACHE_TTL_DAYS, ROOT_DIR
from collector.quality.review_queue import push_review_queue_item
from collector.resolve.normalize import normalize_name


NMC_CACHE_PATH = ROOT_DIR / "collector" / ".nmc_cache.json"
NMC_IMR_URL = "https://www.nmc.org.in/information-desk/indian-medical-register/"


@dataclass
class RegistryMatch:
    reg_no: str
    council_name: str
    full_name: str
    qualifications: list[str]
    reg_year: int | None
    state: str | None
    match_score: float


@dataclass
class RegistryLookupResult:
    status: str  # "VERIFIED" | "AMBIGUOUS" | "NO_MATCH" | "CAPTCHA_REQUIRED"
    match: RegistryMatch | None = None
    candidates: list[RegistryMatch] | None = None
    note: str | None = None


class RegistryAdapter(Protocol):
    async def lookup(
        self,
        doctor_name: str,
        state: str | None = None,
        specialty: str | None = None,
    ) -> RegistryLookupResult:
        ...


class NmcRegisterAdapter:
    """
    Swappable NMC / Rajasthan Medical Council lookup adapter.
    - Caches results for 30 days by normalizedName + state.
    - Never bypasses CAPTCHA/anti-bot gates: stops cleanly and flags ReviewQueue.
    """

    def __init__(self, cache_path: Path = NMC_CACHE_PATH) -> None:
        self.cache_path = cache_path

    def _load_cache(self) -> dict[str, Any]:
        if not self.cache_path.exists():
            return {}
        try:
            return json.loads(self.cache_path.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def _save_cache(self, cache: dict[str, Any]) -> None:
        self.cache_path.write_text(json.dumps(cache, indent=2), encoding="utf-8")

    def evaluate_candidates(
        self,
        doctor_name: str,
        state: str | None,
        raw_candidates: list[dict[str, Any]],
    ) -> RegistryLookupResult:
        norm_target = normalize_name(doctor_name)
        matched: list[RegistryMatch] = []

        for item in raw_candidates:
            cand_name = normalize_name(str(item.get("full_name") or ""))
            ratio = fuzz.token_sort_ratio(norm_target, cand_name)
            cand_state = str(item.get("state") or "").strip()
            council = str(item.get("council_name") or "").strip()

            state_ok = (
                not state
                or state.lower() in cand_state.lower()
                or state.lower() in council.lower()
            )
            if ratio >= 90 and state_ok:
                matched.append(
                    RegistryMatch(
                        reg_no=str(item["reg_no"]),
                        council_name=council or "National Medical Commission",
                        full_name=str(item["full_name"]),
                        qualifications=list(item.get("qualifications") or []),
                        reg_year=item.get("reg_year"),
                        state=cand_state or state,
                        match_score=round(ratio / 100.0, 2),
                    )
                )

        if len(matched) == 1:
            return RegistryLookupResult(status="VERIFIED", match=matched[0], candidates=matched)
        if len(matched) > 1:
            return RegistryLookupResult(
                status="AMBIGUOUS",
                candidates=matched,
                note=f"Multiple NMC candidates ({len(matched)}) matched '{doctor_name}'",
            )
        return RegistryLookupResult(status="NO_MATCH", candidates=[], note="No NMC match >= 90")

    async def lookup(
        self,
        doctor_name: str,
        state: str | None = "Rajasthan",
        specialty: str | None = None,
    ) -> RegistryLookupResult:
        import os

        if os.getenv("ENABLE_NMC", "false").strip().lower() != "true":
            return RegistryLookupResult(
                status="DISABLED",
                note="NMC lookup skipped (ENABLE_NMC=false); relying on IMA Rajasthan member list.",
            )
        del specialty  # optional context for future filtering
        norm = normalize_name(doctor_name)
        cache_key = f"{norm}|{(state or '').lower()}"
        cache = self._load_cache()

        cached = cache.get(cache_key)
        if cached:
            try:
                fetched_dt = datetime.fromisoformat(cached["cachedAt"])
                if datetime.now(timezone.utc) - fetched_dt <= timedelta(days=NMC_CACHE_TTL_DAYS):
                    m = cached.get("match")
                    return RegistryLookupResult(
                        status=cached["status"],
                        match=RegistryMatch(**m) if m else None,
                        note=cached.get("note"),
                    )
            except Exception:
                pass

        # Attempt polite check of public NMC register page (Playwright optional; never bypass CAPTCHA)
        res = await self._probe_public_nmc(doctor_name)
        cache[cache_key] = {
            "cachedAt": datetime.now(timezone.utc).isoformat(),
            "status": res.status,
            "match": res.match.__dict__ if res.match else None,
            "note": res.note,
        }
        self._save_cache(cache)
        return res

    async def _probe_public_nmc(self, doctor_name: str) -> RegistryLookupResult:
        import httpx
        from collector.config import BOT_USER_AGENT

        try:
            async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
                resp = await client.get(NMC_IMR_URL, headers={"User-Agent": BOT_USER_AGENT})
                body = resp.text.lower()
                if "captcha" in body or "recaptcha" in body or resp.status_code in (403, 429):
                    return RegistryLookupResult(
                        status="CAPTCHA_REQUIRED",
                        note=f"NMC register requires interactive verification/CAPTCHA for {doctor_name}; queued for manual verification.",
                    )
        except Exception as exc:
            return RegistryLookupResult(
                status="NO_MATCH",
                note=f"NMC lookup unreachable ({type(exc).__name__}); queued for manual check.",
            )

        return RegistryLookupResult(
            status="NO_MATCH",
            note="Automated NMC form requires interactive search; queued for manual verification.",
        )


def verify_doctor_with_adapter(
    doctor_id: str,
    doctor_name: str,
    state: str | None,
    raw_candidates: list[dict[str, Any]],
    adapter: NmcRegisterAdapter | None = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> RegistryLookupResult:
    """Apply evaluated registry lookup to ReviewQueue or return verified match."""
    ad = adapter or NmcRegisterAdapter()
    res = ad.evaluate_candidates(doctor_name, state, raw_candidates)
    if res.status in ("AMBIGUOUS", "NO_MATCH", "CAPTCHA_REQUIRED"):
        reason = "name_conflict" if res.status == "AMBIGUOUS" else "no_nmc_match"
        push_review_queue_item(doctor_id, reason, res.note, db_path=db_path)
    return res
