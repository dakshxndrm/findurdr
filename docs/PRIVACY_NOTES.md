# FindUrDr Privacy & Compliance Notes (India DPDP Act)

> **Important:** Have a qualified legal counsel review these practices before public launch.

## 1. Patient Health Privacy
- FindUrDr is a **specialty navigation and public doctor discovery tool**, not a medical diagnosis service.
- User symptom inputs (`freeText`, `symptoms`, `bodyArea`) are processed ephemerally in-memory to route to a medical specialty and **are not persisted with user identifiers** or logged in plain server logs.
- Saved shortlists and comparison selections stay client-side in `localStorage`.

## 2. Doctor Rights & Health Document Privacy under DPDP Act, 2023 (India)
- **Transparency & Provenance:** Every doctor profile records `source`, `sourceUrl`, `confidence`, and `lastVerifiedAt` in `FieldEvidence`.
- **Personal Mobile Isolation:** Personal mobile numbers from IMA Rajasthan are stored solely in `DoctorPrivateContact` for internal verification/OTP and are never queried or exposed in public endpoints.
- **Correction & Self-Claim (`/claim`):** Doctors can claim and update their own OPD timings, fees, qualifications, and bio via IMA Number / NMC + phone OTP verification (`SELF_CLAIMED`).
- **Right to Erasure / Opt-Out (`/remove-my-profile`):** Any doctor can request removal via `/remove-my-profile`. Matching records are marked `optedOut = true` and SHA-256 hashes of `nmcRegNo` / `imaNumber` / `phone` are stored in `OptOutRegistry` so automated collectors never re-ingest them.
- **Patient Health Document RBAC (`/appointments` & `/claim`):** Uploaded medical records (`HealthDocument`) grant `read_write` permissions to the uploading patient and strict `read_only` access exclusively to the specific doctor with whom the patient booked an appointment (`Appointment."doctorId"`).

## 3. Public Reviews & Third-Party Content
- Do not edit or fabricate review text; excerpts are truncated with ellipses (`...`) only and linked to original capability evidence.
- Do not display reviewer profile photos.

## 4. Emergency Helplines
- Verify local/national helpline numbers (`108`, `112`, `14416` Tele-MANAS) periodically before deployment.
