"""FFmpeg multi-scene video composer: smart crop, zoom/pan, xfade, intro/outro, logo, subtitles & H.264 CPU encoding."""

from __future__ import annotations

import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .audio import build_audio_mix
from .config import MediaError, resolve_font_name_and_file
from .ffprobe import probe_media
from .schema import LogoSpec, MediaJob, SceneSpec
from .subtitle import SubtitleBuildResult, build_subtitles


@dataclass(frozen=True)
class TimelineClip:
    clip_path: Path
    duration_sec: float
    transition: str
    transition_duration_sec: float
    is_scene: bool
    scene_index: int | None


@dataclass(frozen=True)
class ComposeResult:
    staged_video_path: Path
    expected_duration_sec: float
    subtitle: SubtitleBuildResult
    has_voiceover: bool
    has_music: bool
    ducked: bool
    render_time_sec: float
    ffmpeg_cpu_sec: float
    ffmpeg_peak_memory_mb: float


def _escape_drawtext(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace(":", "\\:")
        .replace("'", "\u2019")
        .replace("%", "\\%")
    )


def _crop_y_expr(crop_focus: str) -> str:
    if crop_focus == "top":
        return "0"
    if crop_focus == "bottom":
        return "ih-oh"
    if crop_focus == "smart":
        # Bias slightly upward (~38%) to protect faces/heads when cropping to vertical 9:16
        return "(ih-oh)*0.38"
    return "(ih-oh)/2"


def _zoompan_filter(motion: str, width: int, height: int, fps: int, frames: int) -> str:
    # Slightly supersample before zoompan to prevent integer rounding jitter
    work_w = int(round(width * 1.15 / 2) * 2)
    work_h = int(round(height * 1.15 / 2) * 2)
    max_z = 1.16
    step = (max_z - 1.0) / max(1, frames)

    if motion == "static":
        return f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},setsar=1"

    if motion == "zoom_out":
        zp = (
            f"zoompan=z='max({max_z:.3f}-on*{step:.6f},1.0)':"
            f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
            f"d={frames}:s={width}x{height}:fps={fps}"
        )
    elif motion == "pan_left":
        zp = (
            f"zoompan=z='1.12':"
            f"x='(iw-iw/zoom)*max(0,1-on/{max(1, frames - 1)})':y='ih/2-(ih/zoom/2)':"
            f"d={frames}:s={width}x{height}:fps={fps}"
        )
    elif motion == "pan_right":
        zp = (
            f"zoompan=z='1.12':"
            f"x='(iw-iw/zoom)*min(1,on/{max(1, frames - 1)})':y='ih/2-(ih/zoom/2)':"
            f"d={frames}:s={width}x{height}:fps={fps}"
        )
    else:  # zoom_in
        zp = (
            f"zoompan=z='min(1.0+on*{step:.6f},{max_z:.3f})':"
            f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
            f"d={frames}:s={width}x{height}:fps={fps}"
        )

    return (
        f"scale={work_w}:{work_h}:force_original_aspect_ratio=increase:out_range=tv,"
        f"crop={work_w}:{work_h}:(iw-{work_w})/2:(ih-{work_h})*0.38,"
        f"setsar=1,{zp},format=yuv420p,setsar=1"
    )


