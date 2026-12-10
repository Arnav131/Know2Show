"""Batch evaluation runner comparing judge scores against human-scored fixtures in evals/."""

import argparse
import asyncio
import json
from collections import defaultdict
from pathlib import Path

from langchain_core.runnables import Runnable
from pydantic import BaseModel, Field

from app.scoring.judge import JudgeOutputError, evaluate_answer

DEFAULT_EVALS_DIR = Path(__file__).resolve().parent


class EvalCase(BaseModel):
    """Single human-scored synthetic answer benchmark item."""

    id: str
    competency: str
    question: str
    ideal_points: list[str] = Field(min_length=1)
    rubric: dict[str, float] = Field(min_length=1)
    transcript: str
    human_score: float = Field(ge=1.0, le=5.0)


class CompetencyEvalStats(BaseModel):
    """Aggregated within-1-point agreement metrics for one competency."""

    total: int
    within_one: int
    accuracy: float


class EvalSummary(BaseModel):
    """Overall evaluation run summary across all loaded files."""

    total: int
    within_one: int
    accuracy: float
    errors: int = 0
    by_competency: dict[str, CompetencyEvalStats] = Field(default_factory=dict)


def load_eval_cases(evals_dir: Path) -> list[EvalCase]:
    """Load all .json and .jsonl eval files in evals_dir (excluding *.example.json)."""
    cases: list[EvalCase] = []
    files = sorted(
        p
        for p in evals_dir.iterdir()
        if p.is_file()
        and not p.name.endswith(".example.json")
        and p.suffix in {".json", ".jsonl"}
    )
    for file_path in files:
        raw = file_path.read_text(encoding="utf-8").strip()
        if not raw:
            continue
        if file_path.suffix == ".jsonl":
            for line in raw.splitlines():
                if line.strip():
                    cases.append(EvalCase.model_validate_json(line))
        else:
            parsed = json.loads(raw)
            items = parsed if isinstance(parsed, list) else [parsed]
            for item in items:
                cases.append(EvalCase.model_validate(item))
    return cases


async def run_evaluations(
    evals_dir: Path = DEFAULT_EVALS_DIR,
    *,
    llm: Runnable | None = None,
    limit: int | None = None,
) -> EvalSummary:
    """Evaluate every loaded case and compute within-1-point accuracy by competency."""
    cases = load_eval_cases(evals_dir)
    if limit is not None:
        cases = cases[:limit]

    counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])  # [within_one, total]
    errors = 0

    for case in cases:
        counts[case.competency][1] += 1
        try:
            evaluated = await evaluate_answer(
                question=case.question,
                ideal_points=case.ideal_points,
                rubric_weights=case.rubric,
                transcript=case.transcript,
                llm=llm,
            )
            if abs(evaluated.weighted_score - case.human_score) <= 1.0:
                counts[case.competency][0] += 1
        except JudgeOutputError:
            errors += 1

    by_competency: dict[str, CompetencyEvalStats] = {}
    total_all = 0
    within_all = 0
    for comp, (within, total) in sorted(counts.items()):
        total_all += total
        within_all += within
        acc = (within / total) if total else 0.0
        by_competency[comp] = CompetencyEvalStats(total=total, within_one=within, accuracy=acc)

    overall_acc = (within_all / total_all) if total_all else 0.0
    return EvalSummary(
        total=total_all,
        within_one=within_all,
        accuracy=overall_acc,
        errors=errors,
        by_competency=by_competency,
    )


def _print_summary(summary: EvalSummary) -> None:
    if summary.total == 0:
        print("No evaluation files found in evals/ (add .json or .jsonl files).")
        return
    print(f"Evaluated {summary.total} answer(s) (errors: {summary.errors})")
    for comp, stats in summary.by_competency.items():
        pct = stats.accuracy * 100.0
        print(f"  - {comp}: {stats.within_one}/{stats.total} within 1 point ({pct:.1f}%)")
    print(f"Overall: {summary.within_one}/{summary.total} ({summary.accuracy * 100.0:.1f}%)")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evals.run_eval")
    parser.add_argument("--dir", type=Path, default=DEFAULT_EVALS_DIR)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--min-accuracy", type=float, default=0.80)
    args = parser.parse_args(argv)

    summary = asyncio.run(run_evaluations(args.dir, limit=args.limit))
    _print_summary(summary)
    if summary.total > 0 and summary.accuracy < args.min_accuracy:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
