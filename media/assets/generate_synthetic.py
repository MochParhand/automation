"""Synthetic copyright-free local test asset generator (FFmpeg + pure Python)."""

from __future__ import annotations

import math
import struct
import subprocess
import wave
import zlib
from pathlib import Path


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    return (
        struct.pack("!I", len(data))
        + tag
        + data
        + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def write_synthetic_logo_png(path: Path, size: int = 160) -> Path:
    """Create a copyright-free RGBA PNG watermark badge using Pillow if available, else pure stdlib."""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        from PIL import Image, ImageDraw  # type: ignore

        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        draw.rounded_rectangle([8, 8, size - 8, size - 8], radius=28, fill=(56, 189, 248, 220))
        draw.ellipse([size // 4, size // 4, (3 * size) // 4, (3 * size) // 4], fill=(15, 23, 42, 240))
        img.save(path, "PNG")
        return path
    except ImportError:
        rows = bytearray()
        cx, cy = size / 2.0, size / 2.0
        r_outer = size * 0.44
        r_inner = size * 0.22
        for y in range(size):
            rows.append(0)
            for x in range(size):
                dist = math.hypot(x - cx, y - cy)
                if dist <= r_inner:
                    rows.extend((15, 23, 42, 240))
                elif dist <= r_outer:
                    rows.extend((56, 189, 248, 225))
                else:
                    rows.extend((0, 0, 0, 0))
        ihdr = struct.pack("!IIBBBBB", size, size, 8, 6, 0, 0, 0)
        idat = zlib.compress(bytes(rows), level=6)
        png = b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")
        path.write_bytes(png)
        return path


def write_synthetic_wav(path: Path, duration_sec: float, freq_hz: float = 220.0, pulsed: bool = True, amplitude: float = 0.25) -> Path:
    """Create clean 48kHz stereo WAV speech-cadence or ambient tone without clipping."""
    path.parent.mkdir(parents=True, exist_ok=True)
    sr = 48000
    total_frames = int(sr * duration_sec)
    chunk = bytearray()
    for i in range(total_frames):
        t = i / sr
        env = 1.0
        if pulsed:
            # Simulates phrase cadence (~1.6s active / ~0.4s pause) to test ducking cleanly
            phase = t % 2.0
            env = 0.9 if phase < 1.6 else 0.05
        sample = int(max(-0.95, min(0.95, math.sin(2 * math.pi * freq_hz * t) * amplitude * env)) * 32767)
        chunk.extend(struct.pack("<hh", sample, sample))

    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(bytes(chunk))
    return path


def generate_synthetic_image(path: Path, width: int = 1280, height: int = 1920, color: str = "#1E3A8A", accent: str = "#38BDF8") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"color=c={color}:s={width}x{height}:d=1",
        "-vf",
        f"drawbox=x=100:y={height//3}:w={width-200}:h=180:color={accent}@0.65:t=fill",
        "-frames:v",
        "1",
        str(path),
    ]
    subprocess.run(cmd, check=True, capture_output=True)
    return path


def generate_synthetic_clip(path: Path, duration_sec: float = 4.0, width: int = 1920, height: int = 1080, fps: int = 30) -> Path:
    """Create a synthetic landscape MP4 clip to test smart crop, trimming, and video/image merging."""
    path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"testsrc2=s={width}x{height}:r={fps}:d={duration_sec:.2f}",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "24",
        "-pix_fmt",
        "yuv420p",
        str(path),
    ]
    subprocess.run(cmd, check=True, capture_output=True)
    return path


def create_synthetic_bundle(target_dir: Path) -> dict[str, Path]:
    """Generate a complete copyright-free synthetic media bundle inside target_dir."""
    target_dir.mkdir(parents=True, exist_ok=True)
    return {
        "img_1": generate_synthetic_image(target_dir / "scene1.jpg", 1080, 1920, "#0F172A", "#38BDF8"),
        "img_2": generate_synthetic_image(target_dir / "scene2.jpg", 1600, 1200, "#1E293B", "#F59E0B"),
        "img_3": generate_synthetic_image(target_dir / "scene3.jpg", 1080, 1920, "#064E3B", "#10B981"),
        "clip_landscape": generate_synthetic_clip(target_dir / "clip_landscape.mp4", 6.0, 1280, 720, 30),
        "voiceover": write_synthetic_wav(target_dir / "voiceover.wav", 12.0, freq_hz=260.0, pulsed=True, amplitude=0.35),
        "voiceover_long": write_synthetic_wav(target_dir / "voiceover_long.wav", 45.0, freq_hz=240.0, pulsed=True, amplitude=0.32),
        "bgm": write_synthetic_wav(target_dir / "bgm.wav", 8.0, freq_hz=140.0, pulsed=False, amplitude=0.22),
        "logo": write_synthetic_logo_png(target_dir / "logo.png", 160),
    }
