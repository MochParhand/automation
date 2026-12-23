"""Structured input JSON validation and normalization for automatic video assembly."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .config import OUTPUT_PRESETS, SUPPORTED_DURATIONS, MediaError, OutputPreset
from .templates import load_template

SUPPORTED_MOTIONS = {"zoom_in", "zoom_out", "pan_left", "pan_right", "static"}
SUPPORTED_TRANSITIONS = {"fade", "wipeleft", "wiperight", "slideleft", "slideright", "dissolve", "none"}
SUPPORTED_CROPS = {"center", "top", "bottom", "smart"}


@dataclass
class SceneSpec:
    index: int
    scene_type: str  # "image" | "video"
    path: Path
    duration_sec: float
    trim_start_sec: float
    motion: str
    transition: str
    transition_duration_sec: float
    crop_focus: str
    caption: str | None


@dataclass
class VoiceoverSpec:
    path: Path | None
    sync_mode: str  # "fit_scenes" | "trim_to_video" | "pad_silence"
    transcript: str | None
    auto_transcribe: bool


@dataclass
class SubtitleSpec:
    enabled: bool
    path: Path | None
    auto_generate: bool
    language: str
    cues: list[dict[str, Any]]
    max_chars_per_line: int | None


@dataclass
class MusicSpec:
    path: Path | None
    volume: float
    ducking: bool
    fade_in_sec: float
    fade_out_sec: float


@dataclass
class LogoSpec:
    path: Path
    position: str
    opacity: float
    scale_width_pct: float
    margin_px: int


@dataclass
class IntroOutroSpec:
    enabled: bool
    duration_sec: float
    text: str


@dataclass
class OutputSpec:
    preset: OutputPreset
    width: int
    height: int
    fps: int
    duration_target_sec: int | None
    crf: int
    preset_speed: str
    output_path: Path | None
    conflict_policy: str  # "version" | "fail"


@dataclass
class MediaJob:
    project_id: str
    title: str
    scenes: list[SceneSpec]
    voiceover: VoiceoverSpec
    subtitle: SubtitleSpec
    background_music: MusicSpec
    logo: LogoSpec | None
    intro: IntroOutroSpec
    outro: IntroOutroSpec
    template: dict[str, Any]
    output: OutputSpec
    base_dir: Path = field(default_factory=Path.cwd)


def _resolve_asset_path(raw: str, base_dir: Path, label: str) -> Path:
    p = Path(raw)
    if not p.is_absolute():
        p = base_dir / p
    resolved = p.resolve()
    if not resolved.is_file():
        raise MediaError("MEDIA_INPUT_NOT_FOUND", f"Aset {label} tidak ditemukan: {resolved}")
    return resolved


def parse_media_job(payload: dict[str, Any], base_dir: Path | None = None) -> MediaJob:
    """Validate and normalize a structured Content Factory JSON render request."""
    if not isinstance(payload, dict):
        raise MediaError("MEDIA_INVALID_SCHEMA", "Input harus berupa objek JSON.")

    root_dir = (base_dir or Path.cwd()).resolve()
    project_id = str(payload.get("project_id") or "").strip()
    if not project_id:
        raise MediaError("MEDIA_INVALID_SCHEMA", "Field 'project_id' wajib diisi.")
    title = str(payload.get("title") or "").strip()
    if not title:
        raise MediaError("MEDIA_INVALID_SCHEMA", "Field 'title' wajib diisi.")

    template = load_template(payload.get("template"))

    raw_scenes = payload.get("scenes")
    if not isinstance(raw_scenes, list) or not raw_scenes:
        raise MediaError("MEDIA_INVALID_SCHEMA", "Field 'scenes' minimal berisi 1 scene.")

    default_transition = str(template.get("default_transition", "fade"))
    default_trans_dur = float(template.get("transition_duration_sec", 0.35))
    default_motion = str(template.get("default_motion", "zoom_in"))

    scenes: list[SceneSpec] = []
    for idx, item in enumerate(raw_scenes):
        if not isinstance(item, dict):
            raise MediaError("MEDIA_INVALID_SCHEMA", f"Scene indeks {idx} harus berupa objek JSON.")
        raw_path = str(item.get("path") or item.get("file") or "").strip()
        if not raw_path:
            raise MediaError("MEDIA_INVALID_SCHEMA", f"Scene {idx} wajib mencantumkan 'path'.")
        asset_path = _resolve_asset_path(raw_path, root_dir, f"scene[{idx}]")

        scene_type = str(item.get("type") or "").strip().lower()
        if not scene_type:
            scene_type = "video" if asset_path.suffix.lower() in {".mp4", ".mov", ".webm", ".mkv"} else "image"
        if scene_type not in {"image", "video"}:
            raise MediaError("MEDIA_INVALID_SCHEMA", f"Scene {idx} type harus 'image' atau 'video'.")

        duration_sec = float(item.get("duration_sec", item.get("duration", 5.0)))
        if duration_sec < 1.0 or duration_sec > 90.0:
            raise MediaError("MEDIA_INVALID_SCHEMA", f"Durasi scene {idx} harus antara 1.0 hingga 90.0 detik.")
        trim_start_sec = max(0.0, float(item.get("trim_start_sec", 0.0)))

        motion = str(item.get("motion") or default_motion).strip().lower()
        if motion not in SUPPORTED_MOTIONS:
            raise MediaError("MEDIA_INVALID_SCHEMA", f"Motion tidak dikenal pada scene {idx}: {motion}")

        transition = str(item.get("transition") or default_transition).strip().lower()
        if transition not in SUPPORTED_TRANSITIONS:
            raise MediaError("MEDIA_INVALID_SCHEMA", f"Transisi tidak dikenal pada scene {idx}: {transition}")
        trans_dur = max(0.0, min(1.5, float(item.get("transition_duration_sec", default_trans_dur))))
        if duration_sec <= trans_dur + 0.5:
            trans_dur = min(trans_dur, max(0.0, duration_sec * 0.25))

        crop_focus = str(item.get("crop_focus") or "smart").strip().lower()
        if crop_focus not in SUPPORTED_CROPS:
            raise MediaError("MEDIA_INVALID_SCHEMA", f"crop_focus tidak dikenal pada scene {idx}: {crop_focus}")

        caption_val = item.get("caption")
        caption = str(caption_val).strip() if isinstance(caption_val, str) and caption_val.strip() else None

        scenes.append(
            SceneSpec(
                index=idx,
                scene_type=scene_type,
                path=asset_path,
                duration_sec=duration_sec,
                trim_start_sec=trim_start_sec,
                motion=motion,
                transition=transition,
                transition_duration_sec=trans_dur,
                crop_focus=crop_focus,
                caption=caption,
            )
        )

    # Voice-over
    raw_vo = payload.get("voiceover") or {}
    if not isinstance(raw_vo, dict):
        raise MediaError("MEDIA_INVALID_SCHEMA", "Field 'voiceover' harus berupa objek JSON.")
    vo_path_raw = str(raw_vo.get("path") or "").strip()
    vo_path = _resolve_asset_path(vo_path_raw, root_dir, "voiceover") if vo_path_raw else None
    vo_sync = str(raw_vo.get("sync_mode") or "fit_scenes").strip().lower()
    if vo_sync not in {"fit_scenes", "trim_to_video", "pad_silence"}:
        raise MediaError("MEDIA_INVALID_SCHEMA", f"voiceover.sync_mode tidak dikenal: {vo_sync}")
    vo_transcript = raw_vo.get("transcript")
    voiceover = VoiceoverSpec(
        path=vo_path,
        sync_mode=vo_sync,
        transcript=str(vo_transcript).strip() if isinstance(vo_transcript, str) and vo_transcript.strip() else None,
        auto_transcribe=bool(raw_vo.get("auto_transcribe", True)),
    )

    # Subtitle
    raw_sub = payload.get("subtitle") or {}
    if not isinstance(raw_sub, dict):
        raise MediaError("MEDIA_INVALID_SCHEMA", "Field 'subtitle' harus berupa objek JSON.")
    sub_path_raw = str(raw_sub.get("path") or "").strip()
    sub_path = _resolve_asset_path(sub_path_raw, root_dir, "subtitle") if sub_path_raw else None
    raw_cues = raw_sub.get("cues") or []
    if not isinstance(raw_cues, list):
        raise MediaError("MEDIA_INVALID_SCHEMA", "subtitle.cues harus berupa array.")
    subtitle = SubtitleSpec(
        enabled=bool(raw_sub.get("enabled", True)),
        path=sub_path,
        auto_generate=bool(raw_sub.get("auto_generate", True)),
        language=str(raw_sub.get("language") or "id").strip(),
        cues=raw_cues,
        max_chars_per_line=int(raw_sub["max_chars_per_line"]) if raw_sub.get("max_chars_per_line") else None,
    )

    # Background music
    raw_bgm = payload.get("background_music") or {}
    if not isinstance(raw_bgm, dict):
        raise MediaError("MEDIA_INVALID_SCHEMA", "Field 'background_music' harus berupa objek JSON.")
    bgm_raw = str(raw_bgm.get("path") or "").strip()
    bgm_path = _resolve_asset_path(bgm_raw, root_dir, "background_music") if bgm_raw else None
    tmpl_audio = template.get("audio") or {}
    background_music = MusicSpec(
        path=bgm_path,
        volume=max(0.0, min(1.0, float(raw_bgm.get("volume", tmpl_audio.get("bgm_volume", 0.16))))),
        ducking=bool(raw_bgm.get("ducking", tmpl_audio.get("ducking", True))),
        fade_in_sec=max(0.0, float(raw_bgm.get("fade_in_sec", tmpl_audio.get("fade_in_sec", 0.6)))),
        fade_out_sec=max(0.0, float(raw_bgm.get("fade_out_sec", tmpl_audio.get("fade_out_sec", 0.8)))),
    )

    # Logo / watermark optional
    logo: LogoSpec | None = None
    raw_logo = payload.get("logo")
    if isinstance(raw_logo, dict) and str(raw_logo.get("path") or "").strip():
        logo_path = _resolve_asset_path(str(raw_logo["path"]).strip(), root_dir, "logo")
        pos = str(raw_logo.get("position") or "top_right").strip().lower()
        if pos not in {"top_right", "top_left", "bottom_right", "bottom_left"}:
            raise MediaError("MEDIA_INVALID_SCHEMA", f"Posisi logo tidak dikenal: {pos}")
        logo = LogoSpec(
            path=logo_path,
            position=pos,
            opacity=max(0.1, min(1.0, float(raw_logo.get("opacity", 0.85)))),
            scale_width_pct=max(5.0, min(35.0, float(raw_logo.get("scale_width_pct", 14.0)))),
            margin_px=max(16, int(raw_logo.get("margin_px", 48))),
        )

    # Intro & Outro optional
    raw_intro = payload.get("intro") if isinstance(payload.get("intro"), dict) else {}
    tmpl_intro = template.get("intro") or {}
    intro_enabled = bool(raw_intro.get("enabled", tmpl_intro.get("enabled", False)))
    intro = IntroOutroSpec(
        enabled=intro_enabled,
        duration_sec=max(1.0, min(5.0, float(raw_intro.get("duration_sec", tmpl_intro.get("duration_sec", 2.0))))),
        text=str(raw_intro.get("title") or title).strip(),
    )

    raw_outro = payload.get("outro") if isinstance(payload.get("outro"), dict) else {}
    tmpl_outro = template.get("outro") or {}
    outro_enabled = bool(raw_outro.get("enabled", tmpl_outro.get("enabled", False)))
    outro = IntroOutroSpec(
        enabled=outro_enabled,
        duration_sec=max(1.0, min(5.0, float(raw_outro.get("duration_sec", tmpl_outro.get("duration_sec", 2.0))))),
        text=str(raw_outro.get("cta_text") or tmpl_outro.get("cta_text") or "Ikuti untuk video selanjutnya").strip(),
    )

    # Output format
    raw_out = payload.get("output_format") or {}
    if not isinstance(raw_out, dict):
        raise MediaError("MEDIA_INVALID_SCHEMA", "Field 'output_format' harus berupa objek JSON.")
    preset_name = str(raw_out.get("preset") or "vertical").strip().lower()
    if preset_name not in OUTPUT_PRESETS:
        raise MediaError("MEDIA_INVALID_SCHEMA", f"Preset output tidak dikenal: {preset_name}")
    preset = OUTPUT_PRESETS[preset_name]

    width, height = preset.width, preset.height
    if isinstance(raw_out.get("resolution"), str) and "x" in raw_out["resolution"]:
        try:
            w_s, h_s = raw_out["resolution"].lower().split("x", 1)
            width, height = int(w_s), int(h_s)
        except ValueError as exc:
            raise MediaError("MEDIA_INVALID_SCHEMA", f"Format resolusi tidak valid: {raw_out['resolution']}") from exc
    if width < 360 or height < 360 or width % 2 != 0 or height % 2 != 0:
        raise MediaError("MEDIA_INVALID_SCHEMA", f"Resolusi {width}x{height} harus genap dan >= 360px.")

    fps = int(raw_out.get("fps", preset.fps))
    if fps not in (24, 25, 30, 60):
        raise MediaError("MEDIA_INVALID_SCHEMA", f"FPS harus salah satu dari 24, 25, 30, atau 60 (diterima: {fps}).")

    target_dur_val = raw_out.get("duration_target_sec")
    target_dur: int | None = None
    if target_dur_val is not None:
        target_dur = int(target_dur_val)
        if target_dur not in SUPPORTED_DURATIONS:
            raise MediaError(
                "MEDIA_INVALID_SCHEMA",
                f"duration_target_sec harus salah satu dari {SUPPORTED_DURATIONS} (diterima: {target_dur}).",
            )

    out_path_raw = payload.get("output_path") or raw_out.get("output_path")
    out_path = None
    if isinstance(out_path_raw, str) and out_path_raw.strip():
        candidate = Path(out_path_raw.strip())
        out_path = (candidate if candidate.is_absolute() else (root_dir / candidate)).resolve()

    conflict_policy = str(raw_out.get("conflict_policy") or "version").strip().lower()
    if conflict_policy not in {"version", "fail"}:
        raise MediaError("MEDIA_INVALID_SCHEMA", f"conflict_policy harus 'version' atau 'fail': {conflict_policy}")

    return MediaJob(
        project_id=project_id,
        title=title,
        scenes=scenes,
        voiceover=voiceover,
        subtitle=subtitle,
        background_music=background_music,
        logo=logo,
        intro=intro,
        outro=outro,
        template=template,
        output=OutputSpec(
            preset=preset,
            width=width,
            height=height,
            fps=fps,
            duration_target_sec=target_dur,
            crf=max(16, min(30, int(raw_out.get("crf", 22)))),
            preset_speed=str(raw_out.get("encoder_preset") or "veryfast").strip(),
            output_path=out_path,
            conflict_policy=conflict_policy,
        ),
        base_dir=root_dir,
    )
