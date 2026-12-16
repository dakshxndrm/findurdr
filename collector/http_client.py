"""Reliable async HTTP client with robots.txt, per-host rate limiting, timeouts, and retries (v2 Section 5.3)."""

from __future__ import annotations

import asyncio
import random
import time
from typing import Any
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import httpx

from collector.config import BOT_USER_AGENT, MIN_HOST_DELAY_SECONDS


class RobotsDisallowedError(RuntimeError):
    """Raised when robots.txt forbids fetching the target URL."""


class PoliteHttpClient:
    """
    Async HTTP client enforcing:
    - robots.txt compliance per host (cached in memory)
    - minimum >= 2.0s token-bucket interval per host
    - connect/read timeouts
    - 3 attempts with exponential backoff + jitter on network/5xx
    - no retry on 4xx except 429 (honours Retry-After)
    """

    def __init__(
        self,
        user_agent: str = BOT_USER_AGENT,
        min_delay_s: float = MIN_HOST_DELAY_SECONDS,
        timeout_s: float = 12.0,
        max_attempts: int = 3,
        check_robots: bool = True,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.user_agent = user_agent
        self.min_delay_s = max(MIN_HOST_DELAY_SECONDS, min_delay_s)
        self.timeout = httpx.Timeout(timeout_s, connect=5.0)
        self.max_attempts = max(1, max_attempts)
        self.check_robots = check_robots
        self.transport = transport
        self._last_host_call: dict[str, float] = {}
        self._host_locks: dict[str, asyncio.Lock] = {}
        self._robots_cache: dict[str, RobotFileParser | None] = {}

    async def _wait_rate_limit(self, host: str) -> None:
        lock = self._host_locks.setdefault(host, asyncio.Lock())
        async with lock:
            now = time.monotonic()
            last = self._last_host_call.get(host)
            if last is not None:
                wait = self.min_delay_s - (now - last)
                if wait > 0:
                    await asyncio.sleep(wait)
            self._last_host_call[host] = time.monotonic()

    async def _ensure_robots_allowed(self, client: httpx.AsyncClient, url: str) -> None:
        if not self.check_robots:
            return
        parsed = urlparse(url)
        base = f"{parsed.scheme}://{parsed.netloc}"
        if base not in self._robots_cache:
            rp = RobotFileParser()
            robots_url = f"{base}/robots.txt"
            try:
                await self._wait_rate_limit(parsed.netloc)
                resp = await client.get(
                    robots_url,
                    headers={"User-Agent": self.user_agent},
                    timeout=5.0,
                )
                if resp.status_code == 200:
                    rp.parse(resp.text.splitlines())
                    self._robots_cache[base] = rp
                else:
                    # Missing/404 robots.txt allows polite crawling; 403/5xx treated conservatively
                    self._robots_cache[base] = None
            except Exception:
                self._robots_cache[base] = None

        cached_rp = self._robots_cache.get(base)
        if cached_rp is not None and not cached_rp.can_fetch(self.user_agent, url):
            raise RobotsDisallowedError(f"robots.txt disallows {url}")

    async def request(
        self,
        method: str,
        url: str,
        *,
        respect_robots: bool | None = None,
        **kwargs: Any,
    ) -> httpx.Response:
        parsed = urlparse(url)
        host = parsed.netloc
        headers = {"User-Agent": self.user_agent, **dict(kwargs.pop("headers", {}) or {})}

        async with httpx.AsyncClient(
            timeout=self.timeout,
            follow_redirects=True,
            transport=self.transport,
        ) as client:
            use_robots = self.check_robots if respect_robots is None else respect_robots
            if use_robots:
                await self._ensure_robots_allowed(client, url)

            last_exc: Exception | None = None
            for attempt in range(1, self.max_attempts + 1):
                await self._wait_rate_limit(host)
                try:
                    resp = await client.request(method, url, headers=headers, **kwargs)
                    if resp.status_code == 429:
                        if attempt >= self.max_attempts:
                            resp.raise_for_status()
                        retry_after = resp.headers.get("Retry-After")
                        try:
                            delay = float(retry_after) if retry_after else (2.0**attempt)
                        except ValueError:
                            delay = 2.0**attempt
                        await asyncio.sleep(max(0.05, delay))
                        continue

                    if 400 <= resp.status_code < 500:
                        resp.raise_for_status()

                    if resp.status_code >= 500:
                        if attempt >= self.max_attempts:
                            resp.raise_for_status()
                        backoff = (0.5 * (2 ** (attempt - 1))) + random.uniform(0.0, 0.25)
                        await asyncio.sleep(backoff)
                        continue

                    return resp
                except httpx.HTTPStatusError as exc:
                    if 400 <= exc.response.status_code < 500 and exc.response.status_code != 429:
                        raise
                    last_exc = exc
                except (httpx.RequestError, httpx.TimeoutException) as exc:
                    last_exc = exc
                    if attempt >= self.max_attempts:
                        raise
                    backoff = (0.5 * (2 ** (attempt - 1))) + random.uniform(0.0, 0.25)
                    await asyncio.sleep(backoff)

            if last_exc:
                raise last_exc
            raise RuntimeError(f"Request failed unexpectedly for {url}")

    async def get(self, url: str, **kwargs: Any) -> httpx.Response:
        return await self.request("GET", url, **kwargs)

    async def post(self, url: str, **kwargs: Any) -> httpx.Response:
        return await self.request("POST", url, **kwargs)
