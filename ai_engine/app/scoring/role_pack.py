"""YAML loader for role pack configuration files."""

from pathlib import Path

import yaml

from app.scoring.schemas import RolePack


def load_role_pack(path: str | Path) -> RolePack:
    """Load and validate a RolePack YAML file."""
    file_path = Path(path)
    if not file_path.is_file():
        raise FileNotFoundError(f"Role pack file not found: {file_path}")

    raw_text = file_path.read_text(encoding="utf-8")
    parsed = yaml.safe_load(raw_text)
    if not isinstance(parsed, dict):
        raise ValueError(f"Role pack YAML must deserialize to a mapping: {file_path}")
    return RolePack.model_validate(parsed)
