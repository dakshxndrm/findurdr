# IMA Rajasthan Integration Notes

## Public Page & Endpoint Details
- **Page URL:** `https://www.imarajasthan.org/user/search-member-new`
- **AJAX Endpoint:** `https://www.imarajasthan.org/user/getaccount_ajax` (jQuery DataTables server-side GET)
- **`robots.txt`:** `https://www.imarajasthan.org/robots.txt` returns `404` (no disallow rules).
- **Branch Selector:** `<select id="search1">` maps branch name `Kota` → value `"39"`.
- **Query Params:** `draw`, `start`, `length`, `search` (name text), `search1` (branch ID `"39"`).
- **Columns Returned:** `id`, `srNo`, `firstname`, `branch_name`, `mobile` (partially masked, e.g. `100xxxx688`), `ima_number` (partially masked, e.g. `RAJ/638/11/5xxxxxxxxxxx-96/L`).

## Compliance & Privacy Handling
- `collector/sources/ima_live.py` uses `PoliteHttpClient` (`robots.txt` check, `>= 2.0s` per-request delay, retries/429 backoff) and immediately raises `ImaLiveBlockedError` if any CAPTCHA or anti-bot gate appears.
- Clinics/hospitals (`is_business_only_name`) are rejected before persistence.
- Because `ima_number` on the public site is partially masked (`xxxx`), `make_ima_unique_key` keys masked rows by `IMA-MEMBER-<id>` to prevent `UNIQUE` collisions while recording the raw masked string in `FieldEvidence`.
- Any unmasked `mobile` values are stored strictly in `DoctorPrivateContact` and never exposed via public APIs.

## CLI Usage
```powershell
# Run live IMA Kota scrape
.\collector\.venv\Scripts\python.exe -m collector.sources.ima_live --branch Kota

# Or run via staged pipeline
.\collector\.venv\Scripts\python.exe -m collector.pipeline run --city kota --stages spine,report
```
