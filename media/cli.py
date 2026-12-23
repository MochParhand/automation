"""CLI entrypoint for Content Factory Media Engine."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from .engine.config import MediaError
from .engine.ffprobe import probe_media
from .engine.qc import run_quality_control
from .engine.queue import RenderQueue, execute_media_job
from .engine.schema import parse_media_job
from .engine.subtitle import SubtitleBuildResult
from .engine.templates import list_templates


def _print_json(data: Any) -> None:
    print(json.dumps(data, indent=2, ensure_ascii=False))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m media", description="Content Factory Media Engine CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_render = sub.add_parser("render", help="Render satu job JSON secara langsung + Quality Control")
    p_render.add_argument("--input", "-i", required=True, help="Path ke file JSON job")
    p_render.add_argument("--output-dir", "-o", default=None, help="Direktori output MP4 & report QC")
    p_render.add_argument("--timeout", type=float, default=240.0, help="Batas timeout render dalam detik")
    p_render.add_argument("--progress", action="store_true", help="Tampilkan progres ke stderr")

    p_enqueue = sub.add_parser("enqueue", help="Jalankan beberapa file JSON melalui render queue paralel terbatas")
    p_enqueue.add_argument("--inputs", "-i", nargs="+", required=True, help="Daftar file JSON job")
    p_enqueue.add_argument("--output-dir", "-o", required=True, help="Direktori output bersama")
    p_enqueue.add_argument("--workers", type=int, default=2, help="Batas concurrency worker media")
    p_enqueue.add_argument("--timeout", type=float, default=240.0, help="Timeout per job")

    p_qc = sub.add_parser("qc", help="Jalankan Quality Control FFprobe terhadap video yang sudah ada")
    p_qc.add_argument("--video", "-v", required=True, help="Path ke file MP4")
    p_qc.add_argument("--input", "-i", required=True, help="Path ke job JSON asli untuk mencocokkan target")

    sub.add_parser("templates", help="Tampilkan daftar template JSON yang tersedia")

    p_bench = sub.add_parser("benchmark", help="Jalankan benchmark rendering sintetis lokal")
    p_bench.add_argument("--json", action="store_true", help="Cetak hasil benchmark dalam format JSON")

    args = parser.parse_args(argv)

    try:
        if args.command == "templates":
            _print_json({"templates": list_templates()})
            return 0

        if args.command == "render":
            in_path = Path(args.input).resolve()
            payload = json.loads(in_path.read_text(encoding="utf-8"))
            out_dir = Path(args.output_dir).resolve() if args.output_dir else in_path.parent
            cb = (
                (lambda pct, stage: print(f"[{pct:3d}%] {stage}", file=sys.stderr, flush=True))
                if args.progress
                else None
            )
            res = execute_media_job(
                payload,
                base_dir=in_path.parent,
                output_dir=out_dir,
                timeout_sec=args.timeout,
                progress_callback=cb,
            )
            _print_json(res)
            return 0 if res["status"] == "COMPLETED" else 3

        if args.command == "enqueue":
            out_dir = Path(args.output_dir).resolve()
            rq = RenderQueue(max_workers=args.workers, output_dir=out_dir, timeout_sec=args.timeout)
            try:
                job_ids = []
                for raw in args.inputs:
                    p = Path(raw).resolve()
                    payload = json.loads(p.read_text(encoding="utf-8"))
                    job_ids.append(rq.submit(payload, base_dir=p.parent))
                states = rq.wait_all(timeout=args.timeout * max(1, len(job_ids)))
            finally:
                rq.shutdown()
            _print_json(
                {
                    "jobs": states,
                    "max_observed_concurrency": rq.max_observed_concurrency,
                }
            )
            all_ok = all(s.get("status") == "COMPLETED" for s in states)
            return 0 if all_ok else 3

        if args.command == "qc":
            in_path = Path(args.input).resolve()
            vid_path = Path(args.video).resolve()
            payload = json.loads(in_path.read_text(encoding="utf-8"))
            job = parse_media_job(payload, base_dir=in_path.parent)
            probe = probe_media(vid_path)
            sub_stub = SubtitleBuildResult(
                enabled=False,
                ass_path=None,
                srt_path=None,
                cues=[],
                engine_used="external",
                safe_zone={},
                max_chars_per_line=job.output.preset.max_chars_per_line,
                play_res_x=job.output.width,
                play_res_y=job.output.height,
            )
            rep = run_quality_control(
                vid_path,
                job,
                float(job.output.duration_target_sec or probe.duration_sec),
                sub_stub,
                has_audio_content=probe.has_audio,
            )
            _print_json(rep.to_dict())
            return 0 if rep.passed else 3

        if args.command == "benchmark":
            from .tests.benchmark import run_benchmarks

            summary = run_benchmarks()
            _print_json(summary)
            return 0 if summary.get("all_qc_passed") else 3

    except MediaError as exc:
        _print_json(
            {
                "status": "FAILED",
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "detail": exc.detail,
                },
            }
        )
        return 2
    except Exception as exc:
        _print_json({"status": "FAILED", "error": {"code": "MEDIA_INTERNAL_ERROR", "message": str(exc)}})
        return 1

    return 0
