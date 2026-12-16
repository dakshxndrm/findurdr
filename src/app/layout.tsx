import type { Metadata } from "next";
import Link from "next/link";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import { PhoneCall, ShieldCheck } from "lucide-react";
import "./globals.css";
import { Navbar } from "@/components/Navbar";
import { AuthProvider } from "@/components/AuthProvider";
import { FindUrDrLogo } from "@/components/FindUrDrLogo";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  weight: ["600", "700", "800"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "FindUrDr. — Verified Doctor Discovery, Visits & Health Vault",
  description:
    "Find trusted specialists near you, check clear clinic addresses with Google Maps links and checkup fees, book appointments, and share health documents safely.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`h-full ${inter.variable} ${jakarta.variable}`}>
      <body className="flex min-h-full flex-col bg-[#F8FAFC] font-sans text-[#0F172A]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#1D4ED8] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
        >
          Skip to main content
        </a>
        <AuthProvider>
          <Navbar />
          <main id="main-content" className="flex-1">
            {children}
          </main>
          <footer className="border-t border-[#E2E8F0] bg-white py-9 text-xs text-[#475569]">
            <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 sm:px-6 lg:flex-row lg:items-start lg:justify-between">
              <div className="max-w-2xl space-y-3">
                <FindUrDrLogo variant="on-light" size="sm" />
                <div className="flex items-start gap-2 font-medium text-[#334155]">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
                  <span>
                    Medical Disclaimer: FindUrDr. provides verified doctor discovery, appointment scheduling, and patient-controlled document sharing—not a medical diagnosis or endorsement.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#DC2626]">
                    <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                    Emergency (India):
                  </span>
                  <a
                    href="tel:108"
                    className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 font-bold text-[#DC2626] hover:bg-[#FEE2E2]"
                  >
                    108 Ambulance
                  </a>
                  <a
                    href="tel:112"
                    className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 font-bold text-[#DC2626] hover:bg-[#FEE2E2]"
                  >
                    112 Emergency
                  </a>
                  <a
                    href="tel:14416"
                    className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
                  >
                    14416 Tele-MANAS
                  </a>
                </div>
              </div>

              <nav
                aria-label="Footer navigation"
                className="flex flex-wrap items-center gap-x-6 gap-y-2 font-semibold text-[#0F172A]"
              >
                <Link href="/" className="hover:text-[#1D4ED8] hover:underline">
                  Find a Doctor
                </Link>
                <Link href="/appointments" className="hover:text-[#1D4ED8] hover:underline">
                  My Visits &amp; Docs
                </Link>
                <Link href="/search" className="hover:text-[#1D4ED8] hover:underline">
                  Search by Name
                </Link>
                <Link href="/rankings" className="hover:text-[#1D4ED8] hover:underline">
                  Specialty Rankings
                </Link>
                <Link href="/claim" className="hover:text-[#1D4ED8] hover:underline">
                  Doctor Portal
                </Link>
                <Link href="/remove-my-profile" className="hover:text-[#DC2626] hover:underline">
                  Opt-Out / Remove Profile
                </Link>
              </nav>
            </div>
          </footer>
        </AuthProvider>
      </body>
    </html>
  );
}
