"""Phase 3 tests: IMA CSV import, clinic rejection, OptOut blocking, DoctorPrivateContact isolation, and gated IMA live."""

from __future__ import annotations

import asyncio
import shutil
import sqlite3
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest

from collector.config import DEFAULT_DB_PATH, ROOT_DIR
from collector.http_client import PoliteHttpClient
from collector.sources.ima_import import import_ima_csv_to_sqlite
from collector.sources.ima_live import ImaLiveBlockedError, fetch_ima_kota_members
from collector.sources.manual_import import hash_identifier
from collector.sources.nmc_register import NmcRegisterAdapter


SAMPLE_IMA_CSV = ROOT_DIR / "collector" / "templates" / "sample_ima_kota.csv"


def _empty_db(tmp_path: Path) -> Path:
    db_file = tmp_path / "phase3.db"
    shutil.copyfile(DEFAULT_DB_PATH, db_file)
    conn = sqlite3.connect(str(db_file))
    for tbl in (
        "CapabilityEvidence", "DoctorCapability", "OpdSlot", "FieldEvidence",
        "DoctorPrivateContact", "PatientFeedback", "Review", "DoctorImage",
        "DoctorScore", "ReviewQueue", "Doctor", "OptOutRegistry",
    ):
        conn.execute(f"DELETE FROM {tbl}")
    conn.commit()
    conn.close()
    return db_file


def test_ima_csv_import_isolates_private_mobiles_and_skips_clinics(tmp_path: Path):
    db_file = _empty_db(tmp_path)
    stats = import_ima_csv_to_sqlite(SAMPLE_IMA_CSV, city="Kota", db_path=db_file)

    assert stats["skipped_clinics"] == 1  # Talwandi Diagnostic Clinic rejected
    assert stats["imported"] == 3
    assert stats["private_contacts_saved"] == 3
    assert stats["needs_call_queued"] == 3

    conn = sqlite3.connect(str(db_file))
    conn.row_factory = sqlite3.Row
    docs = conn.execute("SELECT * FROM Doctor").fetchall()
    assert len(docs) == 3
    for d in docs:
        assert d["verificationStatus"] == "IMA_VERIFIED"
        assert d["phone"] is None  # Personal mobile NEVER put in public Doctor.phone!
        assert d["imaNumber"].startswith("IMA-RJ-KOT-")

    priv = conn.execute("SELECT * FROM DoctorPrivateContact").fetchall()
    assert len(priv) == 3
    assert all(p["personalMobile"].startswith("+91982901100") for p in priv)

    rq = conn.execute("SELECT reason FROM ReviewQueue").fetchall()
    assert len(rq) == 3
    assert all(r["reason"] == "needs_call" for r in rq)
    conn.close()


def test_ima_import_respects_opt_out_registry(tmp_path: Path):
    db_file = _empty_db(tmp_path)
    conn = sqlite3.connect(str(db_file))
    conn.execute(
        "INSERT INTO OptOutRegistry (id, nmcRegHash, reason) VALUES ('opt_1', ?, 'Opted out')",
        (hash_identifier("IMA-RJ-KOT-1002"),),
    )
    conn.commit()
    conn.close()

    stats = import_ima_csv_to_sqlite(SAMPLE_IMA_CSV, city="Kota", db_path=db_file)
    assert stats["skipped_opted_out"] == 1
    assert stats["imported"] == 2


def test_ima_live_gated_and_nmc_disabled_by_default(tmp_path: Path):
    with patch.dict("os.environ", {"ENABLE_IMA_LIVE": "false", "ENABLE_NMC": "false"}):
        assert asyncio.run(fetch_ima_kota_members("Kota")) == ([], 0)
        nmc_res = asyncio.run(NmcRegisterAdapter().lookup("Dr. Rajesh Sharma", "Rajasthan"))
        assert nmc_res.status == "DISABLED"

    def captcha_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "text/html"}, text="<div class='g-recaptcha'></div>")

    client = PoliteHttpClient(min_delay_s=0.0, check_robots=False, transport=httpx.MockTransport(captcha_handler))
    with patch.dict("os.environ", {"ENABLE_IMA_LIVE": "true", "IMA_LIVE_ENDPOINT": "https://ima.example/list"}):
        with pytest.raises(ImaLiveBlockedError):
            asyncio.run(fetch_ima_kota_members("Kota", client=client))

    # Full DataTables pagination mock (2 pages + masked ima_number collision safety + clinic exclusion)
    def ima_datatables_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/user/search-member-new":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text='<select id="search1"><option value="">Select</option><option value="39">Kota</option></select>',
            )
        if request.url.path == "/user/getaccount_ajax":
            assert request.url.params.get("search1") == "39"
            start = int(request.url.params.get("start", "0"))
            if start == 0:
                return httpx.Response(
                    200,
                    json={
                        "recordsFiltered": 3,
                        "data": [
                            {"id": 101, "firstname": "A. F. Rangwala", "branch_name": "Kota", "mobile": "100xxxx688", "ima_number": "RAJ/638/11/5xxxx-96/L"},
                            {"id": 102, "firstname": "B. K. Sharma", "branch_name": "Kota", "mobile": "9829012345", "ima_number": "RAJ/638/11/5xxxx-96/L"},
                        ],
                    },
                )
            return httpx.Response(
                200,
                json={
                    "recordsFiltered": 3,
                    "data": [
                        {"id": 103, "firstname": "Kota Heart Clinic", "branch_name": "Kota", "mobile": "100xxxx111", "ima_number": "RAJ/1/L"},
                    ],
                },
            )
        return httpx.Response(404)

    from collector.sources.ima_live import scrape_and_save_ima_members

    db_file = _empty_db(tmp_path)
    dt_client = PoliteHttpClient(min_delay_s=0.0, check_robots=False, transport=httpx.MockTransport(ima_datatables_handler))
    dt_client.min_delay_s = 0.0
    with patch.dict("os.environ", {"ENABLE_IMA_LIVE": "true", "IMA_LIVE_ENDPOINT": ""}):
        # Ensure small page_size=2 exercises pagination
        items, skipped = asyncio.run(fetch_ima_kota_members("Kota", client=dt_client, page_size=2))
        assert len(items) == 2
        assert skipped == 1  # Kota Heart Clinic rejected!
        assert items[0][0].ima_number == "IMA-MEMBER-101"
        assert items[1][0].ima_number == "IMA-MEMBER-102"
        assert items[0][1] is None  # Masked mobile not stored as phone
        assert items[1][1] == "+919829012345"  # Unmasked mobile goes to DoctorPrivateContact

        res = asyncio.run(scrape_and_save_ima_members("Kota", db_path=db_file, client=dt_client))
        assert res["imported"] == 2
        assert res["private_contacts_saved"] == 1
        conn = sqlite3.connect(str(db_file))
        assert all(r[0] is None for r in conn.execute("SELECT phone FROM Doctor").fetchall())
        conn.close()
