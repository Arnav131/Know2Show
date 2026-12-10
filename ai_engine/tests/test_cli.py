"""Tests for the terminal CLI runner and --resume behavior."""

from pathlib import Path

import pytest

from app.cli import build_parser, run_cli_session

PYTHON_DEV_PACK = Path(__file__).resolve().parent.parent / "role_packs" / "python_dev.yaml"


def test_cli_parser_supports_run_and_resume() -> None:
    parser = build_parser()
    args = parser.parse_args(["run", "--resume", "sess_abc"])
    assert args.command == "run"
    assert args.resume == "sess_abc"


async def test_cli_run_and_resume_after_interruption(tmp_path: Path) -> None:
    db_file = tmp_path / "cli.db"
    outputs: list[str] = []

    answers_part1 = iter(["Synthetic first answer", "Synthetic second answer"])

    def input_interrupt_on_third(_prompt: str) -> str:
        try:
            return next(answers_part1)
        except StopIteration as exc:
            raise KeyboardInterrupt from exc

    with pytest.raises(KeyboardInterrupt):
        await run_cli_session(
            role_path=PYTHON_DEV_PACK,
            session_id="sess_cli_1",
            db_path=db_file,
            input_fn=input_interrupt_on_third,
            output_fn=outputs.append,
        )

    # Resume from saved checkpoint and answer remaining 3 questions
    answers_part2 = iter(["Answer 3", "Answer 4", "Answer 5"])
    report = await run_cli_session(
        resume_session_id="sess_cli_1",
        db_path=db_file,
        input_fn=lambda _p: next(answers_part2),
        output_fn=outputs.append,
    )

    assert report is not None
    assert report.session_id == "sess_cli_1"
    assert len(report.turns) == 5
    assert any("Resuming session: sess_cli_1" in line for line in outputs)
    assert any("Overall score: 4.00 / 5.00" in line for line in outputs)
