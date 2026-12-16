"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Award,
  CalendarCheck2,
  LogIn,
  LogOut,
  MapPin,
  Menu,
  PhoneCall,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { useAuth } from "./AuthProvider";
import { FindUrDrLogo } from "./FindUrDrLogo";

export function Navbar() {
  const pathname = usePathname();
  const { user, guestMode, firebaseReady, signOutUser, exitGuestMode } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileMenuOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  const desktopLinkClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
      active
        ? "bg-[#EFF6FF] text-[#1D4ED8]"
        : "text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
    }`;

  const mobileLinkClass = (active: boolean) =>
    `inline-flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
      active
        ? "bg-[#EFF6FF] text-[#1D4ED8]"
        : "text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
    }`;

  return (
    <header className="sticky top-0 z-40 border-b border-[#E2E8F0] bg-white/95 text-[#0F172A] backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-5">
          <Link href="/" className="flex shrink-0 items-center gap-2.5 py-0.5 pr-1">
            <FindUrDrLogo variant="on-light" />
            <span className="hidden items-center gap-1 rounded-full border border-[#DBEAFE] bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1D4ED8] md:inline-flex">
              <MapPin className="h-3 w-3 text-[#1D4ED8]" aria-hidden="true" /> Kota
            </span>
          </Link>

          {/* Desktop Navigation */}
          <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
            <Link href="/" className={desktopLinkClass(pathname === "/")}>
              Find Doctor
            </Link>
            <Link href="/appointments" className={desktopLinkClass(pathname === "/appointments")}>
              <CalendarCheck2 className="h-3.5 w-3.5 shrink-0 text-[#059669]" aria-hidden="true" />
              <span>My Visits</span>
            </Link>
            <Link href="/search" className={desktopLinkClass(pathname === "/search")}>
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Search Name</span>
            </Link>
            <Link href="/rankings" className={desktopLinkClass(pathname === "/rankings")}>
              <Award className="h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden="true" />
              <span>Rankings</span>
            </Link>
            <Link href="/claim" className={desktopLinkClass(pathname === "/claim")}>
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Doctor Portal</span>
            </Link>
          </nav>
        </div>

        {/* Desktop & Tablet Right Actions */}
        <div className="hidden items-center gap-2.5 sm:flex">
          <a
            href="tel:108"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-xs font-bold text-[#DC2626] transition-colors hover:bg-[#FEE2E2]"
            title="Medical emergency helpline in India"
          >
            <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
            108 / 112
          </a>

          {firebaseReady &&
            (user ? (
              <div className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1">
                <UserCheck className="h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
                <span className="max-w-[140px] truncate text-xs font-semibold text-[#0F172A]">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => signOutUser()}
                  title="Sign out"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold text-[#475569] transition-colors hover:bg-white hover:text-[#0F172A]"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <Link
                href="/login"
                onClick={() => {
                  if (guestMode) exitGuestMode();
                }}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#1E40AF]"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign In</span>
              </Link>
            ))}
        </div>

        {/* Compact Mobile & Medium Controls */}
        <div className="flex items-center gap-1.5 lg:hidden">
          <Link
            href="/appointments"
            className="inline-flex min-h-[40px] items-center gap-1 whitespace-nowrap rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] sm:hidden"
          >
            <CalendarCheck2 className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
            <span>Visits</span>
          </Link>

          <a
            href="tel:108"
            className="inline-flex min-h-[40px] items-center gap-1 whitespace-nowrap rounded-lg bg-[#DC2626] px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#B91C1C] sm:hidden"
            aria-label="Emergency helpline 108 or 112"
          >
            <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
            <span>108</span>
          </a>

          <button
            type="button"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav-drawer"
            aria-label={mobileMenuOpen ? "Close menu" : "Open navigation menu"}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile & Tablet Drawer */}
      {mobileMenuOpen && (
        <div
          id="mobile-nav-drawer"
          className="border-t border-[#E2E8F0] bg-white px-4 py-3 lg:hidden"
        >
          <nav aria-label="Mobile navigation" className="grid gap-1">
            <Link href="/" className={mobileLinkClass(pathname === "/")}>
              Find Doctor
            </Link>
            <Link href="/appointments" className={mobileLinkClass(pathname === "/appointments")}>
              <CalendarCheck2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
              My Visits &amp; Health Docs
            </Link>
            <Link href="/search" className={mobileLinkClass(pathname === "/search")}>
              <Search className="h-4 w-4" aria-hidden="true" />
              Search Name
            </Link>
            <Link href="/rankings" className={mobileLinkClass(pathname === "/rankings")}>
              <Award className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
              Rankings
            </Link>
            <Link href="/claim" className={mobileLinkClass(pathname === "/claim")}>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Doctor Portal
            </Link>
          </nav>

          {firebaseReady && (
            <div className="mt-3 border-t border-[#E2E8F0] pt-3">
              {user ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-[#334155]">
                    Signed in as {user.displayName || user.email}
                  </span>
                  <button
                    type="button"
                    onClick={() => signOutUser()}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 text-xs font-semibold text-[#0F172A]"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign Out
                  </button>
                </div>
              ) : (
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign In / Register
                </Link>
              )}
            </div>
          )}
        </div>
      )}
    </header>
  );
}