def _render_card_clip(
    output_path: Path,
    work_dir: Path,
    duration_sec: float,
    width: int,
    height: int,
    fps: int,
    bg_hex: str,
    accent_hex: str,
    text_color: str,
    text: str,
    font_size: int,
    font_name: str,
    timeout_sec: float,
) -> None:
    card_txt = work_dir / f"{output_path.stem}.txt"
    import textwrap

    max_c = 22 if width <= height else 38
    wrapped = "\n".join(textwrap.wrap(" ".join(text.split()), width=max_c) or [text])
    card_txt.write_text(wrapped, encoding="utf-8")

    _, font_path = resolve_font_name_and_file(font_name)
    font_arg = ""
    if font_path is not None:
        # Copy font locally into work_dir so relative path works cross-platform without colons
        local_font = work_dir / f"card_font{font_path.suffix}"
        if not local_font.exists():
            local_font.write_bytes(font_path.read_bytes())
        font_arg = f"fontfile={local_font.name}:"

    bar_h = max(8, int(round(height * 0.008)))
    bar_w = int(round(width * 0.35))
    bar_x = (width - bar_w) // 2
    bar_y = int(round(height * 0.42))
    text_y = bar_y + bar_h + 28

    vf = (
        f"drawbox=x={bar_x}:y={bar_y}:w={bar_w}:h={bar_h}:color={accent_hex}:t=fill,"
        f"drawtext={font_arg}textfile={card_txt.name}:fontcolor={text_color}:fontsize={font_size}:"
        f"line_spacing=14:x=(w-text_w)/2:y={text_y}"
    )

    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"color=c={bg_hex}:s={width}x{height}:r={fps}:d={duration_sec:.3f}",
        "-vf",
        f"{vf},format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        output_path.name,
    ]
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(work_dir),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_sec,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaError("MEDIA_RENDER_TIMEOUT", f"Timeout memproses scene {scene.index} setelah {timeout_sec:.0f}s.") from exc
    if proc.returncode != 0 or not output_path.is_file():
        raise MediaError("MEDIA_CARD_RENDER_FAILED", f"Gagal merender kartu {output_path.name}", detail=proc.stderr[:400])


def _normalize_scene(
    scene: SceneSpec,
    output_path: Path,
    work_dir: Path,
    width: int,
    height: int,
    fps: int,
    duration_sec: float,
    timeout_sec: float,
) -> None:
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    if scene.scene_type == "image":
        frames = max(1, int(round(duration_sec * fps)))
        vf = _zoompan_filter(scene.motion, width, height, fps, frames)
        if scene.motion == "static":
            cmd.extend(["-loop", "1", "-t", f"{duration_sec:.3f}", "-i", str(scene.path)])
        else:
            # zoompan generates `frames` outputs per input frame; feed a single frame (no -loop 1)
            cmd.extend(["-i", str(scene.path), "-t", f"{duration_sec:.3f}"])
    else:
        src_probe = probe_media(scene.path)
        if not src_probe.has_video:
            raise MediaError("MEDIA_INVALID_VIDEO", f"Scene {scene.index} tidak memiliki stream video.")
        avail = max(0.0, src_probe.duration_sec - scene.trim_start_sec)
        if avail + 0.05 < duration_sec:
            cmd.extend(["-stream_loop", "-1"])
        if scene.trim_start_sec > 0 and avail >= duration_sec:
            cmd.extend(["-ss", f"{scene.trim_start_sec:.3f}"])
        cmd.extend(["-i", str(scene.path), "-t", f"{duration_sec:.3f}", "-an"])
        y_expr = _crop_y_expr(scene.crop_focus)
        vf = (
            f"scale={width}:{height}:force_original_aspect_ratio=increase:out_range=tv,"
            f"crop={width}:{height}:(iw-{width})/2:{y_expr},"
            f"fps={fps},format=yuv420p,setsar=1"
        )

    cmd.extend(
        [
            "-vf",
            f"{vf},format=yuv420p",
            "-r",
            str(fps),
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-color_range",
            "tv",
            output_path.name,
        ]
    )
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(work_dir),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_sec,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaError("MEDIA_RENDER_TIMEOUT", f"Timeout memproses scene {scene.index} setelah {timeout_sec:.0f}s.") from exc
    if proc.returncode != 0 or not output_path.is_file():
        raise MediaError(
            "MEDIA_SCENE_RENDER_FAILED",
            f"Gagal memproses scene {scene.index} ({scene.path.name})",
            detail=proc.stderr[:400],
        )


