"""Local benchmark script across 15s, 30s, and 60s 1080x1920 renders (synthetic assets only)."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any

from media.assets.generate_synthetic import create_synthetic_bundle
from media.engine.ffprobe import probe_media
from media.engine.queue import execute_media_job


def run_benchmarks() -> dict[str, Any]:
    results: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="cf_media_bench_") as tmp:
        root = Path(tmp)
        assets = create_synthetic_bundle(root / "assets")
        out_dir = root / "renders"

        scenarios = [
            {
                "label": "15s_vertical_multi_scene_vo_sub",
                "payload": {
                    "project_id": "bench-15s",
                    "title": "Benchmark 15 Detik Multi-Scene",
                    "template": "educational",
                    "scenes": [
                        {
                            "type": "video",
                            "path": str(assets["clip_landscape"]),
                            "duration_sec": 4.0,
                            "crop_focus": "smart",
                            "caption": "Scene satu menggunakan klip video landscape di-crop 9:16.",
                        },
                        {
                            "type": "image",
                            "path": str(assets["img_1"]),
                            "duration_sec": 4.0,
                            "motion": "zoom_in",
                            "caption": "Scene dua memakai gambar dengan gerakan zoom in.",
                        },
                        {
                            "type": "image",
                            "path": str(assets["img_2"]),
                            "duration_sec": 4.0,
                            "motion": "pan_right",
                            "caption": "Scene tiga menampilkan subtitle otomatis aman.",
                        },
                    ],
                    "voiceover": {"path": str(assets["voiceover"]), "sync_mode": "trim_to_video"},
                    "subtitle": {"enabled": True, "language": "id"},
                    "output_format": {"preset": "vertical", "fps": 30, "duration_target_sec": 15, "encoder_preset": "veryfast"},
                },
            },
            {
                "label": "30s_vertical_bgm_ducking_logo",
                "payload": {
                    "project_id": "bench-30s",
                    "title": "Benchmark 30 Detik Musik & Ducking",
                    "template": "product_review",
                    "scenes": [
                        {
                            "type": "video",
                            "path": str(assets["clip_landscape"]),
                            "duration_sec": 6.0,
                            "crop_focus": "smart",
                            "caption": "Ulasan cepat fitur otomatisasi produksi video vertikal.",
                        },
                        {
                            "type": "image",
                            "path": str(assets["img_2"]),
                            "duration_sec": 8.0,
                            "motion": "pan_left",
                            "caption": "Audio musik latar otomatis mengecil saat narasi aktif.",
                        },
                        {
                            "type": "image",
                            "path": str(assets["img_3"]),
                            "duration_sec": 8.0,
                            "motion": "zoom_out",
                            "caption": "Watermark logo terpasang konsisten di sudut atas.",
                        },
                    ],
                    "voiceover": {"path": str(assets["voiceover_long"]), "sync_mode": "trim_to_video"},
                    "subtitle": {"enabled": True, "language": "id"},
                    "background_music": {"path": str(assets["bgm"]), "volume": 0.16, "ducking": True},
                    "logo": {"path": str(assets["logo"]), "position": "top_right", "opacity": 0.85},
                    "output_format": {"preset": "vertical", "fps": 30, "duration_target_sec": 30, "encoder_preset": "veryfast"},
                },
            },
            {
                "label": "60s_vertical_mvp_full_pipeline",
                "payload": {
                    "project_id": "bench-60s",
                    "title": "Benchmark 60 Detik Target MVP",
                    "template": "storytelling",
                    "scenes": [
                        {
                            "type": "video",
                            "path": str(assets["clip_landscape"]),
                            "duration_sec": 12.0,
                            "crop_focus": "smart",
                            "caption": "Setiap kreator membutuhkan alur kerja video yang stabil.",
                        },
                        {
                            "type": "image",
                            "path": str(assets["img_1"]),
                            "duration_sec": 14.0,
                            "motion": "zoom_in",
                            "caption": "Visual gambar dan video disatukan lengkap dengan transisi.",
                        },
                        {
                            "type": "image",
                            "path": str(assets["img_2"]),
                            "duration_sec": 14.0,
                            "motion": "pan_right",
                            "caption": "Loudness dinormalisasi standar EBU R128 tanpa clipping.",
                        },
                        {
                            "type": "image",
                            "path": str(assets["img_3"]),
                            "duration_sec": 14.0,
                            "motion": "zoom_out",
                            "caption": "Semua hasil diperiksa otomatis lewat Quality Control FFprobe.",
                        },
                    ],
                    "voiceover": {"path": str(assets["voiceover_long"]), "sync_mode": "pad_silence"},
                    "subtitle": {"enabled": True, "language": "id"},
                    "background_music": {"path": str(assets["bgm"]), "volume": 0.18, "ducking": True},
                    "logo": {"path": str(assets["logo"]), "position": "top_right", "opacity": 0.85},
                    "output_format": {"preset": "vertical", "fps": 30, "duration_target_sec": 60, "encoder_preset": "veryfast"},
                },
            },
        ]

        for sc in scenarios:
            res = execute_media_job(sc["payload"], output_dir=out_dir)
            probe = probe_media(res["output_path"])
            results.append(
                {
                    "scenario": sc["label"],
                    "status": res["status"],
                    "qc_passed": res["quality_report"]["passed"],
                    "resolution": f"{probe.width}x{probe.height}",
                    "fps": round(probe.fps or 0.0, 2),
                    "duration_sec": round(probe.duration_sec, 2),
                    "size_bytes": probe.size_bytes,
                    "size_mb": round(probe.size_bytes / (1024 * 1024), 2),
                    "wall_time_sec": res["resources"]["wall_time_sec"],
                    "cpu_time_sec": res["resources"]["cpu_time_sec"],
                    "peak_memory_mb": res["resources"]["peak_memory_mb"],
                }
            )

    return {
        "all_qc_passed": all(r["qc_passed"] for r in results),
        "benchmarks": results,
    }


if __name__ == "__main__":
    print(json.dumps(run_benchmarks(), indent=2, ensure_ascii=False))
