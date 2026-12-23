"""Automatic subtitle generation, Whisper/faster-whisper integration, and safe-zone ASS rendering."""

from __future__ import annotations

import importlib.util
import re
import textwrap
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .config import OutputPreset, resolve_font_name_and_file
from .schema import MediaJob, SceneSpec


@dataclass(frozen=True)
class SubtitleCue:
    start_sec: float
    end_sec: float
    text: str


@dataclass(frozen=True)
class SubtitleBuildResult:
    enabled: bool
    ass_path: Path | None
    srt_path: Path | None
    cues: list[SubtitleCue]
    engine_used: str
    safe_zone: dict[str, int]
    max_chars_per_line: int
    play_res_x: int
    play_res_y: int


def _wrap_caption(text: str, max_chars: int) -> str:
    lines: list[str] = []
    for raw_line in text.replace("\r\n", "\n").split("\n"):
        cleaned = " ".join(raw_line.split())
        if not cleaned:
            continue
        wrapped = textwrap.wrap(cleaned, width=max_chars, break_long_words=True, break_on_hyphens=False)
        lines.extend(wrapped or [cleaned])
    # Clamp cleanly within at most 3 short lines never exceeding max_chars per line
    if len(lines) > 3:
        lines = lines[:3]
        if len(lines[-1]) > max_chars - 3:
            lines[-1] = lines[-1][: max_chars - 3].rstrip() + "..."
    return r"\N".join(lines)


def _format_ass_time(seconds: float) -> str:
    total_cs = max(0, int(round(seconds * 100)))
    cs = total_cs % 100
    total_sec = total_cs // 100
    sec = total_sec % 60
    total_min = total_sec // 60
    mins = total_min % 60
    hrs = total_min // 60
    return f"{hrs}:{mins:02d}:{sec:02d}.{cs:02d}"


def _format_srt_time(seconds: float) -> str:
    total_ms = max(0, int(round(seconds * 1000)))
    ms = total_ms % 1000
    total_sec = total_ms // 1000
    sec = total_sec % 60
    total_min = total_sec // 60
    mins = total_min % 60
    hrs = total_min // 60
    return f"{hrs:02d}:{mins:02d}:{sec:02d},{ms:03d}"


def _hex_to_ass_bgr(color: str, alpha_hex: str = "00") -> str:
    raw = color.strip()
    if raw.startswith("&H"):
        return raw
    raw = raw.lstrip("#")
    if len(raw) == 6:
        r, g, b = raw[0:2], raw[2:4], raw[4:6]
        return f"&H{alpha_hex}{b}{g}{r}".upper()
    return "&H00FFFFFF"


def _parse_srt_file(path: Path) -> list[SubtitleCue]:
    raw = path.read_text(encoding="utf-8-sig")
    blocks = re.split(r"\r?\n\r?\n+", raw.strip())
    cues: list[SubtitleCue] = []
    ts_re = re.compile(
        r"(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})"
    )

    def to_sec(h: str, m: str, s: str, ms: str) -> float:
        return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0

    for block in blocks:
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if not lines:
            continue
        ts_idx = 0
        m = ts_re.search(lines[0])
        if not m and len(lines) > 1:
            ts_idx = 1
            m = ts_re.search(lines[1])
        if not m:
            continue
        start = to_sec(*m.groups()[0:4])
        end = to_sec(*m.groups()[4:8])
        text = " ".join(lines[ts_idx + 1 :]).strip()
        if text and end > start:
            cues.append(SubtitleCue(start_sec=start, end_sec=end, text=text))
    return cues


def _try_local_whisper(audio_path: Path, language: str) -> tuple[list[SubtitleCue], str] | None:
    """Use faster-whisper or openai-whisper locally when installed, without downloading unpaid API calls."""
    if importlib.util.find_spec("faster_whisper") is not None:
        try:
            from faster_whisper import WhisperModel  # type: ignore

            model = WhisperModel("tiny", device="cpu", compute_type="int8")
            segments, _ = model.transcribe(str(audio_path), language=language or "id")
            cues = [
                SubtitleCue(start_sec=float(seg.start), end_sec=float(seg.end), text=seg.text.strip())
                for seg in segments
                if seg.text and seg.text.strip()
            ]
            if cues:
                return cues, "faster-whisper"
        except Exception:
            pass

    if importlib.util.find_spec("whisper") is not None:
        try:
            import whisper  # type: ignore

            model = whisper.load_model("tiny", device="cpu")
            res = model.transcribe(str(audio_path), language=language or "id")
            cues = [
                SubtitleCue(start_sec=float(seg["start"]), end_sec=float(seg["end"]), text=str(seg["text"]).strip())
                for seg in res.get("segments", [])
                if str(seg.get("text", "")).strip()
            ]
            if cues:
                return cues, "openai-whisper"
        except Exception:
            pass
    return None


