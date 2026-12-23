"""Configurable JSON video template loader (no code edits required)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .config import TEMPLATES_DIR, MediaError

DEFAULT_TEMPLATE_SETTINGS: dict[str, Any] = {
    "id": "educational",
    "name": "Educational Default",
    "description": "Template edukasi modern dengan subtitle jelas di zona aman.",
    "default_transition": "fade",
    "transition_duration_sec": 0.35,
    "default_motion": "zoom_in",
    "colors": {
        "backdrop": "#0F172A",
        "accent": "#38BDF8",
        "title_text": "#FFFFFF",
        "subtitle_primary": "#FFFFFF",
        "subtitle_highlight": "#FACC15",
        "subtitle_outline": "#0B0F19",
        "subtitle_box": "&H880F172A",
    },
    "typography": {
        "font_name": "DejaVu Sans",
        "title_font_size": 68,
        "subtitle_font_size": 58,
        "subtitle_bold": True,
        "subtitle_outline_width": 3,
    },
    "audio": {
        "bgm_volume": 0.16,
        "ducking": True,
        "fade_in_sec": 0.6,
        "fade_out_sec": 0.8,
    },
    "intro": {
        "enabled": False,
        "duration_sec": 2.0,
    },
    "outro": {
        "enabled": False,
        "duration_sec": 2.0,
        "cta_text": "Ikuti untuk insight berikutnya",
    },
}


def list_templates() -> list[dict[str, Any]]:
    """Return metadata for all JSON templates in media/templates/."""
    items: list[dict[str, Any]] = []
    if not TEMPLATES_DIR.is_dir():
        return items
    for file in sorted(TEMPLATES_DIR.glob("*.json")):
        try:
            data = json.loads(file.read_text(encoding="utf-8"))
            items.append(
                {
                    "id": data.get("id", file.stem),
                    "name": data.get("name", file.stem),
                    "description": data.get("description", ""),
                    "path": str(file),
                }
            )
        except Exception:
            continue
    return items


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(merged.get(k), dict):
            merged[k] = _deep_merge(merged[k], v)
        else:
            merged[k] = v
    return merged


def load_template(template_ref: str | dict[str, Any] | None) -> dict[str, Any]:
    """Load template by name, external JSON path, or inline override object."""
    if template_ref is None:
        return load_template("educational")
    if isinstance(template_ref, dict):
        base_id = template_ref.get("base_template") or template_ref.get("id") or "educational"
        base = load_template(str(base_id)) if isinstance(base_id, str) else dict(DEFAULT_TEMPLATE_SETTINGS)
        return _deep_merge(base, template_ref)

    key = str(template_ref).strip()
    candidate = Path(key)
    if not candidate.is_file():
        candidate = TEMPLATES_DIR / f"{key}.json"
    if not candidate.is_file():
        raise MediaError("MEDIA_TEMPLATE_NOT_FOUND", f"Template video '{template_ref}' tidak ditemukan.")

    try:
        loaded = json.loads(candidate.read_text(encoding="utf-8"))
    except Exception as exc:
        raise MediaError("MEDIA_TEMPLATE_INVALID", f"Template JSON '{candidate.name}' tidak valid: {exc}") from exc

    return _deep_merge(DEFAULT_TEMPLATE_SETTINGS, loaded)
