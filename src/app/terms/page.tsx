import Link from "next/link";

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 sm:p-10">
        <h1 className="font-display text-3xl font-extrabold text-[#0F172A]">
          Terms of Use
        </h1>
        <p className="mt-2 text-sm text-[#475569]">
          FindUrDr. Clinical Discovery &amp; Specialty Navigation (Draft Placeholder — Requires Legal Review Before Public Launch)
        </p>

        <div className="mt-8 space-y-6 text-sm leading-relaxed text-[#0F172A]">
          <section>
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              1. Not Medical Advice
            </h2>
            <p className="mt-1.5">
              FindUrDr provides doctor directory discovery and specialty navigation based on public
              association lists, verified profiles, and user-contributed feedback. It does not
              provide medical advice, diagnosis, treatment, or clinical endorsement. In a medical
              emergency, call <strong>108</strong> or <strong>112</strong> immediately.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              2. Google Maps Platform Terms
            </h2>
            <p className="mt-1.5">
              Live clinic hours, phone numbers, ratings, and map links displayed on FindUrDr may be
              powered by Google Places API (New) and Google Maps. By using FindUrDr, you also
              agree to be bound by the{" "}
              <a
                href="https://cloud.google.com/maps-platform/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#1D4ED8] underline"
              >
                Google Maps Platform Terms of Service
              </a>{" "}
              and{" "}
              <a
                href="https://policies.google.com/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#1D4ED8] underline"
              >
                Google Privacy Policy
              </a>
              . Google-provided clinic details are fetched live on demand and are not permanently
              stored beyond the Place ID.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              3. Doctor Profiles &amp; Removal Requests
            </h2>
            <p className="mt-1.5">
              Doctors listed on FindUrDr may claim and update their public clinic information via{" "}
              <Link href="/claim" className="font-semibold text-[#1D4ED8] underline">
                Doctor Self-Claim
              </Link>{" "}
              or request immediate exclusion via{" "}
              <Link href="/remove-my-profile" className="font-semibold text-[#1D4ED8] underline">
                Opt-Out / Remove Profile
              </Link>
              .
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
