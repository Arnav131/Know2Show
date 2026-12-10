"""Standalone contract client driven solely by openapi.json and the WS event contract."""

import argparse
import asyncio
import json
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx
import websockets


def _to_ws_base(http_url: str) -> str:
    parsed = urlparse(http_url)
    scheme = "wss" if parsed.scheme == "https" else "ws"
    return f"{scheme}://{parsed.netloc}"


async def run_contract_interview(
    *,
    base_url: str,
    api_key: str,
    openapi_path: Path | None = None,
    role_pack_path: str = "role_packs/python_dev.yaml",
    answers: list[str] | None = None,
    webhook_url: str | None = None,
) -> dict[str, Any]:
    """Run a complete text interview against a live server using only REST + WS contracts."""
    headers = {"X-API-Key": api_key}

    async with httpx.AsyncClient(base_url=base_url, timeout=15.0) as client:
        if openapi_path is not None and openapi_path.is_file():
            spec = json.loads(openapi_path.read_text(encoding="utf-8"))
        else:
            spec_resp = await client.get("/openapi.json")
            spec_resp.raise_for_status()
            spec = spec_resp.json()

        paths = spec.get("paths", {})
        sessions_path = "/v1/sessions"
        if sessions_path not in paths:
            raise RuntimeError(f"{sessions_path} missing from OpenAPI spec")

        create_resp = await client.post(
            sessions_path,
            headers=headers,
            json={
                "role_pack_path": role_pack_path,
                "webhook_url": webhook_url,
            },
        )
        create_resp.raise_for_status()
        session_info = create_resp.json()
        session_id = session_info["session_id"]
        ws_url = session_info["ws_url"]
        token = session_info["session_token"]

        ws_full_url = f"{_to_ws_base(base_url)}{ws_url}"
        answer_iter = iter(answers or [])
        seq_out = 0
        received_events: list[dict[str, Any]] = []

        async with websockets.connect(
            ws_full_url,
            additional_headers={"Authorization": f"Bearer {token}"},
        ) as ws:
            while True:
                raw = await ws.recv()
                if isinstance(raw, bytes):
                    # Binary TTS WAV audio frame from engine
                    continue
                event = json.loads(raw)
                received_events.append(event)

                # Contract guarantee: scores and reports never cross the candidate socket
                data_obj = event.get("data", {})
                if "scores" in data_obj or "overall_score" in data_obj:
                    raise RuntimeError("Contract violation: score data received on WS")

                ev_type = event["type"]
                if ev_type == "question.text":
                    try:
                        reply = next(answer_iter)
                    except StopIteration:
                        reply = "Synthetic candidate answer explaining the concept clearly."
                    seq_out += 1
                    await ws.send(
                        json.dumps(
                            {
                                "type": "answer.text",
                                "session_id": session_id,
                                "seq": seq_out,
                                "data": {"text": reply},
                            }
                        )
                    )
                elif ev_type == "session.completed":
                    break
                elif ev_type == "error":
                    raise RuntimeError(f"Engine returned WS error: {event['data']}")

        report_resp = await client.get(f"/v1/sessions/{session_id}/report", headers=headers)
        report_resp.raise_for_status()
        return {
            "session_id": session_id,
            "events": received_events,
            "report": report_resp.json(),
        }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="client_demo.run_demo")
    parser.add_argument("--url", default="http://127.0.0.1:8000")
    parser.add_argument("--api-key", required=True)
    parser.add_argument("--openapi", type=Path, default=Path("openapi.json"))
    parser.add_argument("--role-pack", default="role_packs/python_dev.yaml")
    args = parser.parse_args(argv)

    result = asyncio.run(
        run_contract_interview(
            base_url=args.url,
            api_key=args.api_key,
            openapi_path=args.openapi,
            role_pack_path=args.role_pack,
        )
    )
    report = result["report"]
    print(f"Completed session {result['session_id']} | overall={report['overall_score']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
