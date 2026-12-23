"""Automated post-render Quality Control verification and JSON Quality Report generation."""

from __future__ import annotations

import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .ffprobe import MediaProbe, probe_media
from .schema import MediaJob
from .subtitle import SubtitleBuildResult


@dataclass(frozen=True)
class QcReport:
    passed: bool
    status: str  # "PASS" | "FAIL"
    publish_allowed: bool
    metrics: dict[str, Any]
    checks: dict[str, dict[str, Any]]
    warnings: list[str]
    blocking_reasons: list[str]

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "status": self.status,
            "publish_allowed": self.publish_allowed,
            "metrics": self.metrics,
            "checks": self.checks,
            "warnings": self.warnings,
            "blocking_reasons": self.blocking_reasons,
        }


def _check_decodable(video_path: Path, timeout: float = 60.0) -> tuple[bool, str]:
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(video_path), "-f", "null", "-"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )
    ok = proc.returncode == 0 and not proc.stderr.strip()
    return ok, proc.stderr.strip()[:400]


def _detect_black_frames(video_path: Path, total_duration: float, timeout: float = 60.0) -> tuple[float, float]:
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            str(video_path),
            "-vf",
            "blackdetect=d=0.6:pix_th=0.04",
            "-an",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )
    black_total = 0.0
    for match in re.finditer(r"black_duration:([0-9.]+)", proc.stderr):
        try:
            black_total += float(match.group(1))
        except ValueError:
            pass
    ratio = (black_total / total_duration) if total_duration > 0 else 1.0
    return round(black_total, 3), round(ratio, 4)


