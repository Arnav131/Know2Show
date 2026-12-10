"""Tests for evals/run_eval.py within-1-point accuracy calculation."""

import json
from pathlib import Path

import pytest
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda

from evals.run_eval import run_evaluations


async def test_run_evaluations_splits_accuracy_by_competency(tmp_path: Path) -> None:
    cases_json = [
        {
            "id": "e1",
            "competency": "python_fundamentals",
            "question": "Q1",
            "ideal_points": ["mutable"],
            "rubric": {"correctness": 1.0},
            "transcript": "lists are mutable",
            "human_score": 4.0,
        },
        {
            "id": "e2",
            "competency": "concurrency",
            "question": "Q2",
            "ideal_points": ["GIL"],
            "rubric": {"correctness": 1.0},
            "transcript": "the GIL limits CPU threads",
            "human_score": 2.0,
        },
    ]
    (tmp_path / "batch1.json").write_text(json.dumps(cases_json), encoding="utf-8")

    # Also verify .example.json is skipped and .jsonl is loaded
    (tmp_path / "ignored.example.json").write_text("bad", encoding="utf-8")
    (tmp_path / "batch2.jsonl").write_text(
        json.dumps(
            {
                "id": "e3",
                "competency": "python_fundamentals",
                "question": "Q3",
                "ideal_points": ["hashable"],
                "rubric": {"correctness": 1.0},
                "transcript": "tuples need hashable elements",
                "human_score": 4.5,
            }
        )
        + "\n",
        encoding="utf-8",
    )

    def fake_judge(msgs) -> AIMessage:
        body = str(msgs[-1].content)
        if "lists are mutable" in body:
            quote, score = "lists are mutable", 4
        elif "the GIL limits CPU threads" in body:
            quote, score = "the GIL limits CPU threads", 5  # off by 3 -> miss
        else:
            quote, score = "tuples need hashable elements", 4
        return AIMessage(
            content=json.dumps(
                {
                    "scores": [{"criterion": "correctness", "score": score, "evidence": quote}],
                    "missing_points": [],
                    "follow_up": None,
                    "confidence": "medium",
                }
            )
        )

    summary = await run_evaluations(tmp_path, llm=RunnableLambda(fake_judge))
    assert summary.total == 3
    assert summary.within_one == 2
    assert summary.accuracy == pytest.approx(2 / 3)
    assert summary.by_competency["python_fundamentals"].within_one == 2
    assert summary.by_competency["python_fundamentals"].total == 2
    assert summary.by_competency["concurrency"].within_one == 0
    assert summary.by_competency["concurrency"].total == 1
