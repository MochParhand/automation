"""FFprobe inspection helpers for source media and rendered video verification."""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .config import MediaError


@dataclass(frozen=True)
class MediaProbe:
    path: Path
    format_name: str
    duration_sec: float
    size_bytes: int
    bit_rate: int
    has_video: bool
    has_audio: bool
    width: int | None
    height: int | None
    fps: float | None
    pixel_format: str | None
    video_codec: str | None
    audio_codec: str | None
    sample_rate: int | None
    audio_duration_sec: float | None
    video_duration_sec: float | None
    raw: dict[str, Any]


def _parse_rate(rate_str: str | None) -> float | None:
    if not rate_str or rate_str in ("0/0", "N/A"):
        return None
    if "/" in rate_str:
        num, den = rate_str.split("/", 1)
        try:
            n = float(num)
            d = float(den)
            return n / d if d != 0 else None
        except ValueError:
            return None
    try:
        return float(rate_str)
    except ValueError:
        return None


def probe_media(path: str | Path, timeout: float = 15.0) -> MediaProbe:
    """Inspect a media file via ffprobe -of json cleanly."""
    target = Path(path)
    if not target.is_file():
        raise MediaError("MEDIA_INPUT_NOT_FOUND", f"File media tidak ditemukan: {target}")

    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        str(target),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
        )
    except FileNotFoundError as exc:
        raise MediaError("MEDIA_TOOL_MISSING", "ffprobe tidak ditemukan di PATH.") from exc
    except subprocess.TimeoutExpired as exc:
        raise MediaError("MEDIA_PROBE_TIMEOUT", f"ffprobe timeout untuk {target.name}.") from exc

    if proc.returncode != 0:
        raise MediaError(
            "MEDIA_CORRUPT_INPUT",
            f"ffprobe gagal membaca {target.name}",
            detail=proc.stderr[:400],
        )

    try:
        data = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise MediaError("MEDIA_PROBE_INVALID", "Output JSON ffprobe tidak valid.") from exc

    fmt = data.get("format") or {}
    streams = data.get("streams") or []
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    def _f(val: Any) -> float | None:
        try:
            return float(val) if val is not None and val != "N/A" else None
        except (TypeError, ValueError):
            return None

    def _i(val: Any) -> int | None:
        try:
            return int(val) if val is not None and val != "N/A" else None
        except (TypeError, ValueError):
            return None

    fmt_dur = _f(fmt.get("duration"))
    v_dur = _f(v_stream.get("duration")) if v_stream else None
    a_dur = _f(a_stream.get("duration")) if a_stream else None
    duration = fmt_dur if fmt_dur is not None else (v_dur or a_dur or 0.0)

    fps = None
    if v_stream:
        fps = _parse_rate(v_stream.get("r_frame_rate")) or _parse_rate(v_stream.get("avg_frame_rate"))

    return MediaProbe(
        path=target,
        format_name=str(fmt.get("format_name") or ""),
        duration_sec=duration,
        size_bytes=_i(fmt.get("size")) or target.stat().st_size,
        bit_rate=_i(fmt.get("bit_rate")) or 0,
        has_video=v_stream is not None,
        has_audio=a_stream is not None,
        width=_i(v_stream.get("width")) if v_stream else None,
        height=_i(v_stream.get("height")) if v_stream else None,
        fps=fps,
        pixel_format=v_stream.get("pix_fmt") if v_stream else None,
        video_codec=v_stream.get("codec_name") if v_stream else None,
        audio_codec=a_stream.get("codec_name") if a_stream else None,
        sample_rate=_i(a_stream.get("sample_rate")) if a_stream else None,
        audio_duration_sec=a_dur,
        video_duration_sec=v_dur,
        raw=data,
    )
