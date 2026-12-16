import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { queryDoctorByIdOrSlug } from "@/lib/supabase-db";
import { DoctorDetailClient } from "@/components/DoctorDetailClient";

export const dynamic = "force-dynamic";

export default async function DoctorDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const doctor = await queryDoctorByIdOrSlug(id);

  if (!doctor) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <Link
        href="/"
        className="mb-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#1D4ED8] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to FindUrDr.
      </Link>
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8">
        <DoctorDetailClient doctor={doctor} />
      </div>
    </div>
  );
}
