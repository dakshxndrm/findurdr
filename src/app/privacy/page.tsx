import Link from "next/link";

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 sm:p-10">
        <h1 className="font-display text-3xl font-extrabold text-[#0F172A]">
          Privacy Policy
        </h1>
        <p className="mt-2 text-sm text-[#475569]">
          FindUrDr. Data Handling &amp; DPDP Act Compliance Notes (Draft Placeholder — Requires Legal Review Before Public Launch)
        </p>

        <div className="mt-8 space-y-6 text-sm leading-relaxed text-[#0F172A]">
          <section>
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              1. Patient Symptom Inputs
            </h2>
            <p className="mt-1.5">
              Free-text symptoms and triage selections submitted through the FindUrDr finder are
              used solely in-memory to route you to an appropriate medical specialty. FindUrDr does
              not log free-text patient symptoms or tie them to personal identifiers.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              2. Doctor Contact Privacy
            </h2>
            <p className="mt-1.5">
              Public listings display only public clinic/hospital phone numbers (sourced from live
              Google Place Details, doctor self-claims, or verified public sources). Personal mobile
              numbers collected from association rosters are isolated internally for verification
              calls and claim invitations and are never exposed via public APIs.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              3. Third-Party Services (Google Places)
            </h2>
            <p className="mt-1.5">
              Live clinic metadata is fetched directly on request from Google Maps Platform and
              cached briefly in server memory (up to 5 minutes). Please review the{" "}
              <a
                href="https://policies.google.com/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#1D4ED8] underline"
              >
                Google Privacy Policy
              </a>
              .
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              4. Opt-Out &amp; Data Rights
            </h2>
            <p className="mt-1.5">
              Physicians may request correction or removal at any time through{" "}
              <Link href="/remove-my-profile" className="font-semibold text-[#1D4ED8] underline">
                /remove-my-profile
              </Link>
              . Opted-out identifiers are stored as one-way SHA-256 hashes to prevent re-ingestion.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
