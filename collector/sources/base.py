"""Swappable source adapter protocols and sources.yaml loader (v2 Section 5.1)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Protocol

import yaml

from collector.config import CityConfig, ROOT_DIR
from collector.models import RawDoctor


SOURCES_YAML_PATH = ROOT_DIR / "collector" / "config" / "sources.yaml"


@dataclass(frozen=True)
class SourceConfig:
    name: str
    enabled: bool
    rate_limit_s: float
    daily_cap: int


class DiscoverySource(Protocol):
    name: str

    async def discover(
        self, city: CityConfig, query: str
    ) -> Iterable[dict[str, Any]]: ...


class SpineSource(Protocol):
    name: str

    def load_doctors(self, city: CityConfig) -> Iterable[RawDoctor]: ...


class RegistryAdapter(Protocol):
    name: str

    async def lookup(
        self, doctor_name: str, state: str | None = None, specialty: str | None = None
    ) -> Any: ...


def load_sources_config(path: Path = SOURCES_YAML_PATH) -> dict[str, SourceConfig]:
    """Load per-source enabled flags, rate limits (>= 2s for web hosts), and daily caps."""
    if not path.exists():
        return {}
    raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    sources_raw = raw.get("sources") or {}
    out: dict[str, SourceConfig] = {}
    for key, val in sources_raw.items():
        if not isinstance(val, dict):
            continue
        out[str(key)] = SourceConfig(
            name=str(key),
            enabled=bool(val.get("enabled", False)),
            rate_limit_s=float(val.get("rate_limit_s", 2.0)),
            daily_cap=int(val.get("daily_cap", 0)),
        )
    return out