def _build_cues_from_transcript_or_scenes(
    scenes: list[SceneSpec],
    transcript: str | None,
    timeline_offset: float,
    scene_windows: list[tuple[float, float]],
) -> tuple[list[SubtitleCue], str]:
    cues: list[SubtitleCue] = []
    # Prefer explicit per-scene captions mapped to exact scene time windows
    if any(s.caption for s in scenes) and len(scene_windows) == len(scenes):
        for scene, (start, end) in zip(scenes, scene_windows):
            if not scene.caption:
                continue
            span = max(0.4, end - start)
            # Split long caption sentences evenly inside the scene window
            parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+", scene.caption) if p.strip()]
            if not parts:
                parts = [scene.caption]
            step = span / len(parts)
            for idx, part in enumerate(parts):
                cues.append(
                    SubtitleCue(
                        start_sec=round(start + idx * step, 2),
                        end_sec=round(start + (idx + 1) * step, 2),
                        text=part,
                    )
                )
        return cues, "scene_captions"

    if transcript:
        sentences = [p.strip() for p in re.split(r"(?<=[.!?])\s+|\n+", transcript) if p.strip()]
        if not sentences:
            sentences = [transcript.strip()]
        total_start = scene_windows[0][0] if scene_windows else timeline_offset
        total_end = scene_windows[-1][1] if scene_windows else (timeline_offset + sum(s.duration_sec for s in scenes))
        span = max(1.0, total_end - total_start)
        weights = [max(1, len(s)) for s in sentences]
        total_weight = sum(weights)
        cursor = total_start
        for sent, w in zip(sentences, weights):
            seg_dur = span * (w / total_weight)
            cues.append(
                SubtitleCue(
                    start_sec=round(cursor, 2),
                    end_sec=round(min(total_end, cursor + seg_dur), 2),
                    text=sent,
                )
            )
            cursor += seg_dur
        return cues, "transcript_timed"

    return cues, "none"


