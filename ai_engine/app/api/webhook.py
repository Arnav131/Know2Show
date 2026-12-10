"""HMAC-SHA256 signed webhook delivery on interview completion."""

import hashlib
import hmac

import httpx

from app.scoring.schemas import InterviewReport


def sign_webhook_payload(payload_bytes: bytes, secret: str) -> str:
    """Compute an HMAC-SHA256 signature header value for a webhook payload."""
    digest = hmac.new(secret.encode("utf-8"), payload_bytes, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def verify_webhook_signature(
    payload_bytes: bytes,
    signature_header: str,
    secret: str,
) -> bool:
    """Verify an incoming webhook X-Interview-Signature header in constant time."""
    expected = sign_webhook_payload(payload_bytes, secret)
    return hmac.compare_digest(signature_header, expected)


async def send_completion_webhook(
    *,
    webhook_url: str,
    report: InterviewReport,
    secret: str,
    http_client: httpx.AsyncClient | None = None,
    timeout_seconds: float = 10.0,
) -> int:
    """POST the InterviewReport JSON to webhook_url signed with X-Interview-Signature."""
    body_bytes = report.model_dump_json().encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "X-Interview-Session-Id": report.session_id,
    }
    if secret:
        headers["X-Interview-Signature"] = sign_webhook_payload(body_bytes, secret)

    if http_client is not None:
        response = await http_client.post(
            webhook_url,
            content=body_bytes,
            headers=headers,
            timeout=timeout_seconds,
        )
        response.raise_for_status()
        return response.status_code

    async with httpx.AsyncClient(timeout=timeout_seconds) as client:
        response = await client.post(webhook_url, content=body_bytes, headers=headers)
        response.raise_for_status()
        return response.status_code