def _compute_adjusted_scene_durations(job: MediaJob) -> list[float]:
    """Scale scene durations proportionally if output_format.duration_target_sec is requested,
    or fit voiceover when voiceover.sync_mode == 'fit_scenes'."""
    raw_durs = [s.duration_sec for s in job.scenes]
    trans_overlap = sum(
        s.transition_duration_sec for s in job.scenes[1:] if s.transition != "none" and s.transition_duration_sec > 0
    )
    extra_cards = (job.intro.duration_sec if job.intro.enabled else 0.0) + (job.outro.duration_sec if job.outro.enabled else 0.0)
    card_overlaps = (0.35 if job.intro.enabled else 0.0) + (0.35 if job.outro.enabled else 0.0)

    target_total: float | None = float(job.output.duration_target_sec) if job.output.duration_target_sec else None
    if target_total is None and job.voiceover.path is not None and job.voiceover.sync_mode == "fit_scenes":
        vo_dur = probe_media(job.voiceover.path).duration_sec
        current_total = sum(raw_durs) - trans_overlap + extra_cards - card_overlaps
        if vo_dur > current_total:
            target_total = vo_dur + 0.5

    if target_total is None:
        return raw_durs

    desired_scenes_sum = max(
        float(len(raw_durs)) * 1.2,
        target_total + trans_overlap + card_overlaps - extra_cards,
    )
    current_sum = max(0.1, sum(raw_durs))
    factor = desired_scenes_sum / current_sum
    adjusted = [max(1.2, round(d * factor, 2)) for d in raw_durs]
    # Fine-tune last scene so total hits target_total closely
    actual_total = sum(adjusted) - trans_overlap + extra_cards - card_overlaps
    delta = round(target_total - actual_total, 2)
    adjusted[-1] = max(1.2, round(adjusted[-1] + delta, 2))
    return adjusted


def _logo_overlay_expr(logo: LogoSpec, video_width: int) -> tuple[str, str]:
    logo_w = max(48, int(round(video_width * (logo.scale_width_pct / 100.0) / 2) * 2))
    m = logo.margin_px
    pos_map = {
        "top_right": f"W-w-{m}:{m}",
        "top_left": f"{m}:{m}",
        "bottom_right": f"W-w-{m}:H-h-{m}",
        "bottom_left": f"{m}:H-h-{m}",
    }
    return str(logo_w), pos_map[logo.position]


def _sample_win32_process(handle_val: int) -> tuple[float, float]:
    """Read (cpu_sec, peak_rss_mb) for an active/terminated Win32 process handle before CloseHandle."""
    import ctypes
    from ctypes import wintypes

    class _PMC(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
        ]

    cpu_sec = 0.0
    peak_mb = 0.0
    try:
        kernel32 = ctypes.windll.kernel32
        c_t = wintypes.FILETIME()
        e_t = wintypes.FILETIME()
        k_t = wintypes.FILETIME()
        u_t = wintypes.FILETIME()
        if kernel32.GetProcessTimes(wintypes.HANDLE(handle_val), ctypes.byref(c_t), ctypes.byref(e_t), ctypes.byref(k_t), ctypes.byref(u_t)):
            k_val = (k_t.dwHighDateTime << 32) | k_t.dwLowDateTime
            u_val = (u_t.dwHighDateTime << 32) | u_t.dwLowDateTime
            cpu_sec = (k_val + u_val) / 10_000_000.0

        pmc = _PMC()
        pmc.cb = ctypes.sizeof(pmc)
        kernel32.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PMC), wintypes.DWORD]
        kernel32.K32GetProcessMemoryInfo.restype = wintypes.BOOL
        if kernel32.K32GetProcessMemoryInfo(wintypes.HANDLE(handle_val), ctypes.byref(pmc), pmc.cb):
            peak_mb = pmc.PeakWorkingSetSize / (1024.0 * 1024.0)
    except Exception:
        pass
    return cpu_sec, peak_mb


def _run_ffmpeg_with_progress(
    cmd: list[str],
    cwd: Path,
    total_duration_sec: float,
    timeout_sec: float,
    on_progress: Callable[[int, str], None] | None,
) -> tuple[float, float]:
    import os

    full_cmd = list(cmd)
    out_arg = full_cmd.pop()
    full_cmd.extend(["-progress", "pipe:1", "-nostats", out_arg])

    proc = subprocess.Popen(
        full_cmd,
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    start_t = time.monotonic()
    last_pct = -1
    child_cpu = 0.0
    child_peak_mb = 0.0
    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            if time.monotonic() - start_t > timeout_sec:
                proc.kill()
                raise MediaError("MEDIA_RENDER_TIMEOUT", f"Rendering melebihi batas timeout {timeout_sec:.0f}s.")
            if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                raw_val = line.split("=", 1)[1].strip()
                try:
                    us = int(raw_val)
                    sec = us / 1_000_000.0
                    pct = min(98, max(35, int(35 + (sec / max(0.5, total_duration_sec)) * 60)))
                    if on_progress and pct >= last_pct + 5:
                        last_pct = pct
                        on_progress(pct, "encoding")
                except ValueError:
                    pass
        ret = proc.wait(timeout=max(5.0, timeout_sec - (time.monotonic() - start_t)))
        if os.name == "nt" and hasattr(proc, "_handle") and proc._handle is not None:
            child_cpu, child_peak_mb = _sample_win32_process(int(proc._handle))
        stderr_out = proc.stderr.read() if proc.stderr else ""
        if ret != 0:
            raise MediaError("MEDIA_FFMPEG_FAILED", "FFmpeg gagal melakukan rendering final.", detail=stderr_out[:600])
        return child_cpu, child_peak_mb
    except subprocess.TimeoutExpired as exc:
        proc.kill()
        raise MediaError("MEDIA_RENDER_TIMEOUT", f"Rendering timeout setelah {timeout_sec:.0f}s.") from exc
    finally:
        if proc.stdout:
            proc.stdout.close()
        if proc.stderr:
            proc.stderr.close()
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5.0)