def build_subtitles(
    job: MediaJob,
    work_dir: Path,
    scene_windows: list[tuple[float, float]],
    intro_offset_sec: float,
) -> SubtitleBuildResult:
    """Create social-safe-area ASS + SRT subtitle files for the assembled video."""
    preset: OutputPreset = job.output.preset
    scale_ratio = job.output.width / preset.width
    margin_l = max(40, int(round(preset.safe_margin_left_px * scale_ratio)))
    margin_r = max(40, int(round(preset.safe_margin_right_px * scale_ratio)))
    margin_v = max(60, int(round(preset.safe_margin_bottom_px * (job.output.height / preset.height))))
    max_chars = job.subtitle.max_chars_per_line or preset.max_chars_per_line
    safe_zone = {
        "margin_left_px": margin_l,
        "margin_right_px": margin_r,
        "margin_bottom_px": margin_v,
        "margin_top_px": max(40, int(round(preset.safe_margin_top_px * (job.output.height / preset.height)))),
    }

    if not job.subtitle.enabled:
        return SubtitleBuildResult(
            enabled=False,
            ass_path=None,
            srt_path=None,
            cues=[],
            engine_used="disabled",
            safe_zone=safe_zone,
            max_chars_per_line=max_chars,
            play_res_x=job.output.width,
            play_res_y=job.output.height,
        )

    cues: list[SubtitleCue] = []
    engine_used = "none"

    if job.subtitle.path is not None:
        if job.subtitle.path.suffix.lower() == ".srt":
            cues = _parse_srt_file(job.subtitle.path)
            engine_used = "external_srt"
        elif job.subtitle.path.suffix.lower() == ".ass":
            target_ass = work_dir / "subtitles.ass"
            target_ass.write_text(job.subtitle.path.read_text(encoding="utf-8-sig"), encoding="utf-8")
            return SubtitleBuildResult(
                enabled=True,
                ass_path=target_ass,
                srt_path=None,
                cues=[],
                engine_used="external_ass",
                safe_zone=safe_zone,
                max_chars_per_line=max_chars,
                play_res_x=job.output.width,
                play_res_y=job.output.height,
            )
    elif job.subtitle.cues:
        for item in job.subtitle.cues:
            start = float(item.get("start_sec", item.get("start", 0.0)))
            end = float(item.get("end_sec", item.get("end", start + 2.0)))
            txt = str(item.get("text") or "").strip()
            if txt and end > start:
                cues.append(SubtitleCue(start_sec=start, end_sec=end, text=txt))
        engine_used = "explicit_cues"
    else:
        if job.subtitle.auto_generate and job.voiceover.path is not None and job.voiceover.auto_transcribe:
            # Prefer explicit scene captions / transcript when provided; try local Whisper when transcript omitted
            if not job.voiceover.transcript and not any(s.caption for s in job.scenes):
                whisper_res = _try_local_whisper(job.voiceover.path, job.subtitle.language)
                if whisper_res is not None:
                    raw_cues, engine_used = whisper_res
                    cues = [
                        SubtitleCue(
                            start_sec=round(c.start_sec + intro_offset_sec, 2),
                            end_sec=round(c.end_sec + intro_offset_sec, 2),
                            text=c.text,
                        )
                        for c in raw_cues
                    ]
        if not cues:
            cues, engine_used = _build_cues_from_transcript_or_scenes(
                job.scenes,
                job.voiceover.transcript,
                intro_offset_sec,
                scene_windows,
            )

    if not cues:
        return SubtitleBuildResult(
            enabled=False,
            ass_path=None,
            srt_path=None,
            cues=[],
            engine_used=engine_used,
            safe_zone=safe_zone,
            max_chars_per_line=max_chars,
            play_res_x=job.output.width,
            play_res_y=job.output.height,
        )

    tmpl_typo = job.template.get("typography") or {}
    tmpl_colors = job.template.get("colors") or {}
    preferred_font = str(tmpl_typo.get("font_name") or "DejaVu Sans")
    font_name, _ = resolve_font_name_and_file(preferred_font)
    font_size = max(28, int(round(int(tmpl_typo.get("subtitle_font_size", 56)) * scale_ratio)))
    bold = -1 if tmpl_typo.get("subtitle_bold", True) else 0
    outline_w = int(tmpl_typo.get("subtitle_outline_width", 3))
    primary_ass = _hex_to_ass_bgr(str(tmpl_colors.get("subtitle_primary", "#FFFFFF")), "00")
    outline_ass = _hex_to_ass_bgr(str(tmpl_colors.get("subtitle_outline", "#0B0F19")), "00")
    back_ass = str(tmpl_colors.get("subtitle_box", "&H800B0F19"))

    ass_lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {job.output.width}",
        f"PlayResY: {job.output.height}",
        "WrapStyle: 1",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Default,{font_name},{font_size},{primary_ass},&H0000FFFF,{outline_ass},{back_ass},"
        f"{bold},0,0,0,100,100,0,0,3,{outline_w},1,2,{margin_l},{margin_r},{margin_v},1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]

    srt_lines: list[str] = []
    for idx, cue in enumerate(cues, start=1):
        wrapped_ass = _wrap_caption(cue.text, max_chars)
        ass_lines.append(
            f"Dialogue: 0,{_format_ass_time(cue.start_sec)},{_format_ass_time(cue.end_sec)},Default,,0,0,0,,{wrapped_ass}"
        )
        srt_text = wrapped_ass.replace(r"\N", "\n")
        srt_lines.append(f"{idx}\n{_format_srt_time(cue.start_sec)} --> {_format_srt_time(cue.end_sec)}\n{srt_text}\n")

    ass_path = work_dir / "subtitles.ass"
    srt_path = work_dir / "subtitles.srt"
    ass_path.write_text("\n".join(ass_lines) + "\n", encoding="utf-8")
    srt_path.write_text("\n".join(srt_lines), encoding="utf-8")

    return SubtitleBuildResult(
        enabled=True,
        ass_path=ass_path,
        srt_path=srt_path,
        cues=cues,
        engine_used=engine_used,
        safe_zone=safe_zone,
        max_chars_per_line=max_chars,
        play_res_x=job.output.width,
        play_res_y=job.output.height,
    )
