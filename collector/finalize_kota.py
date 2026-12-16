"""Post-sweep specialty normalization, profile completeness, quality report, and Supabase sync."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone

from collector.config import DEFAULT_DB_PATH
from collector.db_sync import sync_sqlite_to_postgres
from collector.enrich.specialty_resolver import resolve_specialty
from collector.models import RawDoctor
from collector.quality.completeness import compute_profile_completeness
from collector.quality.report import generate_data_quality_report


def finalize_kota() -> dict[str, object]:
    conn = sqlite3.connect(str(DEFAULT_DB_PATH))
    conn.row_factory = sqlite3.Row
    now_iso = datetime.now(timezone.utc).isoformat()
    resolved_count = 0

    try:
        cur = conn.cursor()
        docs = cur.execute("SELECT * FROM Doctor WHERE optedOut = 0").fetchall()

        for d in docs:
            quals = json.loads(d["qualificationsJson"] or "[]")
            sub_specs = json.loads(d["subSpecialtiesJson"] or "[]")
            hosp_rows = cur.execute(
                "SELECT h.name, dh.department FROM DoctorHospital dh JOIN Hospital h ON h.id = dh.hospitalId WHERE dh.doctorId = ?",
                (d["id"],),
            ).fetchall()
            hosp_name = hosp_rows[0]["name"] if hosp_rows else None
            hosp_dept = hosp_rows[0]["department"] if hosp_rows else None
            # Only trust hospital department if it isn't generic fallback when unknown
            if hosp_dept and hosp_dept.lower() in ("general_medicine", "none"):
                hosp_dept = None

            # Extract inline degrees from fullName if qualificationsJson is empty
            import re
            import unicodedata
            if not quals:
                clean_name = unicodedata.normalize("NFKD", d["fullName"]).encode("ascii", "ignore").decode("ascii")
                deg_hits = re.findall(r"\b(?:MBBS|MD|MS|DM|MCh|DNB|BDS|MDS|BAMS|BHMS|BPT|MPT)\b", clean_name, re.IGNORECASE)
                if deg_hits:
                    quals = list(dict.fromkeys(h.upper() for h in deg_hits))

            # Resolve canonical specialty key using Section 6 priority
            cur_spec = d["primarySpecialty"]
            new_spec = cur_spec
            new_conf = float(d["specialtyConfidence"] or 0.0)

            res = resolve_specialty(
                qualifications=quals,
                hospital_department=hosp_dept,
                website_specialties=sub_specs,
                clinic_name=d["fullName"],
                google_category=cur_spec,
            )
            if (
                not cur_spec
                or cur_spec != cur_spec.lower()
                or d["verificationStatus"] in ("GOOGLE_ONLY", "UNVERIFIED", "HOSPITAL_LISTED")
                or res.confidence > new_conf
            ):
                if res.source != "fallback":
                    new_spec = res.primary_specialty
                    new_conf = res.confidence
                    resolved_count += 1

            img_cnt = cur.execute("SELECT count(*) FROM DoctorImage WHERE doctorId = ?", (d["id"],)).fetchone()[0]
            opd_cnt = cur.execute("SELECT count(*) FROM OpdSlot WHERE doctorId = ?", (d["id"],)).fetchone()[0]
            raw_for_comp = RawDoctor(
                full_name=d["fullName"],
                city=d["city"],
                address=d["address"],
                lat=d["lat"],
                lng=d["lng"],
                phone=d["phone"],
                website_url=d["websiteUrl"],
                nmc_reg_no=d["nmcRegNo"],
                verification_status=d["verificationStatus"],
                primary_specialty=new_spec,
                qualifications=quals,
                opening_hours=json.loads(d["openingHoursJson"] or "{}"),
                hospital_name=hosp_name,
            )
            comp = compute_profile_completeness(raw_for_comp)
            if img_cnt > 0:
                comp = min(1.0, round(comp + 0.05, 2))
            if opd_cnt > 0 and not raw_for_comp.opening_hours:
                comp = min(1.0, round(comp + 0.10, 2))

            cur.execute(
                "UPDATE Doctor SET primarySpecialty = ?, specialtyConfidence = ?, qualificationsJson = ?, profileCompleteness = ?, updatedAt = ? WHERE id = ?",
                (new_spec, new_conf, json.dumps(quals), comp, now_iso, d["id"]),
            )

        conn.commit()
    finally:
        conn.close()

    report_path = generate_data_quality_report("Kota")
    synced = sync_sqlite_to_postgres()
    return {
        "normalizedSpecialties": resolved_count,
        "reportPath": str(report_path),
        "supabaseSynced": synced,
    }


if __name__ == "__main__":
    print(json.dumps(finalize_kota(), indent=2))
