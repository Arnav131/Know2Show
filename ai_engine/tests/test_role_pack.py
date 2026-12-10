"""Tests for YAML role pack loader and python_dev.yaml."""

from pathlib import Path

import pytest
from pydantic import ValidationError

from app.scoring.role_pack import load_role_pack

PYTHON_DEV_PACK = Path(__file__).resolve().parent.parent / "role_packs" / "python_dev.yaml"


def test_load_python_dev_role_pack() -> None:
    """python_dev.yaml must load cleanly with 5 questions across competencies."""
    pack = load_role_pack(PYTHON_DEV_PACK)
    assert pack.name == "python_developer"
    assert len(pack.questions) == 5
    competency_names = {c.name for c in pack.competencies}
    assert all(q.competency in competency_names for q in pack.questions)


def test_load_role_pack_missing_file(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError):
        load_role_pack(tmp_path / "does_not_exist.yaml")


def test_load_role_pack_invalid_schema(tmp_path: Path) -> None:
    bad_file = tmp_path / "bad.yaml"
    bad_file.write_text("name: broken\nduration_seconds: -10\n", encoding="utf-8")
    with pytest.raises(ValidationError):
        load_role_pack(bad_file)
