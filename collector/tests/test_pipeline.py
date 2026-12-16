"""Unit tests for FindUrDr multi-source enrichment, deduplication, and review capability NLP."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from collector.enrich.review_summarizer import analyze_reviews
from collector.enrich.website_scraper import extract_metadata_from_html
from collector.pipeline import _dict_to_raw_doctor, normalize_batch
from collector.resolve.dedupe import group_duplicates
from collector.resolve.merge import merge_doctor_group
from collector.sources.hospital_roster import extract_roster_from_html


def test_review_capability_extraction_and_summary():
    reviews = [
        {
            "authorName": "Ankit",
            "rating": 5.0,
            "text": "Dr. Sharma did my mother's knee replacement surgery. He listens patiently and gives clear explanation.",
        },
        {
            "authorName": "Priya",
            "rating": 5.0,
            "text": "Great for ACL ligament injury and sciatica back pain. Honest advice, no unnecessary tests.",
        },
        {
            "authorName": "Ravi",
            "rating": 4.0,
            "text": "Good knee pain relief, though slightly long wait time in evening OPD.",
        },
    ]

    result = analyze_reviews(reviews, "Dr. Rajesh Sharma", "orthopedics", min_mentions_for_badge=1)
    cap_names = {c["conditionOrProcedure"] for c in result["capabilities"]}

    assert "Knee replacement (TKR)" in cap_names
    assert "ACL tear & sports injury" in cap_names
    assert "Sciatica & slip disc" in cap_names

    knee_cap = next(c for c in result["capabilities"] if c["conditionOrProcedure"] == "Knee pain & arthritis")
    assert knee_cap["mentionCount"] == 1
    assert knee_cap["sampleQuote"] is not None

    style_tags = {s["tag"] for s in result["careStyleTags"]}
    assert "Listens patiently" in style_tags
    assert "Honest & minimal tests" in style_tags
    assert "Long waiting time" in style_tags
    assert "Dr. Rajesh Sharma" in result["reviewSummary"]


def test_website_scraper_extracts_schema_degrees_and_og():
    html = """
    <html>
      <head>
        <meta property="og:image" content="/images/dr-meera.jpg" />
        <meta property="og:description" content="Trusted skin and hair clinic in Vigyan Nagar, Kota." />
        <script type="application/ld+json">
          {
            "@type": "Physician",
            "medicalSpecialty": ["Dermatology", "Trichology"],
            "image": "https://clinic.example.com/portrait.png"
          }
        </script>
      </head>
      <body>
        <h1>Dr. Meera Joshi, MBBS, MD (Dermatology)</h1>
        <p>11+ years of experience. Consultation Fee: Rs. 400</p>
        <a href="/book">Book Appointment</a>
      </body>
    </html>
    """
    meta = extract_metadata_from_html(html, "https://clinic.example.com")
    assert "MBBS" in (meta["qualifications"] or "")
    assert "MD (Dermatology)" in (meta["qualifications"] or "")
    assert meta["yearsExperience"] == 11
    assert meta["consultationFee"] == "₹400"
    assert meta["bookingUrl"] == "https://clinic.example.com/book"
    assert len(meta["images"]) == 2
    assert "Dermatology" in meta["subSpecialties"]


def test_hospital_roster_parser():
    import asyncio
    from collector.enrich.llm_extract import RuleFallbackLLMClient

    html = """
    <html><body>
      <div class="team-grid">
        <div class="doctor-card">
          <p>Dr. Arvind Mathur — MBBS, MD, DM (Cardiology) - Senior Interventional Cardiologist, 15 years experience</p>
        </div>
      </div>
    </body></html>
    """
    docs = asyncio.run(
        extract_roster_from_html(
            html=html,
            hospital_name="Kota Heart Institute",
            city="Kota",
            locality="Talwandi",
            source_url="https://www.kotaheart.com/doctors",
            hospital_phone="+91 744 242 7456",
            llm_client=RuleFallbackLLMClient(),
        )
    )
    assert len(docs) == 1
    assert docs[0].full_name == "Dr. Arvind Mathur"
    assert docs[0].verification_status == "HOSPITAL_LISTED"
    assert any("DM" in q for q in docs[0].qualifications)


def test_merge_doctor_records_combines_provenance():
    gp = {
        "googlePlaceId": "gp_123",
        "name": "Dr. Arvind Mathur",
        "city": "Kota",
        "address": "10-A Talwandi, Kota",
        "latitude": 25.1506,
        "longitude": 75.8462,
        "phone": "+91 744 242 7456",
        "rating": 4.9,
        "reviewCount": 400,
        "reviews": [{"authorName": "A", "rating": 5.0, "text": "Great for angiography."}],
        "images": [],
        "dataSources": [{"source": "google_places", "label": "Google Maps"}],
        "isSampleData": False,
    }
    osm = {
        "osmId": "node/999",
        "name": "Dr Arvind Mathur Clinic",
        "city": "Kota",
        "address": "Talwandi, Kota",
        "latitude": 25.1507,
        "longitude": 75.8463,
        "phone": "07442427456",
        "qualifications": "MBBS, DM (Cardiology)",
        "reviews": [],
        "images": [],
        "dataSources": [{"source": "openstreetmap", "label": "OpenStreetMap"}],
        "isSampleData": False,
    }

    raw_a = _dict_to_raw_doctor(gp, "Cardiology", "google_places")
    raw_b = _dict_to_raw_doctor(osm, "Cardiology", "openstreetmap")
    normed = normalize_batch([raw_a, raw_b], "Kota")
    # Simulate hospital roster source providing verified qualifications
    normed[1].source = "hospital_roster"
    res = group_duplicates(normed)
    assert len(res.groups) == 1
    merged, _ = merge_doctor_group(res.groups[0])
    assert merged.google_place_id == "gp_123"
    assert merged.osm_id == "node/999"
    assert "DM (Cardiology)" in merged.qualifications
