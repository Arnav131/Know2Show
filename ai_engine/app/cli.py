"""Terminal CLI runner for starting and resuming interviews."""

import argparse
import asyncio
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

from langgraph.types import Command

from app.config import get_settings
from app.graph.state import InterviewState
from app.graph.workflow import compile_interview_graph, open_sqlite_checkpointer
from app.scoring.role_pack import load_role_pack
from app.scoring.schemas import InterviewReport

DEFAULT_ROLE_PATH = Path("role_packs/python_dev.yaml")


def _extract_interrupt_payload(state_result: dict) -> dict | None:
    """Extract the first pending interrupt payload from an ainvoke result dict."""
    interrupts = state_result.get("__interrupt__")
    if not interrupts:
        return None
    first = interrupts[0]
    return first.value if hasattr(first, "value") else first


def _extract_snapshot_interrupt(snapshot: Any) -> dict[str, Any] | None:
    """Extract a pending interrupt payload from a LangGraph StateSnapshot."""
    for task in getattr(snapshot, "tasks", ()) or ():
        interrupts = getattr(task, "interrupts", ()) or ()
        if interrupts:
            first = interrupts[0]
            return first.value if hasattr(first, "value") else first
    return None


def _format_question(payload: dict) -> str:
    """Format an interview question or follow-up for terminal display."""
    comp = payload.get("competency", "general")
    text = payload.get("text", "")
    if payload.get("is_follow_up"):
        count = payload.get("follow_up_count", 1)
        return f"\n[{comp} | follow-up #{count}] {text}"
    return f"\n[{comp}] {text}"


async def run_cli_session(
    *,
    role_path: str | Path = DEFAULT_ROLE_PATH,
    session_id: str | None = None,
    resume_session_id: str | None = None,
    db_path: str | Path | None = None,
    input_fn: Callable[[str], str] = input,
    output_fn: Callable[[str], None] = print,
) -> InterviewReport | None:
    """Run or resume a terminal interview session backed by SQLite checkpoints."""
    settings = get_settings()
    resolved_db = Path(db_path) if db_path is not None else Path(settings.sqlite_db_path)
    active_session_id = resume_session_id or session_id or f"sess_{uuid.uuid4().hex[:8]}"
    config = {"configurable": {"thread_id": active_session_id}}

    async with open_sqlite_checkpointer(resolved_db) as checkpointer:
        graph = compile_interview_graph(checkpointer)

        if resume_session_id:
            snapshot = await graph.aget_state(config)
            if not snapshot.values:
                raise ValueError(f"No saved checkpoint found for session '{resume_session_id}'")
            if not snapshot.next and snapshot.values.get("final_report"):
                report = snapshot.values["final_report"]
                output_fn(f"Session {active_session_id} is already completed.")
                return report
            output_fn(f"Resuming session: {active_session_id}")
            pending = _extract_snapshot_interrupt(snapshot)
            result: dict = dict(snapshot.values)
        else:
            pack = load_role_pack(role_path)
            output_fn(f"Starting session: {active_session_id} (role: {pack.name})")
            output_fn("Tip: Press Ctrl+C anytime and resume with --resume " + active_session_id)
            initial = InterviewState(session_id=active_session_id, role_pack=pack)
            result = await graph.ainvoke(initial, config)
            pending = _extract_interrupt_payload(result)

        while pending is not None:
            output_fn(_format_question(pending))
            answer = input_fn("Your answer> ")
            result = await graph.ainvoke(Command(resume=answer), config)
            pending = _extract_interrupt_payload(result)

        report = result.get("final_report")
        if report is not None:
            output_fn(f"\nInterview completed for session {active_session_id}")
            output_fn(f"Overall score: {report.overall_score:.2f} / 5.00")
            for comp_name, comp_score in report.competency_scores.items():
                output_fn(f"  - {comp_name}: {comp_score:.2f}")
        return report


def build_parser() -> argparse.ArgumentParser:
    """Create CLI argument parser for python -m app.cli."""
    parser = argparse.ArgumentParser(prog="app.cli", description="AI Interview Engine CLI")
    subparsers = parser.add_subparsers(dest="command", required=True)

    run_parser = subparsers.add_parser("run", help="Start or resume a terminal interview")
    run_parser.add_argument(
        "--role",
        default=str(DEFAULT_ROLE_PATH),
        help="Path to role pack YAML file",
    )
    run_parser.add_argument("--session-id", default=None, help="Explicit session ID")
    run_parser.add_argument("--resume", default=None, help="Existing session ID to resume")
    run_parser.add_argument("--db", default=None, help="SQLite checkpoint database path")
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "run":
        try:
            asyncio.run(
                run_cli_session(
                    role_path=args.role,
                    session_id=args.session_id,
                    resume_session_id=args.resume,
                    db_path=args.db,
                )
            )
        except KeyboardInterrupt:
            print("\nInterview paused. Resume later with --resume <session_id>.")
            return 130
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
