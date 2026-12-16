"""Central configuration, rate limits, city profiles, and taxonomy loader."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dotenv import load_dotenv


ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

TAXONOMY_PATH = ROOT_DIR / "shared" / "taxonomy.json"
DEFAULT_DB_PATH = ROOT_DIR / "prisma" / "dev.db"
REPORTS_DIR = ROOT_DIR / "reports"
PIPELINE_STATE_PATH = ROOT_DIR / ".pipeline_state.json"

MIN_HOST_DELAY_SECONDS = 2.0
GOOGLE_CACHE_TTL_DAYS = 30
NMC_CACHE_TTL_DAYS = 30
FRESHNESS_STALE_DAYS = 90
BAYESIAN_PRIOR_M = 25

BOT_CONTACT_EMAIL = os.getenv("BOT_CONTACT_EMAIL", "contact@findurdr.local").strip()
BOT_USER_AGENT = f"FindUrDrBot/0.1 (contact: {BOT_CONTACT_EMAIL})"

GOOGLE_PLACES_API_KEY = os.getenv("GOOGLE_PLACES_API_KEY", "").strip()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
ENABLE_SERPAPI = os.getenv("ENABLE_SERPAPI", "false").lower() == "true"
SERPAPI_KEY = os.getenv("SERPAPI_KEY", "").strip()
ENABLE_IMA_LIVE = os.getenv("ENABLE_IMA_LIVE", "true").lower() == "true"
ENABLE_NMC = os.getenv("ENABLE_NMC", "false").lower() == "true"
ENABLE_SEARXNG = os.getenv("ENABLE_SEARXNG", "true").lower() == "true"
SEARXNG_URL = os.getenv("SEARXNG_URL", "http://127.0.0.1:8080").strip()
ENABLE_LIVE_REVIEW_INSIGHTS = os.getenv("ENABLE_LIVE_REVIEW_INSIGHTS", "false").lower() == "true"

GOOGLE_DAILY_REQUEST_CAP = int(os.getenv("GOOGLE_DAILY_REQUEST_CAP", "200") or "200")
GOOGLE_MONTHLY_BUDGET_USD = float(os.getenv("GOOGLE_MONTHLY_BUDGET_USD", "20.0") or "20.0")
ALERT_WEBHOOK_URL = os.getenv("ALERT_WEBHOOK_URL", "").strip()
LOGS_DIR = ROOT_DIR / "logs"


@dataclass(frozen=True)
class CityConfig:
    key: str
    display_name: str
    state: str
    bbox: tuple[float, float, float, float]  # lat_min, lon_min, lat_max, lon_max
    center: tuple[float, float]
    localities: tuple[str, ...]


CITY_CONFIGS: dict[str, CityConfig] = {
    "kota": CityConfig(
        key="kota",
        display_name="Kota, Rajasthan",
        state="Rajasthan",
        bbox=(25.08, 75.76, 25.28, 75.95),
        center=(25.1610, 75.8450),
        localities=(
            "Talwandi",
            "Vigyan Nagar",
            "Dadabari",
            "Mahaveer Nagar",
            "Gumanpura",
            "Kunhari",
            "Aerodrome Circle",
            "Nayapura",
            "Rangbari",
            "Jawahar Nagar",
            "Indra Vihar",
            "Indira Vihar",
            "Chhawani",
            "Rajeev Gandhi Nagar",
            "Rajiv Gandhi Nagar",
            "Shrinath Puram",
            "Srinathpuram",
            "Borkhera",
            "Rampura",
            "Keshavpura",
            "Vallabh Nagar",
            "Kaithunipol",
            "Kaitthunipole",
            "Station Road",
            "Jhalawar Road",
            "Bhimganj Mandi",
            "Subhash Nagar",
            "R.K. Puram",
            "RK Puram",
            "Anantpura",
            "Basant Vihar",
            "Bajrang Nagar",
            "Baran Road",
            "Kota Junction",
        ),
    ),
}

CITY_LOCALITY_COORDS: dict[str, dict[str, tuple[float, float]]] = {
    "kota": {
        "Talwandi": (25.1518, 75.8473),
        "Vigyan Nagar": (25.1592, 75.8482),
        "Dadabari": (25.1669, 75.8339),
        "Mahaveer Nagar": (25.1463, 75.8390),
        "Gumanpura": (25.1748, 75.8439),
        "Kunhari": (25.1972, 75.8295),
        "Aerodrome Circle": (25.1604, 75.8432),
        "Nayapura": (25.1825, 75.8342),
        "Rangbari": (25.1341, 75.8318),
        "Jawahar Nagar": (25.1558, 75.8371),
        "Indra Vihar": (25.1489, 75.8461),
        "Indira Vihar": (25.1489, 75.8461),
        "Chhawani": (25.1695, 75.8531),
        "Rajeev Gandhi Nagar": (25.1422, 75.8442),
        "Rajiv Gandhi Nagar": (25.1422, 75.8442),
        "Shrinath Puram": (25.1376, 75.8277),
        "Srinathpuram": (25.1376, 75.8277),
        "Borkhera": (25.1912, 75.8878),
        "Rampura": (25.1893, 75.8347),
        "Keshavpura": (25.1485, 75.8286),
        "Vallabh Nagar": (25.1661, 75.8492),
        "Kaithunipol": (25.1820, 75.8404),
        "Kaitthunipole": (25.1820, 75.8404),
        "Station Road": (25.2138, 75.8648),
        "Jhalawar Road": (25.1502, 75.8511),
        "Bhimganj Mandi": (25.2116, 75.8602),
        "Subhash Nagar": (25.1419, 75.8304),
        "R.K. Puram": (25.1282, 75.8291),
        "RK Puram": (25.1282, 75.8291),
        "Anantpura": (25.1185, 75.8446),
        "Basant Vihar": (25.1621, 75.8305),
        "Bajrang Nagar": (25.1852, 75.8758),
        "Baran Road": (25.1888, 75.8842),
        "Kota Junction": (25.2224, 75.8825),
    }
}


def get_city_config(city: str) -> CityConfig:
    norm = city.split(",")[0].strip().lower()
    if norm in CITY_CONFIGS:
        return CITY_CONFIGS[norm]
    return CityConfig(
        key=norm,
        display_name=city.strip(),
        state="",
        bbox=(0.0, 0.0, 0.0, 0.0),
        center=(0.0, 0.0),
        localities=(),
    )


def load_taxonomy() -> dict[str, Any]:
    with TAXONOMY_PATH.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    return data
