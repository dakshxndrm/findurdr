"""Human-in-the-loop ReviewQueue manager (Section 8.5)."""

from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path

from collector.config import DEFAULT_DB_PATH


def push_review_queue_item(
    doctor_id: str,
    reason: str,
    note: str | None = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> str:
    conn = sqlite3.connect(str(db_path))
    try:
        cur = conn.cursor()
        existing = cur.execute(
            "SELECT id FROM ReviewQueue WHERE doctorId = ? AND reason = ? AND status = 'PENDING'",
            (doctor_id, reason),
        ).fetchone()
        if existing:
            return existing[0]
        item_id = f"rq_{uuid.uuid4().hex[:12]}"
        cur.execute(
            """
            INSERT INTO ReviewQueue (id, doctorId, reason, status, note, createdAt)
            VALUES (?, ?, ?, 'PENDING', ?, ?)
            """,
            (item_id, doctor_id, reason, note, datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()
        return item_id
    finally:
        conn.close()


def list_review_queue(status: str = "PENDING", db_path: Path = DEFAULT_DB_PATH) -> list[dict]:
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            """
            SELECT rq.*, d.fullName, d.city, d.primarySpecialty, d.verificationStatus
            FROM ReviewQueue rq
            LEFT JOIN Doctor d ON d.id = rq.doctorId
            WHERE rq.status = ?
            ORDER BY rq.createdAt DESC
            """,
            (status,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def update_review_queue_status(
    item_id: str,
    status: str,
    note: str | None = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> bool:
    conn = sqlite3.connect(str(db_path))
    try:
        cur = conn.cursor()
        cur.execute(
            "UPDATE ReviewQueue SET status = ?, note = COALESCE(?, note) WHERE id = ?",
            (status, note, item_id),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()
