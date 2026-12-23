"""Voice-over synchronization, background music looping, sidechain ducking, and EBU R128 normalization."""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path

from .config import MediaError
from .ffprobe import probe_media
from .schema import MediaJob


@dataclass(frozen=True)
class AudioMixResult:
    audio_path: Path
    has_voiceover: bool
    has_music: bool
    ducked: bool
    duration_sec: float


def build_audio_mix(
    job: MediaJob,
    work_dir: Path,
    video_duration_sec: float,
    intro_offset_sec: float,
    timeout_sec: float = 120.0,
) -> AudioMixResult:
    """Assemble and normalize synchronized stereo 48kHz audio track into audio_mix.wav."""
    out_wav = work_dir / "audio_mix.wav"
    vo_path = job.voiceover.path
    bgm_path = job.background_music.path

    has_vo = vo_path is not None
    has_bgm = bgm_path is not None

    if has_vo and not probe_media(vo_path).has_audio:
        raise MediaError("MEDIA_INVALID_AUDIO", f"File voiceover '{vo_path.name}' tidak memiliki stream audio.")
    if has_bgm and not probe_media(bgm_path).has_audio:
        raise MediaError("MEDIA_INVALID_AUDIO", f"File background_music '{bgm_path.name}' tidak memiliki stream audio.")

    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    filters: list[str] = []

    if has_vo and has_bgm:
        delay_ms = int(round(intro_offset_sec * 1000))
        fade_out_start = max(0.0, video_duration_sec - job.background_music.fade_out_sec)
        cmd.extend(["-i", str(vo_path), "-stream_loop", "-1", "-i", str(bgm_path)])

        vo_chain = (
            "[0:a]aformat=sample_rates=48000:channel_layouts=stereo,"
            "aresample=async=1:first_pts=0"
        )
        if delay_ms > 0:
            vo_chain += f",adelay={delay_ms}|{delay_ms}"
        vo_chain += f",apad=whole_dur={video_duration_sec:.3f},atrim=0:{video_duration_sec:.3f},asplit=2[vo_sc][vo_mix]"
        filters.append(vo_chain)

        bgm_chain = (
            f"[1:a]aformat=sample_rates=48000:channel_layouts=stereo,"
            f"atrim=0:{video_duration_sec:.3f},asetpts=PTS-STARTPTS,"
            f"volume={job.background_music.volume:.3f}"
        )
        if job.background_music.fade_in_sec > 0:
            bgm_chain += f",afade=t=in:st=0:d={job.background_music.fade_in_sec:.2f}"
        if job.background_music.fade_out_sec > 0:
            bgm_chain += f",afade=t=out:st={fade_out_start:.2f}:d={job.background_music.fade_out_sec:.2f}"
        bgm_chain += "[bgm_base]"
        filters.append(bgm_chain)

        if job.background_music.ducking:
            filters.append(
                "[bgm_base][vo_sc]sidechaincompress=threshold=0.025:ratio=6:attack=40:release=350:makeup=1[bgm_ducked]"
            )
            filters.append(
                "[vo_mix][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,"
                "loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
            )
        else:
            filters.append(
                "[vo_mix][bgm_base]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,"
                "loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
            )
        cmd.extend(["-filter_complex", ";".join(filters), "-map", "[aout]"])

    elif has_vo:
        delay_ms = int(round(intro_offset_sec * 1000))
        cmd.extend(["-i", str(vo_path)])
        vo_chain = "[0:a]aformat=sample_rates=48000:channel_layouts=stereo,aresample=async=1:first_pts=0"
        if delay_ms > 0:
            vo_chain += f",adelay={delay_ms}|{delay_ms}"
        vo_chain += (
            f",apad=whole_dur={video_duration_sec:.3f},atrim=0:{video_duration_sec:.3f},"
            "loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
        )
        cmd.extend(["-filter_complex", vo_chain, "-map", "[aout]"])

    elif has_bgm:
        fade_out_start = max(0.0, video_duration_sec - job.background_music.fade_out_sec)
        cmd.extend(["-stream_loop", "-1", "-i", str(bgm_path)])
        bgm_chain = (
            f"[0:a]aformat=sample_rates=48000:channel_layouts=stereo,"
            f"atrim=0:{video_duration_sec:.3f},asetpts=PTS-STARTPTS,"
            f"volume={min(1.0, max(0.15, job.background_music.volume * 2.0)):.3f}"
        )
        if job.background_music.fade_in_sec > 0:
            bgm_chain += f",afade=t=in:st=0:d={job.background_music.fade_in_sec:.2f}"
        if job.background_music.fade_out_sec > 0:
            bgm_chain += f",afade=t=out:st={fade_out_start:.2f}:d={job.background_music.fade_out_sec:.2f}"
        bgm_chain += ",loudnorm=I=-16:TP=-1.5:LRA=11[aout]"
        cmd.extend(["-filter_complex", bgm_chain, "-map", "[aout]"])

    else:
        cmd.extend(["-f", "lavfi", "-i", f"anullsrc=r=48000:cl=stereo:d={video_duration_sec:.3f}"])

    cmd.extend(["-t", f"{video_duration_sec:.3f}", "-c:a", "pcm_s16le", out_wav.name])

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
    if proc.returncode != 0 or not out_wav.is_file():
        raise MediaError(
            "MEDIA_AUDIO_MIX_FAILED",
            "Gagal menyatukan/normalisasi audio",
            detail=proc.stderr[:500],
        )

    return AudioMixResult(
        audio_path=out_wav,
        has_voiceover=has_vo,
        has_music=has_bgm,
        ducked=has_vo and has_bgm and job.background_music.ducking,
        duration_sec=video_duration_sec,
    )
