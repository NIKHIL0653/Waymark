"""RateLimiter protocol + in-process sliding-window adapter (Upstash-swappable)."""

from __future__ import annotations

import threading
import time
from collections import deque
from typing import Protocol


class RateLimiter(Protocol):
    def allow(self, key: str) -> bool: ...


class InMemorySlidingWindowRateLimiter:
    """Single-instance sliding-window rate limiter for v1 free tier."""
    # shortcut: per-process counters reset on Cloud Run cold starts and do not share state across instances; swap to Upstash Redis before scaling past max-instances=1.

    def __init__(self, max_requests: int = 120, window_seconds: int = 60) -> None:
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._buckets: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        cutoff = now - self._window_seconds
        with self._lock:
            if len(self._buckets) > 1000:
                stale = [k for k, dq in self._buckets.items() if not dq or dq[-1] <= cutoff]
                for stale_key in stale:
                    del self._buckets[stale_key]
            bucket = self._buckets.get(key)
            if bucket is not None:
                while bucket and bucket[0] <= cutoff:
                    bucket.popleft()
                if not bucket:
                    del self._buckets[key]
                    bucket = None
            if bucket is None:
                bucket = deque()
                self._buckets[key] = bucket
            if len(bucket) >= self._max_requests:
                return False
            bucket.append(now)
            return True
