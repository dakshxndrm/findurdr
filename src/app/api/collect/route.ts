import { NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { runPythonCollector } from "@/lib/doctor-mapper";

export async function POST(req: Request) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (process.env.VERCEL === "1") {
    return NextResponse.json(
      {
        ok: false,
        error:
          "On-demand Python collector is disabled in Vercel serverless runtime. Run ingestion locally or via GitHub Actions (refresh.yml).",
      },
      { status: 503 }
    );
  }

  try {
    let body: { city?: string; specialty?: string };
    try {
      body = (await req.json()) as { city?: string; specialty?: string };
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
    }
    const city = (body.city || "Kota, Rajasthan").trim();
    const specialty = (body.specialty || "General Physician").trim();

    const result = await runPythonCollector(city, specialty);
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Collection error" },
      { status: 500 }
    );
  }
}
