"""API key and short-lived session token authentication helpers."""

import hmac
import time
from typing import Annotated, Any

import jwt
from fastapi import Depends, HTTPException, Request, Security, status
from fastapi.security import APIKeyHeader

from app.config import Settings

API_KEY_HEADER = APIKeyHeader(name="X-API-Key", auto_error=False)


class SessionTokenError(ValueError):
    """Raised when a candidate WebSocket session token is missing, invalid, or expired."""


def get_app_settings(request: Request) -> Settings:
    """Resolve active Settings from app state."""
    return request.app.state.engine.settings


def require_backend_api_key(
    api_key: Annotated[str | None, Security(API_KEY_HEADER)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> str:
    """Enforce backend X-API-Key auth on protected REST routes."""
    expected = settings.engine_api_key.get_secret_value()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Engine API key is not configured",
        )
    if not api_key or not hmac.compare_digest(api_key, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing API key",
        )
    return api_key


def create_session_token(
    session_id: str,
    settings: Settings,
    *,
    ttl_seconds: int | None = None,
) -> tuple[str, int]:
    """Mint a short-lived HS256 token scoped strictly to WS /v1/sessions/{id}/stream."""
    secret = settings.session_token_secret.get_secret_value()
    if not secret:
        raise ValueError("SESSION_TOKEN_SECRET must be configured")

    ttl = ttl_seconds if ttl_seconds is not None else settings.session_token_ttl_seconds
    now = int(time.time())
    payload: dict[str, Any] = {
        "sub": session_id,
        "scope": "ws",
        "iat": now,
        "exp": now + ttl,
    }
    token = jwt.encode(payload, secret, algorithm="HS256")
    return token, ttl


def verify_session_token(
    token: str | None,
    expected_session_id: str,
    settings: Settings,
) -> dict[str, Any]:
    """Verify a candidate WebSocket session token's signature, expiry, scope, and subject."""
    if not token:
        raise SessionTokenError("Missing session token")
    secret = settings.session_token_secret.get_secret_value()
    if not secret:
        raise SessionTokenError("Session token secret not configured")

    try:
        claims = jwt.decode(token, secret, algorithms=["HS256"])
    except jwt.ExpiredSignatureError as exc:
        raise SessionTokenError("Session token expired") from exc
    except jwt.PyJWTError as exc:
        raise SessionTokenError("Invalid session token") from exc

    if claims.get("scope") != "ws":
        raise SessionTokenError("Token scope is not authorized for WebSocket access")
    if claims.get("sub") != expected_session_id:
        raise SessionTokenError("Token session_id mismatch")
    return claims
