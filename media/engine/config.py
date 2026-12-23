"""Configuration presets, error codes, cross-platform font lookup, and safe-zone constants."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

MEDIA_ROOT = Path(__file__).resolve().parents[1]
TEMPLATES_DIR = MEDIA_ROOT / "templates"
ASSETS_DIR = MEDIA_ROOT / "assets"
FONTS_DIR = ASSETS_DIR / "fonts"

SUPPORTED_DURATIONS = (15, 30, 45, 60, 90)


class MediaError(RuntimeError):
    """Structured error carrying stable MEDIA_* error codes for backend/worker callers."""

    def __init__(self, code: str, message: str, detail: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail


@dataclass(frozen=True)
class OutputPreset:
    name: str
    width: int
    height: int
    aspect_ratio: str
    fps: int = 30
    video_codec: str = "libx264"
    audio_codec: str = "aac"
    pixel_format: str = "yuv420p"
    safe_margin_top_px: int = 260
    safe_margin_bottom_px: int = 440
    safe_margin_left_px: int = 90
    safe_margin_right_px: int = 150
    max_chars_per_line: int = 26


OUTPUT_PRESETS: dict[str, OutputPreset] = {
    "vertical": OutputPreset(
        name="vertical",
        width=1080,
        height=1920,
        aspect_ratio="9:16",
        safe_margin_top_px=260,
        safe_margin_bottom_px=440,
        safe_margin_left_px=90,
        safe_margin_right_px=150,
        max_chars_per_line=26,
    ),
    "landscape": OutputPreset(
        name="landscape",
        width=1920,
        height=1080,
        aspect_ratio="16:9",
        safe_margin_top_px=80,
        safe_margin_bottom_px=110,
        safe_margin_left_px=120,
        safe_margin_right_px=120,
        max_chars_per_line=48,
    ),
    "square": OutputPreset(
        name="square",
        width=1080,
        height=1080,
        aspect_ratio="1:1",
        safe_margin_top_px=100,
        safe_margin_bottom_px=180,
        safe_margin_left_px=90,
        safe_margin_right_px=90,
        max_chars_per_line=30,
    ),
}


def resolve_font_name_and_file(preferred: str | None = None) -> tuple[str, Path | None]:
    """Return an open-source or local system font name and file path safely across OSes."""
    candidates: list[tuple[str, Path]] = []

    if FONTS_DIR.is_dir():
        for ext in ("*.ttf", "*.otf"):
            for font_file in sorted(FONTS_DIR.glob(ext)):
                candidates.append((font_file.stem, font_file))

    if os.name == "nt":
        win_fonts = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
        candidates.extend(
            [
                ("DejaVu Sans", win_fonts / "DejaVuSans-Bold.ttf"),
                ("Liberation Sans", win_fonts / "LiberationSans-Bold.ttf"),
                ("Segoe UI", win_fonts / "segoeuib.ttf"),
                ("Arial", win_fonts / "arialbd.ttf"),
                ("Arial", win_fonts / "arial.ttf"),
            ]
        )
    else:
        candidates.extend(
            [
                ("DejaVu Sans", Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf")),
                ("DejaVu Sans", Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")),
                ("Liberation Sans", Path("/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf")),
                ("Noto Sans", Path("/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf")),
            ]
        )

    if preferred:
        pref_path = Path(preferred)
        if pref_path.is_file():
            return pref_path.stem, pref_path
        for name, path in candidates:
            if name.lower() == preferred.lower() and path.is_file():
                return name, path

    for name, path in candidates:
        if path.is_file():
            return name, path

    return "DejaVu Sans", None
