import { NextResponse } from "next/server";

const PHOTO_NAME_RE = /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const name = (searchParams.get("name") || "").trim();
  if (!PHOTO_NAME_RE.test(name)) {
    return NextResponse.json({ error: "Invalid photo reference." }, { status: 400 });
  }

  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ error: "Photo service is not configured." }, { status: 503 });
  }

  const rawWidth = Number(searchParams.get("w") || "800");
  const maxWidthPx = Number.isFinite(rawWidth)
    ? Math.min(1600, Math.max(100, Math.round(rawWidth)))
    : 800;

  const target = `https://places.googleapis.com/v1/${name}/media?maxWidthPx=${maxWidthPx}`;
  try {
    const upstream = await fetch(target, {
      headers: { "X-Goog-Api-Key": apiKey },
      redirect: "follow",
    });
    if (!upstream.ok) {
      return NextResponse.json({ error: "Upstream photo unavailable." }, { status: 502 });
    }
    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return NextResponse.json({ error: "Invalid upstream media type." }, { status: 502 });
    }
    const bytes = await upstream.arrayBuffer();
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400, s-maxage=86400",
      },
    });
  } catch {
    return NextResponse.json({ error: "Failed to load photo." }, { status: 502 });
  }
}
