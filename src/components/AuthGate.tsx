"use client";

import { useState } from "react";
import { ArrowRight, Lock, Mail, ShieldCheck, User } from "lucide-react";
import { useAuth } from "./AuthProvider";
import { FindUrDrLogo } from "./FindUrDrLogo";

interface AuthGateProps {
  onSuccess?: () => void;
  allowGuest?: boolean;
}

function mapFirebaseError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "Authentication failed";
  if (msg.includes("auth/invalid-credential") || msg.includes("auth/wrong-password")) {
    return "Invalid email or password.";
  }
  if (msg.includes("auth/email-already-in-use")) {
    return "An account with this email already exists. Try signing in.";
  }
  if (msg.includes("auth/weak-password")) {
    return "Password should be at least 6 characters.";
  }
  if (msg.includes("auth/popup-closed-by-user")) {
    return "Google sign-in popup was closed before finishing.";
  }
  if (msg.includes("auth/operation-not-allowed")) {
    return "This sign-in method isn't enabled yet in Firebase Console → Authentication → Sign-in method.";
  }
  return msg.replace("Firebase: ", "");
}

export function AuthGate({ onSuccess, allowGuest = true }: AuthGateProps) {
  const { signInWithGoogle, signInWithEmail, signUpWithEmail, continueAsGuest } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGoogle() {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
      onSuccess?.();
    } catch (err) {
      setError(mapFirebaseError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "signin") {
        await signInWithEmail(email, password);
      } else {
        await signUpWithEmail(name, email, password);
      }
      onSuccess?.();
    } catch (err) {
      setError(mapFirebaseError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8">
      <div className="text-center">
        <div className="flex justify-center">
          <FindUrDrLogo variant="on-light" />
        </div>
        <h1 className="font-display mt-4 text-2xl font-extrabold text-[#0F172A]">
          {mode === "signin" ? "Sign in to your account" : "Create your FindUrDr. account"}
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-[#475569]">
          Save your doctor shortlists and access verified specialist profiles in Kota &amp; across India.
        </p>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-1 rounded-lg bg-[#F1F5F9] p-1 text-xs font-semibold">
        <button
          type="button"
          onClick={() => {
            setMode("signin");
            setError(null);
          }}
          className={`min-h-[36px] rounded-md py-2 transition-colors ${
            mode === "signin" ? "bg-white text-[#0F172A] shadow-2xs" : "text-[#475569] hover:text-[#0F172A]"
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setMode("signup");
            setError(null);
          }}
          className={`min-h-[36px] rounded-md py-2 transition-colors ${
            mode === "signup" ? "bg-white text-[#0F172A] shadow-2xs" : "text-[#475569] hover:text-[#0F172A]"
          }`}
        >
          Create Account
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#DC2626]"
        >
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={handleGoogle}
        disabled={busy}
        className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-lg border border-[#E2E8F0] bg-white py-2.5 text-sm font-semibold text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:opacity-50"
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
          />
        </svg>
        Continue with Google
      </button>

      <div className="my-4 flex items-center gap-3 text-xs font-medium uppercase tracking-wider text-[#475569]">
        <div className="h-px flex-1 bg-[#E2E8F0]" />
        or with email
        <div className="h-px flex-1 bg-[#E2E8F0]" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {mode === "signup" && (
          <div>
            <label htmlFor="auth-name" className="mb-1 block text-xs font-semibold text-[#0F172A]">
              Full Name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[#475569]" aria-hidden="true" />
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your full name"
                className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 pl-9 pr-3 text-sm focus:border-[#1D4ED8] focus:bg-white"
              />
            </div>
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className="mb-1 block text-xs font-semibold text-[#0F172A]">
            Email Address
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[#475569]" aria-hidden="true" />
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 pl-9 pr-3 text-sm focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>
        </div>

        <div>
          <label htmlFor="auth-password" className="mb-1 block text-xs font-semibold text-[#0F172A]">
            Password
          </label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[#475569]" aria-hidden="true" />
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 6 characters"
              className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 pl-9 pr-3 text-sm focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50"
        >
          {busy ? "Please wait..." : mode === "signin" ? "Sign In" : "Create Account"}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      {allowGuest && (
        <div className="mt-5 border-t border-[#E2E8F0] pt-4 text-center">
          <button
            type="button"
            onClick={() => {
              continueAsGuest();
              onSuccess?.();
            }}
            className="text-xs font-semibold text-[#475569] underline-offset-2 hover:text-[#1D4ED8] hover:underline"
          >
            Continue without signing in (Guest Access) →
          </button>
        </div>
      )}

      <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-[#475569]">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
        Symptom searches are never tied to your login identity.
      </p>
    </div>
  );
}
