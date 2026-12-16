## Summary
<!-- What does this PR add or fix? -->

## Target Environment
- [ ] `develop` (Staging / Vercel Preview verification)
- [ ] `main` (Production Kota release — tested on Preview first)

## Database & Environment Impact
- [ ] No breaking schema changes (or `supabase/schema.sql` updated & applied cleanly)
- [ ] New environment variables documented in `.env.example` and added to Vercel
- [ ] Verified no personal mobile numbers (`DoctorPrivateContact`) are exposed in API responses

## Pre-Merge Verification
- [ ] `npm test` passed
- [ ] `npm run lint` passed
- [ ] `npm run build` passed
- [ ] `python -m pytest collector/tests` passed
