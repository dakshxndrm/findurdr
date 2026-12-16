# Manual Verification Protocol (Gold Set)

This guide explains how a FindUrDr verifier confirms doctor records via direct phone/WhatsApp call or clinic visit and imports them as high-confidence (`0.95`) Gold Set data.

---

## 1. Before You Call
1. Open a copy of `collector/templates/gold_set_template.csv`.
2. Check if the doctor already has an entry in `ReviewQueue` (`python -m collector.review_cli list`).
3. Keep the clinic's public phone number and official website/hospital page open.

## 2. Verification Script (Phone / Clinic Front Desk)
Ask politely:
1. **Doctor Name & Qualifications:** Confirm exact spelling and medical degrees (`MBBS`, `MD`, `MS`, `DM`, `MCh`, `DNB`, `BDS`, `MDS`, etc.).
2. **NMC / State Council Registration:** Ask for the Rajasthan Medical Council / NMC registration number if displayed at reception or confirm against the official register.
3. **Specialty & Conditions Seen:** Confirm primary department/specialty (avoid marking MBBS-only doctors as specialists).
4. **Clinic / Hospital Locations:** Note both standalone clinic name/address and any hospital OPD affiliation.
5. **OPD Timings & Fee:** Record exact 24-hour intervals (e.g., `Mon-Sat 10:00-14:00, 17:30-20:00`) and Sunday availability.
6. **Consent & Opt-Out:** If a clinic asks not to be listed, **do not add them**—immediately mark them opted-out (`/remove-my-profile`).

## 3. Filling the CSV
Required columns:
- `full_name`: e.g. `Dr. Rajesh Sharma`
- `specialty`: canonical taxonomy key from `shared/taxonomy.json` (e.g. `orthopedics`, `cardiology`, `general_medicine`)
- `qualifications`: comma-separated degrees, e.g. `MBBS, MS Ortho`
- `nmc_reg_no`: e.g. `RMC-21401` (leave blank if unconfirmed—never guess)
- `clinic_name`, `address`, `locality`, `phone` (E.164 format `+91...`)
- `opd_timings`: `Mon-Sat 10:00-14:00, 17:30-20:00` or `Mon-Fri 09:30-13:30; Sun 10:00-12:00`
- `hospital`, `website`
- `verified_by`, `verified_on` (`YYYY-MM-DD`), `notes`

## 4. Importing into FindUrDr
```powershell
.\collector\.venv\Scripts\python.exe -m collector.sources.manual_import --csv collector\templates\sample_kota_gold_set.csv --city "Kota"
```
Gold-set fields are stored with `source = "manual"` and `confidence = 0.95`, overriding lower-priority sources (Google/OSM) while preserving audit history in `FieldEvidence`.