def _detect_audio_volume(video_path: Path, timeout: float = 45.0) -> tuple[float | None, float | None]:
    proc = subprocess.run(
        ["ffmpeg", "-hide_banner", "-i", str(video_path), "-vn", "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )
    mean_db = None
    max_db = None
    m_mean = re.search(r"mean_volume:\s*([-0-9.]+)\s*dB", proc.stderr)
    m_max = re.search(r"max_volume:\s*([-0-9.]+)\s*dB", proc.stderr)
    if m_mean:
        mean_db = float(m_mean.group(1))
    if m_max:
        max_db = float(m_max.group(1))
    return mean_db, max_db


def _verify_subtitle_safety(job: MediaJob, sub: SubtitleBuildResult) -> tuple[bool, dict[str, Any]]:
    if not sub.enabled or sub.ass_path is None:
        return True, {"enabled": False}

    content = sub.ass_path.read_text(encoding="utf-8", errors="replace")
    rx_match = re.search(r"^PlayResX:\s*(\d+)", content, flags=re.MULTILINE)
    ry_match = re.search(r"^PlayResY:\s*(\d+)", content, flags=re.MULTILINE)
    px = int(rx_match.group(1)) if rx_match else sub.play_res_x
    py = int(ry_match.group(1)) if ry_match else sub.play_res_y

    style_match = re.search(r"^Style:\s*[^,\r\n]+,([^,\r\n]+),(\d+),.*?,(\d+),(\d+),(\d+),\d+$", content, flags=re.MULTILINE)
    margin_l = int(style_match.group(3)) if style_match else sub.safe_zone["margin_left_px"]
    margin_r = int(style_match.group(4)) if style_match else sub.safe_zone["margin_right_px"]
    margin_v = int(style_match.group(5)) if style_match else sub.safe_zone["margin_bottom_px"]
    font_size = int(style_match.group(2)) if style_match else 48

    # Estimate max line pixel width safely within canvas bounds
    usable_width = px - margin_l - margin_r
    longest_line = 0
    for d_line in re.findall(r"^Dialogue:[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,\d+,\d+,\d+,[^,]*,(.*)$", content, flags=re.MULTILINE):
        for seg in d_line.split(r"\N"):
            longest_line = max(longest_line, len(seg))

    est_text_px = longest_line * (font_size * 0.56)
    fits_screen = px == job.output.width and py == job.output.height and margin_l >= 20 and margin_r >= 20 and usable_width > 200 and est_text_px <= usable_width * 1.05

    req_l = job.output.preset.safe_margin_left_px * (job.output.width / job.output.preset.width) * 0.9
    req_r = job.output.preset.safe_margin_right_px * (job.output.width / job.output.preset.width) * 0.9
    req_b = job.output.preset.safe_margin_bottom_px * (job.output.height / job.output.preset.height) * 0.9
    in_social_safe_area = margin_l >= req_l and margin_r >= req_r and margin_v >= req_b

    details = {
        "enabled": True,
        "play_res": f"{px}x{py}",
        "margins": {"left": margin_l, "right": margin_r, "bottom": margin_v},
        "longest_line_chars": longest_line,
        "estimated_width_px": round(est_text_px, 1),
        "usable_width_px": usable_width,
        "fits_screen": fits_screen,
        "in_social_safe_area": in_social_safe_area,
    }
    return fits_screen and in_social_safe_area, details


def run_quality_control(
    video_path: Path,
    job: MediaJob,
    expected_duration_sec: float,
    subtitle: SubtitleBuildResult,
    has_audio_content: bool = True,
    max_file_size_bytes: int = 100 * 1024 * 1024,
) -> QcReport:
    """Inspect rendered MP4 with FFprobe & FFmpeg filters and enforce publication gate."""
    checks: dict[str, dict[str, Any]] = {}
    warnings: list[str] = []
    blocking: list[str] = []

    probe: MediaProbe = probe_media(video_path)

    # 1. File decodable
    decodable, decode_err = _check_decodable(video_path)
    checks["decodable"] = {"passed": decodable, "detail": decode_err or "ok"}
    if not decodable:
        blocking.append(f"Video gagal didekode: {decode_err}")

    # 2. Resolution, codec & pixel format
    res_ok = (
        probe.has_video
        and probe.width == job.output.width
        and probe.height == job.output.height
        and probe.video_codec == "h264"
        and probe.pixel_format == "yuv420p"
    )
    checks["resolution_and_format"] = {
        "passed": res_ok,
        "expected": f"{job.output.width}x{job.output.height} h264 yuv420p",
        "actual": f"{probe.width}x{probe.height} {probe.video_codec} {probe.pixel_format}",
    }
    if not res_ok:
        blocking.append(
            f"Format video tidak sesuai ({probe.width}x{probe.height} {probe.video_codec} {probe.pixel_format})"
        )

    # 3. Duration
    dur_diff = abs(probe.duration_sec - expected_duration_sec)
    dur_ok = probe.duration_sec >= 1.0 and dur_diff <= 0.75
    checks["duration"] = {
        "passed": dur_ok,
        "expected_sec": round(expected_duration_sec, 3),
        "actual_sec": round(probe.duration_sec, 3),
        "diff_sec": round(dur_diff, 3),
    }
    if not dur_ok:
        blocking.append(
            f"Durasi menyimpang ({probe.duration_sec:.2f}s vs target {expected_duration_sec:.2f}s)"
        )

    # 4. Frame rate
    fps_ok = probe.fps is not None and abs(probe.fps - float(job.output.fps)) <= 0.5
    checks["frame_rate"] = {
        "passed": fps_ok,
        "expected_fps": job.output.fps,
        "actual_fps": round(probe.fps, 2) if probe.fps else None,
    }
    if not fps_ok:
        blocking.append(f"Frame rate tidak sesuai ({probe.fps} vs {job.output.fps})")

    # 5. Audio presence
    audio_ok = probe.has_audio and probe.audio_codec == "aac"
    checks["audio_available"] = {
        "passed": audio_ok,
        "audio_codec": probe.audio_codec,
        "sample_rate": probe.sample_rate,
    }
    if not audio_ok:
        blocking.append("Stream audio AAC tidak tersedia")

    # 6. Audio/Video sync
    sync_diff = (
        abs((probe.video_duration_sec or probe.duration_sec) - (probe.audio_duration_sec or probe.duration_sec))
        if probe.has_audio
        else 999.0
    )
    sync_ok = probe.has_audio and sync_diff <= 0.45
    checks["audio_sync"] = {
        "passed": sync_ok,
        "video_duration_sec": probe.video_duration_sec,
        "audio_duration_sec": probe.audio_duration_sec,
        "drift_sec": round(sync_diff, 3),
    }
    if not sync_ok:
        blocking.append(f"Sinkronisasi audio-video menyimpang ({sync_diff:.3f}s)")

    # 7. Excessive black frames
    black_sec, black_ratio = _detect_black_frames(video_path, probe.duration_sec)
    black_ok = black_ratio <= 0.15
    checks["black_frames"] = {
        "passed": black_ok,
        "black_duration_sec": black_sec,
        "black_ratio": black_ratio,
        "max_allowed_ratio": 0.15,
    }
    if not black_ok:
        blocking.append(f"Frame hitam berlebihan ({black_ratio * 100:.1f}% > 15%)")

    # 8. Audio clipping
    mean_db, max_db = _detect_audio_volume(video_path) if probe.has_audio else (None, None)
    clip_ok = True
    if probe.has_audio and has_audio_content and max_db is not None and max_db >= -0.05:
        clip_ok = False
        blocking.append(f"Audio clipping terdeteksi (max_volume={max_db:.2f} dB >= -0.05 dB)")
    checks["audio_clipping"] = {
        "passed": clip_ok,
        "mean_volume_db": mean_db,
        "max_volume_db": max_db,
    }

    # 9. Subtitle off-screen & social media safe area
    sub_ok, sub_detail = _verify_subtitle_safety(job, subtitle)
    checks["subtitle_safe_area"] = {"passed": sub_ok, **sub_detail}
    if not sub_ok:
        blocking.append("Subtitle berpotensi keluar layar atau melanggar zona aman media sosial")

    # 10. File size
    size_ok = 10_000 <= probe.size_bytes <= max_file_size_bytes
    checks["file_size"] = {
        "passed": size_ok,
        "size_bytes": probe.size_bytes,
        "max_bytes": max_file_size_bytes,
    }
    if not size_ok:
        blocking.append(f"Ukuran file di luar batas aman ({probe.size_bytes} bytes)")

    passed = len(blocking) == 0
    return QcReport(
        passed=passed,
        status="PASS" if passed else "FAIL",
        publish_allowed=passed,
        metrics={
            "width": probe.width,
            "height": probe.height,
            "fps": round(probe.fps, 2) if probe.fps else None,
            "duration_sec": round(probe.duration_sec, 3),
            "size_bytes": probe.size_bytes,
            "bit_rate": probe.bit_rate,
            "video_codec": probe.video_codec,
            "audio_codec": probe.audio_codec,
            "pixel_format": probe.pixel_format,
            "black_ratio": black_ratio,
            "max_volume_db": max_db,
        },
        checks=checks,
        warnings=warnings,
        blocking_reasons=blocking,
    )
