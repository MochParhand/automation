"""Comprehensive local verification tests using copyright-free synthetic media assets."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from media.assets.generate_synthetic import create_synthetic_bundle
from media.engine.config import MEDIA_ROOT, MediaError
from media.engine.ffprobe import probe_media
from media.engine.qc import run_quality_control
from media.engine.queue import RenderQueue, ensure_sufficient_disk_space, execute_media_job
from media.engine.schema import parse_media_job
from media.engine.subtitle import SubtitleBuildResult
from media.engine.templates import list_templates, load_template


class TestContentFactoryMedia(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="cf_media_suite_")
        cls.work_root = Path(cls._tmp.name)
        cls.assets = create_synthetic_bundle(cls.work_root / "assets")

    @classmethod
    def tearDownClass(cls) -> None:
        cls._tmp.cleanup()

    def test_all_six_templates_loadable_and_customizable_without_code(self) -> None:
        templates = list_templates()
        ids = {t["id"] for t in templates}
        expected = {"educational", "facts", "storytelling", "motivation", "product_review", "news_summary"}
        self.assertTrue(expected.issubset(ids), ids)

        custom_file = self.work_root / "custom_tmpl.json"
        custom_file.write_text(
            json.dumps(
                {
                    "id": "custom_quiz",
                    "name": "Custom Quiz",
                    "default_transition": "dissolve",
                    "audio": {"bgm_volume": 0.12},
                }
            ),
            encoding="utf-8",
        )
        loaded = load_template(str(custom_file))
        self.assertEqual(loaded["id"], "custom_quiz")
        self.assertEqual(loaded["default_transition"], "dissolve")

    def test_end_to_end_15s_vertical_multi_scene_narration_bgm_ducking_logo_qc(self) -> None:
        out_dir = self.work_root / "out_15s"
        payload = {
            "project_id": "proj-15s-mvp",
            "title": "3 Tips Produksi Konten Otomatis",
            "template": "educational",
            "scenes": [
                {
                    "type": "video",
                    "path": str(self.assets["clip_landscape"]),
                    "duration_sec": 4.0,
                    "trim_start_sec": 0.5,
                    "crop_focus": "smart",
                    "transition": "fade",
                    "caption": "Langkah pertama tentukan hook tiga detik awal.",
                },
                {
                    "type": "image",
                    "path": str(self.assets["img_1"]),
                    "duration_sec": 4.0,
                    "motion": "zoom_in",
                    "transition": "wipeleft",
                    "caption": "Gunakan transisi halus dan subtitle di zona aman.",
                },
                {
                    "type": "image",
                    "path": str(self.assets["img_2"]),
                    "duration_sec": 4.0,
                    "motion": "pan_right",
                    "transition": "dissolve",
                    "caption": "Terakhir jalankan quality control otomatis sebelum upload.",
                },
            ],
            "voiceover": {
                "path": str(self.assets["voiceover"]),
                "sync_mode": "trim_to_video",
            },
            "subtitle": {"enabled": True, "language": "id"},
            "background_music": {
                "path": str(self.assets["bgm"]),
                "volume": 0.18,
                "ducking": True,
            },
            "logo": {
                "path": str(self.assets["logo"]),
                "position": "top_right",
                "opacity": 0.85,
                "scale_width_pct": 12.0,
            },
            "output_format": {
                "preset": "vertical",
                "fps": 30,
                "duration_target_sec": 15,
                "encoder_preset": "ultrafast",
            },
        }
        res = execute_media_job(payload, output_dir=out_dir)
        self.assertEqual(res["status"], "COMPLETED", res)
        self.assertTrue(res["publish_allowed"])
        self.assertTrue(res["audio"]["ducked"])

        mp4 = Path(res["output_path"])
        probe = probe_media(mp4)
        self.assertEqual(probe.width, 1080)
        self.assertEqual(probe.height, 1920)
        self.assertEqual(probe.video_codec, "h264")
        self.assertEqual(probe.audio_codec, "aac")
        self.assertEqual(probe.pixel_format, "yuv420p")
        self.assertAlmostEqual(probe.fps or 0.0, 30.0, delta=0.5)
        self.assertGreaterEqual(probe.duration_sec, 14.2)
        self.assertLessEqual(probe.duration_sec, 15.8)

        # Ensure safe non-overwrite versioning works on second run with same project_id
        res2 = execute_media_job(payload, output_dir=out_dir)
        self.assertNotEqual(res["output_path"], res2["output_path"])
        self.assertTrue(Path(res["output_path"]).is_file())
        self.assertTrue(Path(res2["output_path"]).is_file())

    def test_landscape_and_square_presets_plus_30s_target(self) -> None:
        out_dir = self.work_root / "out_presets"
        for preset, exp_dims, dur_target in [
            ("landscape", (1920, 1080), None),
            ("square", (1080, 1080), 30),
        ]:
            payload = {
                "project_id": f"proj-{preset}",
                "title": f"Preset {preset}",
                "template": "facts",
                "scenes": [
                    {
                        "type": "image",
                        "path": str(self.assets["img_1"]),
                        "duration_sec": 4.0,
                        "caption": f"Pengujian format {preset}.",
                    },
                    {
                        "type": "image",
                        "path": str(self.assets["img_3"]),
                        "duration_sec": 4.0,
                        "caption": "Kualitas gambar dan audio lolos inspeksi.",
                    },
                ],
                "voiceover": {"path": str(self.assets["voiceover"]), "sync_mode": "trim_to_video"},
                "output_format": {
                    "preset": preset,
                    "fps": 30,
                    **({"duration_target_sec": dur_target} if dur_target else {}),
                    "encoder_preset": "ultrafast",
                },
            }
            res = execute_media_job(payload, output_dir=out_dir)
            self.assertEqual(res["status"], "COMPLETED", res)
            probe = probe_media(Path(res["output_path"]))
            self.assertEqual((probe.width, probe.height), exp_dims)
            if dur_target:
                self.assertAlmostEqual(probe.duration_sec, float(dur_target), delta=0.8)

    def test_quality_control_blocks_black_video_and_unsafe_subtitles(self) -> None:
        black_mp4 = self.work_root / "black_bad.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=1080x1920:r=30:d=4",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=48000:cl=stereo:d=4",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                str(black_mp4),
            ],
            check=True,
        )
        unsafe_ass = self.work_root / "unsafe.ass"
        unsafe_ass.write_text(
            "[Script Info]\nPlayResX: 1080\nPlayResY: 1920\n\n"
            "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
            "Style: Default,Arial,72,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,10,10,20,1\n\n"
            "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
            "Dialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,Teks ini sangat panjang sekali melebihi batas layar kanan dan kiri sehingga pasti keluar layar\n",
            encoding="utf-8",
        )
        job = parse_media_job(
            {
                "project_id": "qc-fail-test",
                "title": "QC Block",
                "scenes": [{"type": "image", "path": str(self.assets["img_1"]), "duration_sec": 4.0}],
            }
        )
        sub = SubtitleBuildResult(
            enabled=True,
            ass_path=unsafe_ass,
            srt_path=None,
            cues=[],
            engine_used="test",
            safe_zone={"margin_left_px": 10, "margin_right_px": 10, "margin_bottom_px": 20},
            max_chars_per_line=26,
            play_res_x=1080,
            play_res_y=1920,
        )
        rep = run_quality_control(black_mp4, job, 4.0, sub, has_audio_content=False)
        self.assertFalse(rep.passed)
        self.assertEqual(rep.status, "FAIL")
        self.assertFalse(rep.publish_allowed)
        self.assertFalse(rep.checks["black_frames"]["passed"])
        self.assertFalse(rep.checks["subtitle_safe_area"]["passed"])

    def test_render_queue_concurrency_conflict_policy_and_disk_guard(self) -> None:
        with self.assertRaises(MediaError) as ctx:
            ensure_sufficient_disk_space(self.work_root, min_free_bytes=10 * 1024 * 1024 * 1024 * 1024)
        self.assertEqual(ctx.exception.code, "MEDIA_DISK_LOW")

        q_dir = self.work_root / "queue"
        rq = RenderQueue(max_workers=2, queue_dir=q_dir, output_dir=q_dir / "out")
        try:
            job_ids = []
            for idx in range(3):
                job_ids.append(
                    rq.submit(
                        {
                            "project_id": f"q-job-{idx}",
                            "title": f"Queue {idx}",
                            "template": "news_summary",
                            "scenes": [
                                {"type": "image", "path": str(self.assets["img_1"]), "duration_sec": 2.0, "motion": "static"},
                                {"type": "image", "path": str(self.assets["img_3"]), "duration_sec": 2.0, "motion": "static"},
                            ],
                            "subtitle": {"enabled": False},
                            "output_format": {"preset": "vertical", "width": 720, "resolution": "720x1280", "fps": 30, "encoder_preset": "ultrafast"},
                        }
                    )
                )
            states = rq.wait_all(timeout=120.0)
        finally:
            rq.shutdown()

        self.assertEqual(len(states), 3)
        self.assertLessEqual(rq.max_observed_concurrency, 2)
        for st in states:
            self.assertEqual(st["status"], "COMPLETED", st)
            self.assertEqual(st["progress_pct"], 100)

        # Verify conflict_policy='fail' prevents overwrite
        first_out = Path(states[0]["result"]["output_path"])
        with self.assertRaises(MediaError) as ov_err:
            execute_media_job(
                {
                    "project_id": "q-fail-overwrite",
                    "title": "No Overwrite",
                    "scenes": [{"type": "image", "path": str(self.assets["img_1"]), "duration_sec": 2.0}],
                    "subtitle": {"enabled": False},
                    "output_format": {
                        "preset": "vertical",
                        "resolution": "720x1280",
                        "output_path": str(first_out),
                        "conflict_policy": "fail",
                        "encoder_preset": "ultrafast",
                    },
                }
            )
        self.assertEqual(ov_err.exception.code, "MEDIA_OUTPUT_EXISTS")


if __name__ == "__main__":
    unittest.main(verbosity=2)
