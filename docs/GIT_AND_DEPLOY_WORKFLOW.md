# FindUrDr — Production Git & Vercel Deployment Workflow

FindUrDr uses an enterprise two-tier branch workflow with isolated Vercel environments:

| Branch | Purpose | Deployment | Protection |
|---|---|---|---|
| `main` | **Production** (Kota live) | **Vercel Production** (`your-domain.vercel.app`) | Protected PR-only merges after `CI Checks` pass |
| `develop` | **Staging / Integration** | **Vercel Preview** | PR target for daily features before release |
| `feat/*` / `fix/*` | Individual feature work | Auto **Vercel Preview URL** per branch/PR | Branched from `develop`, deleted after merge |

---

## 1. One-Time GitHub Repository Ruleset Import (`dakshxndrm/findurdr`)

Exportable MNC rulesets are saved in [`.github/rulesets/protect-main.json`](../.github/rulesets/protect-main.json) and [`.github/rulesets/protect-develop.json`](../.github/rulesets/protect-develop.json):

1. Open **GitHub → `dakshxndrm/findurdr` → Settings → Rules → Rulesets**
2. Click **New ruleset → Import a ruleset** and upload:
   - [`.github/rulesets/protect-main.json`](../.github/rulesets/protect-main.json) (blocks direct pushes/force-pushes/deletion on `main`, requires PRs + resolved review threads + up-to-date branch + passing `nextjs-checks` & `python-checks` from `.github/workflows/ci.yml`)
   - [`.github/rulesets/protect-develop.json`](../.github/rulesets/protect-develop.json) (blocks deletion/force-pushes on `develop` and requires PRs + CI status checks before merge)
3. *(Optional when adding team reviewers later)*: bump `required_approving_review_count` from `0` to `1` inside the ruleset (`0` keeps direct pushes blocked while letting a solo maintainer merge their own PR once CI is green).

---

## 2. Vercel Production + Preview Environment Setup

1. Import **`dakshxndrm/findurdr`** in **Vercel → Add New Project** (Framework: `Next.js`, Production Branch: `main`).
2. Add Environment Variables under **Project Settings → Environment Variables** (both Production & Preview):
   - **Database:** `SUPABASE_DATABASE_URL` — use the **Supabase Transaction Pooler URI** (port `6543`, `?sslmode=require`) for serverless connection stability.
   - **Gemini 2-Stage Decision API:** `GEMINI_API_KEY`, `GEMINI_TRIAGE_MODEL=gemini-2.5-flash`, `LLM_RANKER_MODEL=gemini-2.5-flash`, `LLM_FALLBACK_MODEL=gemini-3-flash-preview`, `ENABLE_LLM_RANKER=true`
   - **Production Security Secrets (required before public traffic):**
     - `ADMIN_REVIEW_PASSWORD`: strong password for `/admin/review` & `/api/admin/review`
     - `DOCTOR_SESSION_SECRET`: 32+ character random string (`openssl rand -hex 32`)
   - **Optional Features:** `GOOGLE_PLACES_API_KEY` (with `GOOGLE_DAILY_REQUEST_CAP=200`, `GOOGLE_MONTHLY_BUDGET_USD=20.0`), `SMS_WEBHOOK_URL`, and `NEXT_PUBLIC_FIREBASE_*` keys.
3. **Firebase Authorized Domains (if Sign-In is enabled):**
   Add `<your-vercel-app>.vercel.app` (and custom domain) in **Firebase Console → Authentication → Settings → Authorized domains**.
4. **Verify after deploy:** Open `https://<your-vercel-app>.vercel.app/api/health` and confirm `"ok": true` and `"db": "connected"`.

---

## 3. Day-to-Day Feature & City Expansion Workflow

Whenever you add a new feature or prepare multi-city expansion later:

```powershell
# 1. Start cleanly from staging branch
git checkout develop
git pull origin develop
git checkout -b feat/my-new-feature

# 2. Build & test locally
npm test
npm run lint
npm run build

# 3. Push feature branch and verify the automatic Vercel Preview URL
git add -A
git commit -m "feat: describe change"
git push -u origin feat/my-new-feature
```

1. Open a Pull Request on GitHub: `feat/my-new-feature` → `develop`.
2. Wait for GitHub Actions `CI Checks` (`nextjs-checks` + `python-checks`) to pass, verify the Vercel Preview URL, and merge to `develop`.
3. When ready to release tested changes to live users, open a release PR: `develop` → `main` and merge to trigger Vercel Production deployment.
