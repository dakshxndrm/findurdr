"use client";

import { useRouter } from "next/navigation";
import { AuthGate } from "@/components/AuthGate";

export default function LoginPage() {
  const router = useRouter();

  return (
    <div className="mx-auto flex min-h-[75vh] max-w-6xl items-center justify-center px-4 py-12">
      <AuthGate onSuccess={() => router.push("/")} />
    </div>
  );
}