def compose_video(
    job: MediaJob,
    work_dir: Path,
    timeout_sec: float = 240.0,
    on_progress: Callable[[int, str], None] | None = None,
) -> ComposeResult:
    """Execute full multi-scene assembly, audio ducking, subtitles, and H.264 staging encode."""
    t0 = time.monotonic()
    w, h, fps = job.output.width, job.output.height, job.output.fps

    if on_progress:
        on_progress(5, "normalizing_scenes")

    tmpl_colors = job.template.get("colors") or {}
    tmpl_typo = job.template.get("typography") or {}
    bg_hex = str(tmpl_colors.get("backdrop", "#0F172A"))
    accent_hex = str(tmpl_colors.get("accent", "#38BDF8"))
    title_hex = str(tmpl_colors.get("title_text", "#FFFFFF"))
    font_name = str(tmpl_typo.get("font_name", "DejaVu Sans"))
    title_size = max(36, int(round(int(tmpl_typo.get("title_font_size", 68)) * (w / job.output.preset.width))))

    clips: list[TimelineClip] = []
    if job.intro.enabled:
        intro_path = work_dir / "clip_intro.mp4"
        _render_card_clip(
            intro_path,
            work_dir,
            job.intro.duration_sec,
            w,
            h,
            fps,
            bg_hex,
            accent_hex,
            title_hex,
            job.intro.text,
            title_size,
            font_name,
            timeout_sec=min(60.0, timeout_sec),
        )
        clips.append(TimelineClip(intro_path, job.intro.duration_sec, "fade", 0.35, False, None))

    scene_durs = _compute_adjusted_scene_durations(job)
    for scene, dur in zip(job.scenes, scene_durs):
        clip_path = work_dir / f"clip_scene_{scene.index}.mp4"
        _normalize_scene(scene, clip_path, work_dir, w, h, fps, dur, timeout_sec=min(90.0, timeout_sec))
        trans = scene.transition
        tdur = scene.transition_duration_sec if trans != "none" else 0.0
        clips.append(TimelineClip(clip_path, dur, trans, tdur, True, scene.index))

    if job.outro.enabled:
        outro_path = work_dir / "clip_outro.mp4"
        _render_card_clip(
            outro_path,
            work_dir,
            job.outro.duration_sec,
            w,
            h,
            fps,
            bg_hex,
            accent_hex,
            title_hex,
            job.outro.text,
            max(32, int(round(title_size * 0.85))),
            font_name,
            timeout_sec=min(60.0, timeout_sec),
        )
        clips.append(TimelineClip(outro_path, job.outro.duration_sec, "fade", 0.35, False, None))

    # Build timeline windows accurately accounting for xfade offsets
    clip_windows: list[tuple[float, float]] = []
    cursor = 0.0
    for idx, clip in enumerate(clips):
        if idx > 0 and clip.transition != "none" and clip.transition_duration_sec > 0:
            offset = max(0.2, cursor - clip.transition_duration_sec)
            start = offset
        else:
            start = cursor
        end = start + clip.duration_sec
        clip_windows.append((start, end))
        cursor = end

    total_duration = clip_windows[-1][1]
    scene_windows = [win for clip, win in zip(clips, clip_windows) if clip.is_scene]
    intro_offset = clips[0].duration_sec - (clips[1].transition_duration_sec if len(clips) > 1 else 0.0) if job.intro.enabled else 0.0

    if on_progress:
        on_progress(25, "audio_and_subtitles")

    audio_mix = build_audio_mix(job, work_dir, total_duration, max(0.0, intro_offset), timeout_sec=min(90.0, timeout_sec))
    sub_res = build_subtitles(job, work_dir, scene_windows, max(0.0, intro_offset))

    if on_progress:
        on_progress(35, "encoding")

    # Assemble final filter_complex: video transitions -> optional logo overlay -> optional ASS subtitle burn
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    for clip in clips:
        cmd.extend(["-i", clip.clip_path.name])
    audio_idx = len(clips)
    cmd.extend(["-i", audio_mix.audio_path.name])

    logo_idx: int | None = None
    if job.logo is not None:
        logo_local = work_dir / f"logo_overlay{job.logo.path.suffix}"
        logo_local.write_bytes(job.logo.path.read_bytes())
        logo_idx = audio_idx + 1
        cmd.extend(["-i", logo_local.name])

    filters: list[str] = []
    if len(clips) == 1:
        filters.append("[0:v]setpts=PTS-STARTPTS[v_joined]")
        last_v = "v_joined"
    else:
        for i in range(len(clips)):
            filters.append(f"[{i}:v]fps={fps},format=yuv420p,setpts=PTS-STARTPTS[v{i}]")
        cur_label = "v0"
        cur_len = clips[0].duration_sec
        for i in range(1, len(clips)):
            clip = clips[i]
            out_label = f"vx{i}"
            if clip.transition != "none" and clip.transition_duration_sec > 0:
                td = min(clip.transition_duration_sec, max(0.1, cur_len - 0.3))
                offset = max(0.1, cur_len - td)
                filters.append(
                    f"[{cur_label}][v{i}]xfade=transition={clip.transition}:duration={td:.3f}:offset={offset:.3f}[{out_label}]"
                )
                cur_len = offset + clip.duration_sec
            else:
                filters.append(f"[{cur_label}][v{i}]concat=n=2:v=1:a=0[{out_label}]")
                cur_len += clip.duration_sec
            cur_label = out_label
        last_v = cur_label
        total_duration = cur_len

    if logo_idx is not None and job.logo is not None:
        logo_w, xy_expr = _logo_overlay_expr(job.logo, w)
        filters.append(
            f"[{logo_idx}:v]scale={logo_w}:-1,format=rgba,colorchannelmixer=aa={job.logo.opacity:.2f}[lg];"
            f"[{last_v}][lg]overlay={xy_expr}:format=auto[v_logo]"
        )
        last_v = "v_logo"

    if sub_res.enabled and sub_res.ass_path is not None:
        filters.append(f"[{last_v}]ass={sub_res.ass_path.name}[v_sub]")
        last_v = "v_sub"

    filters.append(f"[{last_v}]scale=in_range=full:out_range=tv,format=yuv420p[vout]")

    staged_out = work_dir / "staged_output.mp4"
    cmd.extend(
        [
            "-filter_complex",
            ";".join(filters),
            "-map",
            "[vout]",
            "-map",
            f"{audio_idx}:a",
            "-t",
            f"{total_duration:.3f}",
            "-r",
            str(fps),
            "-c:v",
            "libx264",
            "-preset",
            job.output.preset_speed,
            "-crf",
            str(job.output.crf),
            "-profile:v",
            "high",
            "-level",
            "4.1",
            "-pix_fmt",
            "yuv420p",
            "-color_range",
            "tv",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            staged_out.name,
        ]
    )

    ffmpeg_cpu_sec, ffmpeg_peak_mb = _run_ffmpeg_with_progress(cmd, work_dir, total_duration, timeout_sec, on_progress)
    if not staged_out.is_file():
        raise MediaError("MEDIA_OUTPUT_MISSING", "File output video tidak terbentuk setelah encoding.")

    if on_progress:
        on_progress(99, "encoded")

    return ComposeResult(
        staged_video_path=staged_out,
        expected_duration_sec=total_duration,
        subtitle=sub_res,
        has_voiceover=audio_mix.has_voiceover,
        has_music=audio_mix.has_music,
        ducked=audio_mix.ducked,
        render_time_sec=round(time.monotonic() - t0, 3),
        ffmpeg_cpu_sec=round(ffmpeg_cpu_sec, 3),
        ffmpeg_peak_memory_mb=round(ffmpeg_peak_mb, 2),
    )
