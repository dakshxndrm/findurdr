"""Schema-constrained LLM extraction client (Gemini Flash + deterministic rule fallback)."""

from __future__ import annotations

import json
import os
import re
from typing import Any, Protocol

import httpx

from collector.config import GEMINI_API_KEY
from collector.enrich.website_scraper import DEGREE_PATTERN
from collector.models import ReviewExtraction, RosterDoctor


class LLMClient(Protocol):
    async def extract_roster(self, cleaned_text: str, hospital_name: str) -> list[RosterDoctor]:
        ...

    async def extract_reviews(
        self,
        reviews: list[dict[str, Any]],
        allowed_conditions: list[str],
        allowed_procedures: list[str],
    ) -> list[ReviewExtraction]:
        ...


class RuleFallbackLLMClient:
    """Deterministic offline fallback when GEMINI_API_KEY is absent."""

    async def extract_roster(self, cleaned_text: str, hospital_name: str) -> list[RosterDoctor]:
        del hospital_name
        results: list[RosterDoctor] = []
        seen: set[str] = set()
        dr_pat = re.compile(r"\bDr\.?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}")

        for line in cleaned_text.splitlines():
            line = line.strip()
            if len(line) < 8 or len(line) > 300:
                continue
            m = dr_pat.search(line)
            if not m:
                continue
            name = m.group(0).strip()
            if name.lower() in seen:
                continue
            seen.add(name.lower())

            quals = []
            for dm in DEGREE_PATTERN.finditer(line):
                tok = dm.group(0).strip()
                if tok.upper() not in [q.upper() for q in quals]:
                    quals.append(tok)

            dept = None
            for kw in (
                "Cardiology", "Orthopedics", "Orthopaedics", "Dermatology", "Pediatrics",
                "Gynecology", "Obstetrics", "Neurology", "Gastroenterology", "ENT",
                "Ophthalmology", "Urology", "Psychiatry", "General Medicine", "Surgery",
            ):
                if kw.lower() in line.lower():
                    dept = kw
                    break

            results.append(
                RosterDoctor(
                    full_name=name,
                    department=dept,
                    qualifications=quals,
                    source_snippet=line[:280],
                )
            )
        return results

    async def extract_reviews(
        self,
        reviews: list[dict[str, Any]],
        allowed_conditions: list[str],
        allowed_procedures: list[str],
    ) -> list[ReviewExtraction]:
        # Delegated to taxonomy-driven matcher in review_summarizer
        del reviews, allowed_conditions, allowed_procedures
        return []


class GeminiLLMClient:
    """Gemini Flash JSON-schema extractor constrained strictly to Pydantic schemas."""

    def __init__(self, api_key: str | None = None) -> None:
        self.api_key = (api_key or GEMINI_API_KEY).strip()
        self.fallback = RuleFallbackLLMClient()

    async def _call_gemini_json(self, prompt: str) -> Any:
        if not self.api_key:
            return None
        model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={self.api_key}"
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(
                    url,
                    json={
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {
                            "responseMimeType": "application/json",
                            "temperature": 0.0,
                        },
                    },
                )
                if resp.status_code != 200:
                    return None
                raw = (
                    resp.json()
                    .get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                )
                return json.loads(raw) if raw else None
        except Exception:
            return None

    async def extract_roster(self, cleaned_text: str, hospital_name: str) -> list[RosterDoctor]:
        if not self.api_key:
            return await self.fallback.extract_roster(cleaned_text, hospital_name)

        prompt = (
            f"Extract doctors listed on {hospital_name}'s page as JSON array of objects with keys: "
            f"full_name, department, designation, qualifications (array of strings), experience_years (int or null), "
            f"source_snippet (EXACT verbatim line/span from text). Never invent fields.\n\nTEXT:\n{cleaned_text[:18000]}"
        )
        data = await self._call_gemini_json(prompt)
        if not isinstance(data, list):
            return await self.fallback.extract_roster(cleaned_text, hospital_name)

        out: list[RosterDoctor] = []
        for item in data:
            try:
                out.append(RosterDoctor.model_validate(item))
            except Exception:
                continue
        return out or await self.fallback.extract_roster(cleaned_text, hospital_name)

    async def extract_reviews(
        self,
        reviews: list[dict[str, Any]],
        allowed_conditions: list[str],
        allowed_procedures: list[str],
    ) -> list[ReviewExtraction]:
        if not self.api_key or not reviews:
            return []

        payload_reviews = [
            {"review_id": str(r.get("id") or idx), "text": str(r.get("text") or "")[:400]}
            for idx, r in enumerate(reviews[:20])
        ]
        prompt = (
            "Analyze each patient review and return a JSON array of ReviewExtraction objects with keys: "
            "review_id, conditions, procedures, sentiment ('positive'|'neutral'|'negative'), care_signals, quote.\n"
            f"ALLOWED conditions ONLY: {allowed_conditions}\n"
            f"ALLOWED procedures ONLY: {allowed_procedures}\n"
            "ALLOWED care_signals ONLY: ['listens_patiently','clear_explanation','honest_minimal_tests','clean_clinic','long_wait','expensive','rude','good_follow_up']\n"
            "quote MUST be an exact verbatim substring (<=200 chars) from that review's text.\n\n"
            f"REVIEWS:\n{json.dumps(payload_reviews)}"
        )
        data = await self._call_gemini_json(prompt)
        if not isinstance(data, list):
            return []

        out: list[ReviewExtraction] = []
        for item in data:
            try:
                out.append(ReviewExtraction.model_validate(item))
            except Exception:
                continue
        return out


def get_llm_client() -> LLMClient:
    return GeminiLLMClient() if GEMINI_API_KEY else RuleFallbackLLMClient()
