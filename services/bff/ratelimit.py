from __future__ import annotations

import time
import uuid
from dataclasses import dataclass

from fastapi import HTTPException, Request
from redis.asyncio import Redis
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse, Response

from settings import Settings

# Sliding-window limiter. All ZSET mutations run in one EVAL so concurrent requests
# cannot sneak past the cap (unlike a non-atomic pipeline of ZREMRANGE/ZADD/ZCARD).
_SLIDING_WINDOW_LUA = """
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call("ZREMRANGEBYSCORE", key, 0, now - window)
local count = redis.call("ZCARD", key)
if count >= limit then
  local oldest = redis.call("ZRANGE", key, 0, 0, "WITHSCORES")
  local retry = window
  if oldest[2] then
    retry = math.ceil((tonumber(oldest[2]) + window) - now)
    if retry < 1 then retry = 1 end
  end
  redis.call("EXPIRE", key, window)
  return {0, retry, count}
end
redis.call("ZADD", key, now, member)
redis.call("EXPIRE", key, window)
return {1, 0, count + 1}
"""

_SKIP_PREFIXES = ("/health", "/metrics", "/docs", "/openapi.json", "/redoc")


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    retry_after: int
    scope: str
    key: str


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _route_id(request: Request) -> str:
    route = request.scope.get("route")
    path = getattr(route, "path", None) or request.url.path
    return f"{request.method}:{path}"


async def check_sliding_window(
    redis: Redis,
    *,
    scope: str,
    identity: str,
    route: str,
    limit: int,
    window_seconds: int,
) -> RateLimitDecision:
    key = f"rl:{scope}:{identity}:{route}"
    now = time.time()
    member = f"{now:.6f}:{uuid.uuid4()}"
    allowed, retry_after, _count = await redis.eval(
        _SLIDING_WINDOW_LUA,
        1,
        key,
        now,
        window_seconds,
        limit,
        member,
    )
    return RateLimitDecision(
        allowed=int(allowed) == 1,
        retry_after=int(retry_after),
        scope=scope,
        key=key,
    )


class SlidingWindowRateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, settings: Settings):
        super().__init__(app)
        self.settings = settings

    async def dispatch(self, request: Request, call_next) -> Response:
        if not self.settings.rate_limit_enabled:
            return await call_next(request)
        path = request.url.path
        if any(path == p or path.startswith(p + "/") for p in _SKIP_PREFIXES):
            return await call_next(request)
        if not path.startswith("/api") and not path.startswith("/admin"):
            return await call_next(request)

        redis: Redis | None = getattr(request.app.state, "redis", None)
        if redis is None:
            return await call_next(request)

        route = _route_id(request)
        window = self.settings.rate_limit_window_seconds
        identities: list[tuple[str, str, int]] = [
            ("ip", _client_ip(request), self.settings.rate_limit_ip),
        ]
        device = request.headers.get("x-device-id")
        ticket = request.headers.get("x-ticket-id")
        if device:
            identities.append(("device", device, self.settings.rate_limit_device))
        if ticket:
            identities.append(("ticket", ticket, self.settings.rate_limit_ticket))

        for scope, identity, limit in identities:
            decision = await check_sliding_window(
                redis,
                scope=scope,
                identity=identity,
                route=route,
                limit=limit,
                window_seconds=window,
            )
            if not decision.allowed:
                retry = max(decision.retry_after, 1)
                return JSONResponse(
                    status_code=429,
                    content={
                        "error": "rate_limited",
                        "scope": scope,
                        "retry_after": retry,
                    },
                    headers={"Retry-After": str(retry)},
                )

        return await call_next(request)


def rate_limit_http_exception(retry_after: int, scope: str) -> HTTPException:
    raise HTTPException(
        status_code=429,
        detail={"error": "rate_limited", "scope": scope, "retry_after": retry_after},
        headers={"Retry-After": str(max(retry_after, 1))},
    )
