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
