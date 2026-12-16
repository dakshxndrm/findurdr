import { createIpRateLimiter } from "./rate-limit";

const feedbackLimiter = createIpRateLimiter(5, 60_000);

export function resetFeedbackRateLimitForTests(): void {
  feedbackLimiter.reset();
}

export function checkFeedbackIpRateLimit(ip: string): boolean {
  return feedbackLimiter.check(ip);
}
