import { NextResponse } from "next/server";

export function getClientIp(req: Request): string {
  const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "local";
}

export function createIpRateLimiter(maxPerWindow = 5, windowMs = 60_000) {
  const ipMap = new Map<string, number[]>();

  return {
    check(ip: string): boolean {
      const now = Date.now();
      for (const [k, timestamps] of ipMap.entries()) {
        const fresh = timestamps.filter((t) => now - t < windowMs);
        if (fresh.length === 0) ipMap.delete(k);
        else ipMap.set(k, fresh);
      }
      const current = ipMap.get(ip) ?? [];
      if (current.length >= maxPerWindow) return false;
      current.push(now);
      ipMap.set(ip, current);
      return true;
    },
    reset(): void {
      ipMap.clear();
    },
  };
}

const feedbackLimiter = createIpRateLimiter(5, 60_000);
const otpLimiter = createIpRateLimiter(5, 60_000);

export function checkFeedbackIpRateLimit(ip: string): boolean {
  return feedbackLimiter.check(ip);
}

export function checkOtpIpRateLimit(ip: string): boolean {
  return otpLimiter.check(ip);
}

export function resetRateLimitersForTests(): void {
  feedbackLimiter.reset();
  otpLimiter.reset();
}

export async function parseJsonBody<T>(
  req: Request
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  try {
    const data = (await req.json()) as T;
    if (!data || typeof data !== "object") {
      return {
        ok: false,
        response: NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }),
      };
    }
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }),
    };
  }
}
