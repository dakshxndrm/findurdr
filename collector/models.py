"""Pydantic v2 data contracts for the FindUrDr staged collector pipeline."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal
from pydantic import BaseModel, Field, HttpUrl


VerificationStatusType = Literal[
    "IMA_VERIFIED",
    "NMC_VERIFIED",
    "HOSPITAL_LISTED",
    "SELF_CLAIMED",
    "GOOGLE_ONLY",
    "UNVERIFIED",
]


class OpdTiming(BaseModel):
    day_of_week: int = Field(ge=0, le=6)
    start_min: int = Field(ge=0, le=1439)
    end_min: int = Field(gt=0, le=1440)
    hospital_name: str | None = None
    source: str = "unknown"


class FieldEvidenceItem(BaseModel):
    field: str
    value: str
    source: str
    source_url: str | None = None
    confidence: float = Field(ge=0.0, le=1.0)
    captured_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class RawReview(BaseModel):
    external_id: str | None = None
    author_name: str = "Patient"
    rating: float = Field(ge=1.0, le=5.0, default=5.0)
    text: str
    published_at: str | None = None
    source: str = "google_places"
    source_url: str | None = None
    language: str = "en"


class RawImage(BaseModel):
    url: str
    source: str
    caption: str | None = None


class RawDoctor(BaseModel):
    temp_id: str | None = None
    full_name: str
    normalized_name: str = ""
    city: str
    locality: str | None = None
    address: str | None = None
    lat: float | None = None
    lng: float | None = None
    phone: str | None = None
    email: str | None = None
    website_url: str | None = None
    booking_url: str | None = None
    google_maps_url: str | None = None
    google_place_id: str | None = None
    match_confidence: float | None = None
    osm_id: str | None = None
    ima_number: str | None = None
    ima_branch: str | None = None
    nmc_reg_no: str | None = None
    council_name: str | None = None
    abdm_hpr_id: str | None = None
    verification_status: VerificationStatusType = "UNVERIFIED"
    primary_specialty: str | None = None
    specialty_confidence: float = 0.0
    sub_specialties: list[str] = Field(default_factory=list)
    qualifications: list[str] = Field(default_factory=list)
    years_experience: int | None = None
    consultation_fee: str | None = None
    languages: list[str] = Field(default_factory=list)
    bio: str | None = None
    practice_type: str = "clinic"
    telehealth_available: bool = False
    rating: float = 0.0
    review_count: int = 0
    is_open_now: bool = False
    opening_hours: dict[str, object] = Field(default_factory=dict)
    hospital_name: str | None = None
    hospital_address: str | None = None
    hospital_website: str | None = None
    hospital_phone: str | None = None
    hospital_type: Literal["HOSPITAL", "CLINIC"] = "HOSPITAL"
    opd_slots: list[OpdTiming] = Field(default_factory=list)
    reviews: list[RawReview] = Field(default_factory=list)
    images: list[RawImage] = Field(default_factory=list)
    evidence: list[FieldEvidenceItem] = Field(default_factory=list)
    is_sample_data: bool = False
    source: str = "unknown"
    source_url: str | None = None
    confidence: float = 0.5


class RosterDoctor(BaseModel):
    full_name: str
    department: str | None = None
    designation: str | None = None
    qualifications: list[str] = Field(default_factory=list)
    opd_timings: list[OpdTiming] = Field(default_factory=list)
    experience_years: int | None = None
    photo_url: HttpUrl | None = None
    source_snippet: str


class ReviewExtraction(BaseModel):
    review_id: str
    conditions: list[str] = Field(default_factory=list)
    procedures: list[str] = Field(default_factory=list)
    sentiment: Literal["positive", "neutral", "negative"] = "positive"
    care_signals: list[
        Literal[
            "listens_patiently",
            "clear_explanation",
            "honest_minimal_tests",
            "clean_clinic",
            "long_wait",
            "expensive",
            "rude",
            "good_follow_up",
        ]
    ] = Field(default_factory=list)
    quote: str = ""
