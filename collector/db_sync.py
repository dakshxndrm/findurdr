"""Sync local SQLite v2 data cleanly to Supabase PostgreSQL without erasing live state."""

from __future__ import annotations

import os
import re
import sqlite3
from pathlib import Path
from urllib.parse import quote

from dotenv import load_dotenv

from collector.config import DEFAULT_DB_PATH, ROOT_DIR
from collector.sources.manual_import import hash_identifier


_LEAKY_PLACES_PHOTO_RE = re.compile(
    r"^https://places\.googleapis\.com/v1/(places/[A-Za-z0-9_-]+/photos/[A-Za-z0-9_-]+)/media"
)


def sanitize_image_url(url: str) -> str:
    """Rewrite legacy Google Places photo URLs containing API keys to our server proxy path."""
    m = _LEAKY_PLACES_PHOTO_RE.match((url or "").strip())
    if m:
        return f"/api/photo?name={quote(m.group(1), safe='')}&w=800"
    return url


def _doctor_lookup_keys(row: sqlite3.Row | dict[str, object]) -> list[tuple[str, str]]:
    keys: list[tuple[str, str]] = []
    for field in ("nmcRegNo", "phone", "googlePlaceId", "osmId"):
        val = row[field] if isinstance(row, sqlite3.Row) else row.get(field)
        if val:
            keys.append((field, str(val).strip()))
    return keys


