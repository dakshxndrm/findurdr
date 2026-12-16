"""Human-in-the-loop CLI for managing ReviewQueue items and resolving needs_call doctors (v2 Section 11.2)."""

from __future__ import annotations

import argparse
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from collector.config import DEFAULT_DB_PATH
from collector.quality.review_queue import list_review_queue, update_review_queue_status
from collector.resolve.normalize import normalize_phone_e164


def edit_doctor_from_cli(
    doctor_id: str,
    *,
    clinic_phone: str | None = None,
    specialty: str | None = None,
    place_id: str | None = None,
    clinic_name: str | None = None,
    resolve_queue_id: str | None = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> dict[str, object]:
    """Update a doctor's verified public clinic details from manual call verification."""
    conn = sqlite3.connect(str(db_path))
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        cleaned_phone = normalize_phone_e164(clinic_phone) if clinic_phone else None
        cur = conn.execute(
            """
            UPDATE Doctor SET
                phone = COALESCE(?, phone),
                primarySpecialty = COALESCE(?, primarySpecialty),
                specialtyConfidence = CASE WHEN ? IS NOT NULL THEN 0.95 ELSE specialtyConfidence END,
                googlePlaceId = COALESCE(?, googlePlaceId),
                clinicName = COALESCE(?, clinicName),
                lastVerifiedAt = ?,
                updatedAt = ?
            WHERE id = ?
            """,
            (
                cleaned_phone,
                specialty.strip() if specialty else None,
                specialty,
                place_id.strip() if place_id else None,
                clinic_name.strip() if clinic_name else None,
                now_iso,
                now_iso,
                doctor_id,
            ),
        )
        conn.commit()
        updated = cur.rowcount > 0
    finally:
        conn.close()

    if updated and resolve_queue_id:
        update_review_queue_status(resolve_queue_id, "APPROVED", "Resolved via review_cli edit", db_path=db_path)

    return {"doctorId": doctor_id, "updated": updated}


def main() -> None:
    parser = argparse.ArgumentParser(description="FindUrDr ReviewQueue CLI")
    sub = parser.add_subparsers(dest="action", required=True)

    list_p = sub.add_parser("list", help="List ReviewQueue items")
    list_p.add_argument("--status", default="PENDING", choices=("PENDING", "APPROVED", "REJECTED"))
    list_p.add_argument("--reason", default=None, help="Filter by reason e.g. needs_call")

    app_p = sub.add_parser("approve", help="Approve a ReviewQueue item")
    app_p.add_argument("id")
    app_p.add_argument("--note", default=None)

    rej_p = sub.add_parser("reject", help="Reject a ReviewQueue item")
    rej_p.add_argument("id")
    rej_p.add_argument("--note", default=None)

    edit_p = sub.add_parser("edit", help="Edit doctor details after manual verification call")
    edit_p.add_argument("doctor_id")
    edit_p.add_argument("--clinic-phone", default=None)
    edit_p.add_argument("--specialty", default=None)
    edit_p.add_argument("--place-id", default=None)
    edit_p.add_argument("--clinic-name", default=None)
    edit_p.add_argument("--resolve-queue-id", default=None)

    args = parser.parse_args()
    if args.action == "list":
        items = list_review_queue(status=args.status)
        if args.reason:
            items = [i for i in items if i.get("reason") == args.reason]
        print(json.dumps(items, indent=2))
    elif args.action == "approve":
        ok = update_review_queue_status(args.id, "APPROVED", args.note)
        print(json.dumps({"id": args.id, "status": "APPROVED", "updated": ok}))
    elif args.action == "reject":
        ok = update_review_queue_status(args.id, "REJECTED", args.note)
        print(json.dumps({"id": args.id, "status": "REJECTED", "updated": ok}))
    elif args.action == "edit":
        print(
            json.dumps(
                edit_doctor_from_cli(
                    args.doctor_id,
                    clinic_phone=args.clinic_phone,
                    specialty=args.specialty,
                    place_id=args.place_id,
                    clinic_name=args.clinic_name,
                    resolve_queue_id=args.resolve_queue_id,
                ),
                indent=2,
            )
        )


if __name__ == "__main__":
    main()