def sync_sqlite_to_postgres(
    sqlite_path: Path = DEFAULT_DB_PATH,
    postgres_url: str | None = None,
) -> dict[str, int]:
    """
    Upsert local SQLite v2 tables into Supabase PostgreSQL while preserving live website rows
    (SELF_CLAIMED profiles, OptOutRegistry entries, opted-out doctors, and ReviewQueue reviews).
    """
    load_dotenv(ROOT_DIR / ".env")
    pg_url = (postgres_url or os.getenv("SUPABASE_DATABASE_URL") or os.getenv("DATABASE_URL") or "").strip()
    if not pg_url.startswith(("postgres://", "postgresql://")):
        raise ValueError("Set a postgresql:// connection string in SUPABASE_DATABASE_URL or DATABASE_URL first.")

    try:
        import psycopg  # type: ignore[import-not-found]
        from psycopg import sql  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError("Install psycopg[binary] to sync directly to Supabase Postgres.") from exc

    s_conn = sqlite3.connect(str(sqlite_path))
    s_conn.row_factory = sqlite3.Row
    bool_cols = {"telehealthAvailable", "claimedByDoctor", "optedOut", "isSampleData"}
    counts: dict[str, int] = {}

    try:
        with psycopg.connect(pg_url) as p_conn:
            with p_conn.cursor() as p_cur:
                # 1. Inspect live Postgres protections BEFORE writing anything.
                p_cur.execute('SELECT "nmcRegHash", "phoneHash" FROM "OptOutRegistry"')
                live_optout_hashes: set[str] = set()
                for nmc_h, phone_h in p_cur.fetchall():
                    if nmc_h:
                        live_optout_hashes.add(str(nmc_h))
                    if phone_h:
                        live_optout_hashes.add(str(phone_h))

                p_cur.execute(
                    '''SELECT id, slug, "imaNumber", "nmcRegNo", phone, "googlePlaceId", "osmId",
                              "claimedByDoctor", "verificationStatus", "optedOut"
                       FROM "Doctor"'''
                )
                claimed_doc_ids: set[str] = set()
                opted_out_doc_ids: set[str] = set()
                live_id_by_key: dict[tuple[str, str], str] = {}
                live_opted_keys: set[tuple[str, str]] = set()
                for doc_id, slug_val, ima_no, nmc, phone, gpid, osmid, claimed, ver_status, opted in p_cur.fetchall():
                    key_vals = [
                        ("imaNumber", ima_no),
                        ("googlePlaceId", gpid),
                        ("osmId", osmid),
                        ("slug", slug_val),
                        ("nmcRegNo", nmc),
                        ("phone", phone),
                    ]
                    if opted:
                        opted_out_doc_ids.add(str(doc_id))
                        for k, v in key_vals:
                            if v:
                                live_opted_keys.add((k, str(v).strip()))
                    for k, v in key_vals:
                        if v:
                            live_id_by_key.setdefault((k, str(v).strip()), str(doc_id))
                    if claimed or ver_status == "SELF_CLAIMED":
                        claimed_doc_ids.add(str(doc_id))

                # 2. Filter and upsert Doctors (skip live opt-outs, remap existing IDs, preserve SELF_CLAIMED)
                raw_doctors = s_conn.execute("SELECT * FROM Doctor").fetchall()
                sqlite_to_pg_id: dict[str, str] = {}
                doctors_to_write: list[tuple[str, sqlite3.Row]] = []
                skipped_optout = 0

                for d in raw_doctors:
                    sid = str(d["id"])
                    if sid in opted_out_doc_ids or bool(d["optedOut"]):
                        skipped_optout += 1
                        continue
                    lookup_candidates = [
                        ("imaNumber", d["imaNumber"] if "imaNumber" in d.keys() else None),
                        ("googlePlaceId", d["googlePlaceId"]),
                        ("osmId", d["osmId"]),
                        ("slug", d["slug"]),
                        ("nmcRegNo", d["nmcRegNo"]),
                        ("phone", d["phone"]),
                    ]
                    clean_keys = [(k, str(v).strip()) for k, v in lookup_candidates if v]
                    if any(k in live_opted_keys for k in clean_keys):
                        skipped_optout += 1
                        continue
                    if d["nmcRegNo"] and hash_identifier(str(d["nmcRegNo"])) in live_optout_hashes:
                        skipped_optout += 1
                        continue
                    if d["phone"] and hash_identifier(str(d["phone"])) in live_optout_hashes:
                        skipped_optout += 1
                        continue

                    matched_pg_id = next(
                        (live_id_by_key[k] for k in clean_keys if k in live_id_by_key),
                        None,
                    )
                    effective_id = matched_pg_id or sid
                    sqlite_to_pg_id[sid] = effective_id
                    if effective_id in claimed_doc_ids:
                        # Live SELF_CLAIMED row stays authoritative; do not overwrite Doctor row.
                        continue
                    doctors_to_write.append((effective_id, d))

                counts["Doctor"] = len(doctors_to_write)
                counts["DoctorSkippedOptOut"] = skipped_optout
                if doctors_to_write:
                    d_cols = list(doctors_to_write[0][1].keys())
                    d_updates = [c for c in d_cols if c != "id"]
                    stmt = sql.SQL(
                        'INSERT INTO {tbl} ({cols}) VALUES ({vals}) ON CONFLICT ("id") DO UPDATE SET {upd} '
                        'WHERE "Doctor"."claimedByDoctor" = false AND "Doctor"."optedOut" = false'
                    ).format(
                        tbl=sql.Identifier("Doctor"),
                        cols=sql.SQL(", ").join(sql.Identifier(c) for c in d_cols),
                        vals=sql.SQL(", ").join(sql.Placeholder() for _ in d_cols),
                        upd=sql.SQL(", ").join(
                            sql.SQL("{c} = EXCLUDED.{c}").format(c=sql.Identifier(c)) for c in d_updates
                        ),
                    )
                    batch = [
                        [
                            eff_id if c == "id" else (bool(r[c]) if c in bool_cols else r[c])
                            for c in d_cols
                        ]
                        for eff_id, r in doctors_to_write
                    ]
                    p_cur.executemany(stmt, batch)

                # Non-claimed synced doctor IDs whose scraped child tables may be replaced cleanly.
                refreshable_doc_ids = sorted({eff_id for eff_id, _ in doctors_to_write})
                refreshable_doc_set = set(refreshable_doc_ids)
                valid_sqlite_doctors = set(sqlite_to_pg_id.keys())

                # 4. DoctorPrivateContact (internal-only, synced securely)
                priv_rows = [
                    r
                    for r in s_conn.execute("SELECT * FROM DoctorPrivateContact").fetchall()
                    if str(r["doctorId"]) in valid_sqlite_doctors
                ]
                counts["DoctorPrivateContact"] = len(priv_rows)
                if priv_rows:
                    p_cols = list(priv_rows[0].keys())
                    p_updates = [c for c in p_cols if c != "doctorId"]
                    stmt = sql.SQL(
                        'INSERT INTO "DoctorPrivateContact" ({cols}) VALUES ({vals}) '
                        'ON CONFLICT ("doctorId") DO UPDATE SET {upd}'
                    ).format(
                        cols=sql.SQL(", ").join(sql.Identifier(c) for c in p_cols),
                        vals=sql.SQL(", ").join(sql.Placeholder() for _ in p_cols),
                        upd=sql.SQL(", ").join(
                            sql.SQL("{c} = EXCLUDED.{c}").format(c=sql.Identifier(c)) for c in p_updates
                        ),
                    )
                    p_cur.executemany(
                        stmt,
                        [
                            [
                                sqlite_to_pg_id[str(r[c])] if c == "doctorId" else r[c]
                                for c in p_cols
                            ]
                            for r in priv_rows
                        ],
                    )

                # 5. Child tables for refreshed non-claimed doctors only (never TRUNCATE whole table)
                for tbl in ("OpdSlot", "FieldEvidence", "DoctorImage", "DoctorCapability"):
                    all_rows = [
                        r
                        for r in s_conn.execute(f"SELECT * FROM {tbl}").fetchall()
                        if str(r["doctorId"]) in valid_sqlite_doctors
                        and sqlite_to_pg_id[str(r["doctorId"])] in refreshable_doc_set
                    ]
                    counts[tbl] = len(all_rows)
                    if refreshable_doc_ids:
                        p_cur.execute(
                            sql.SQL('DELETE FROM {} WHERE "doctorId" = ANY(%s)').format(sql.Identifier(tbl)),
                            (refreshable_doc_ids,),
                        )
                    if all_rows:
                        cols = list(all_rows[0].keys())
                        stmt = sql.SQL("INSERT INTO {} ({}) VALUES ({}) ON CONFLICT DO NOTHING").format(
                            sql.Identifier(tbl),
                            sql.SQL(", ").join(sql.Identifier(c) for c in cols),
                            sql.SQL(", ").join(sql.Placeholder() for _ in cols),
                        )
                        p_cur.executemany(
                            stmt,
                            [
                                [
                                    sqlite_to_pg_id[str(r[c])]
                                    if c == "doctorId"
                                    else (
                                        sanitize_image_url(str(r[c]))
                                        if tbl == "DoctorImage" and c == "url"
                                        else r[c]
                                    )
                                    for c in cols
                                ]
                                for r in all_rows
                            ],
                        )

                # 6. Reviews and CapabilityEvidence for refreshed non-claimed doctors
                rev_rows = [
                    r
                    for r in s_conn.execute("SELECT * FROM Review").fetchall()
                    if str(r["doctorId"]) in valid_sqlite_doctors
                    and sqlite_to_pg_id[str(r["doctorId"])] in refreshable_doc_set
                ]
                counts["Review"] = len(rev_rows)
                if refreshable_doc_ids:
                    p_cur.execute('DELETE FROM "Review" WHERE "doctorId" = ANY(%s)', (refreshable_doc_ids,))
                if rev_rows:
                    cols = list(rev_rows[0].keys())
                    stmt = sql.SQL('INSERT INTO "Review" ({cols}) VALUES ({vals}) ON CONFLICT DO NOTHING').format(
                        cols=sql.SQL(", ").join(sql.Identifier(c) for c in cols),
                        vals=sql.SQL(", ").join(sql.Placeholder() for _ in cols),
                    )
                    p_cur.executemany(
                        stmt,
                        [
                            [sqlite_to_pg_id[str(r[c])] if c == "doctorId" else r[c] for c in cols]
                            for r in rev_rows
                        ],
                    )

                valid_rev_ids = {str(r["id"]) for r in rev_rows}
                valid_cap_ids = {
                    str(r["id"])
                    for r in s_conn.execute("SELECT id, doctorId FROM DoctorCapability").fetchall()
                    if str(r["doctorId"]) in valid_sqlite_doctors
                    and sqlite_to_pg_id[str(r["doctorId"])] in refreshable_doc_set
                }
                cev_rows = [
                    r
                    for r in s_conn.execute("SELECT * FROM CapabilityEvidence").fetchall()
                    if str(r["capabilityId"]) in valid_cap_ids and str(r["reviewId"]) in valid_rev_ids
                ]
                counts["CapabilityEvidence"] = len(cev_rows)
                if cev_rows:
                    cols = list(cev_rows[0].keys())
                    stmt = sql.SQL(
                        'INSERT INTO "CapabilityEvidence" ({cols}) VALUES ({vals}) ON CONFLICT DO NOTHING'
                    ).format(
                        cols=sql.SQL(", ").join(sql.Identifier(c) for c in cols),
                        vals=sql.SQL(", ").join(sql.Placeholder() for _ in cols),
                    )
                    p_cur.executemany(stmt, [[r[c] for c in cols] for r in cev_rows])

                # 7. Append-only OptOutRegistry & ReviewQueue (never overwrite existing admin resolutions)
                opt_rows = s_conn.execute("SELECT * FROM OptOutRegistry").fetchall()
                counts["OptOutRegistry"] = len(opt_rows)
                if opt_rows:
                    cols = list(opt_rows[0].keys())
                    stmt = sql.SQL(
                        'INSERT INTO "OptOutRegistry" ({cols}) VALUES ({vals}) ON CONFLICT DO NOTHING'
                    ).format(
                        cols=sql.SQL(", ").join(sql.Identifier(c) for c in cols),
                        vals=sql.SQL(", ").join(sql.Placeholder() for _ in cols),
                    )
                    p_cur.executemany(stmt, [[r[c] for c in cols] for r in opt_rows])

                rq_rows = [
                    r
                    for r in s_conn.execute("SELECT * FROM ReviewQueue").fetchall()
                    if str(r["doctorId"]) in valid_sqlite_doctors
                ]
                counts["ReviewQueue"] = len(rq_rows)
                if rq_rows:
                    cols = list(rq_rows[0].keys())
                    stmt = sql.SQL(
                        'INSERT INTO "ReviewQueue" ({cols}) VALUES ({vals}) ON CONFLICT ("id") DO NOTHING'
                    ).format(
                        cols=sql.SQL(", ").join(sql.Identifier(c) for c in cols),
                        vals=sql.SQL(", ").join(sql.Placeholder() for _ in cols),
                    )
                    p_cur.executemany(
                        stmt,
                        [
                            [sqlite_to_pg_id[str(r[c])] if c == "doctorId" else r[c] for c in cols]
                            for r in rq_rows
                        ],
                    )

                # 8. CitySearchCache upsert
                cache_rows = s_conn.execute("SELECT * FROM CitySearchCache").fetchall()
                counts["CitySearchCache"] = len(cache_rows)
                if cache_rows:
                    cols = list(cache_rows[0].keys())
                    updates = [c for c in cols if c not in ("id", "city", "specialty")]
                    stmt = sql.SQL(
                        'INSERT INTO "CitySearchCache" ({cols}) VALUES ({vals}) '
                        'ON CONFLICT ("city", "specialty") DO UPDATE SET {upd}'
                    ).format(
                        cols=sql.SQL(", ").join(sql.Identifier(c) for c in cols),
                        vals=sql.SQL(", ").join(sql.Placeholder() for _ in cols),
                        upd=sql.SQL(", ").join(
                            sql.SQL("{c} = EXCLUDED.{c}").format(c=sql.Identifier(c)) for c in updates
                        ),
                    )
                    p_cur.executemany(stmt, [[r[c] for c in cols] for r in cache_rows])

            p_conn.commit()
    finally:
        s_conn.close()
    return counts


if __name__ == "__main__":
    import json
    print(json.dumps(sync_sqlite_to_postgres(), indent=2))
