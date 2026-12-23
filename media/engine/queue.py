"""Render queue, concurrency limits, disk/resource guard, progress reporting, safe retry & no-overwrite output."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
import threading
import time
import uuid
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .composer import compose_video
from .config import MediaError
from .qc import run_quality_control
from .schema import MediaJob, parse_media_job

MIN_FREE_DISK_BYTES = int(os.environ.get("MEDIA_MIN_FREE_MB", "100")) * 1024 * 1024


@dataclass
class ResourceUsage:
    wall_time_sec: float
    cpu_time_sec: float
    peak_memory_mb: float

    def to_dict(self) -> dict[str, float]:
        return {
            "wall_time_sec": round(self.wall_time_sec, 3),
            "cpu_time_sec": round(self.cpu_time_sec, 3),
            "peak_memory_mb": round(self.peak_memory_mb, 2),
        }


def _snapshot_process_metrics() -> tuple[float, float]:
    """Return (cpu_seconds, rss_mb) cross-platform using stdlib/OS APIs."""
    cpu_sec = 0.0
    rss_mb = 0.0
    if os.name == "posix":
        import resource

        u_self = resource.getrusage(resource.RUSAGE_SELF)
        u_child = resource.getrusage(resource.RUSAGE_CHILDREN)
        cpu_sec = (u_self.ru_utime + u_self.ru_stime) + (u_child.ru_utime + u_child.ru_stime)
        rss_kb = max(u_self.ru_maxrss, u_child.ru_maxrss)
        rss_mb = rss_kb / 1024.0
    else:
        times = os.times()
        cpu_sec = times.user + times.system + times.children_user + times.children_system
        try:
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

            pmc = _PMC()
            pmc.cb = ctypes.sizeof(pmc)
            kernel32 = ctypes.windll.kernel32
            kernel32.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PMC), wintypes.DWORD]
            kernel32.K32GetProcessMemoryInfo.restype = wintypes.BOOL
            handle = kernel32.GetCurrentProcess()
            if kernel32.K32GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
                rss_mb = pmc.PeakWorkingSetSize / (1024.0 * 1024.0)
        except Exception:
            rss_mb = 0.0
    return cpu_sec, rss_mb


def ensure_sufficient_disk_space(target_dir: Path, min_free_bytes: int = MIN_FREE_DISK_BYTES) -> int:
    target_dir.mkdir(parents=True, exist_ok=True)
    usage = shutil.disk_usage(target_dir)
    if usage.free < min_free_bytes:
        raise MediaError(
            "MEDIA_DISK_LOW",
            f"Ruang disk tidak mencukupi ({usage.free // (1024 * 1024)} MB tersisa; minimum {min_free_bytes // (1024 * 1024)} MB).",
        )
    return int(usage.free)


def reserve_safe_output_path(
    job: MediaJob,
    default_output_dir: Path,
) -> Path:
    """Resolve output path without ever overwriting an existing user file."""
    base_dir = default_output_dir.resolve()
    if job.output.output_path is not None:
        candidate = job.output.output_path
    else:
        safe_proj = "".join(c if c.isalnum() or c in "-_" else "_" for c in job.project_id)
        candidate = base_dir / f"{safe_proj}.mp4"

    candidate.parent.mkdir(parents=True, exist_ok=True)
    if not candidate.exists():
        return candidate

    if job.output.conflict_policy == "fail":
        raise MediaError(
            "MEDIA_OUTPUT_EXISTS",
            f"File output sudah ada dan tidak boleh ditimpa: {candidate}",
        )

    stem = candidate.stem
    suffix = candidate.suffix or ".mp4"
    for ver in range(2, 1000):
        alt = candidate.with_name(f"{stem}-v{ver}{suffix}")
        if not alt.exists():
            return alt
    raise MediaError("MEDIA_OUTPUT_EXISTS", f"Terlalu banyak versi output untuk {candidate.name}")


def execute_media_job(
    payload: dict[str, Any],
    base_dir: Path | None = None,
    output_dir: Path | None = None,
    timeout_sec: float = 240.0,
    max_retries: int = 1,
    min_free_bytes: int = MIN_FREE_DISK_BYTES,
    progress_callback: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """Run validation -> assembly -> QC -> atomic move cleanly with temp cleanup."""
    job = parse_media_job(payload, base_dir=base_dir)
    dest_dir = (output_dir or job.base_dir / "media_outputs").resolve()
    ensure_sufficient_disk_space(dest_dir, min_free_bytes=min_free_bytes)

    t_wall0 = time.monotonic()
    cpu_start, rss_before = _snapshot_process_metrics()

    retryable_codes = {"MEDIA_RENDER_TIMEOUT", "MEDIA_FFMPEG_FAILED"}
    last_error: MediaError | None = None
    attempts = 0

    for attempt in range(1, max(1, max_retries) + 2):
        attempts = attempt
        temp_root = Path(tempfile.mkdtemp(prefix=f"cf_media_{job.project_id[:16]}_"))
        try:
            if progress_callback:
                progress_callback(1, f"attempt_{attempt}_starting")

            composed = compose_video(
                job,
                temp_root,
                timeout_sec=timeout_sec,
                on_progress=progress_callback,
            )

            if progress_callback:
                progress_callback(99, "quality_control")

            has_audio_signal = composed.has_voiceover or composed.has_music
            qc = run_quality_control(
                composed.staged_video_path,
                job,
                composed.expected_duration_sec,
                composed.subtitle,
                has_audio_content=has_audio_signal,
            )

            final_path = reserve_safe_output_path(job, dest_dir)
            report_path = final_path.with_suffix(".qc.json")

            # Move QC report and staged video safely (non-publishable if FAILED_QC)
            shutil.move(str(composed.staged_video_path), str(final_path))
            subtitle_out: str | None = None
            if composed.subtitle.srt_path and composed.subtitle.srt_path.is_file():
                srt_dest = final_path.with_suffix(".srt")
                shutil.move(str(composed.subtitle.srt_path), str(srt_dest))
                subtitle_out = str(srt_dest)

            cpu_end, rss_after = _snapshot_process_metrics()
            resources = ResourceUsage(
                wall_time_sec=time.monotonic() - t_wall0,
                cpu_time_sec=max(max(0.0, cpu_end - cpu_start), composed.ffmpeg_cpu_sec),
                peak_memory_mb=max(rss_before, rss_after, composed.ffmpeg_peak_memory_mb),
            )

            result = {
                "project_id": job.project_id,
                "title": job.title,
                "status": "COMPLETED" if qc.passed else "FAILED_QC",
                "publish_allowed": qc.publish_allowed,
                "attempts": attempts,
                "template": job.template.get("id", "custom"),
                "output_path": str(final_path),
                "subtitle_path": subtitle_out,
                "quality_report_path": str(report_path),
                "quality_report": qc.to_dict(),
                "resources": resources.to_dict(),
                "subtitle_engine": composed.subtitle.engine_used,
                "audio": {
                    "has_voiceover": composed.has_voiceover,
                    "has_music": composed.has_music,
                    "ducked": composed.ducked,
                },
            }
            report_path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")

            if progress_callback:
                progress_callback(100, result["status"])
            return result

        except MediaError as exc:
            last_error = exc
            if exc.code in retryable_codes and attempt <= max_retries:
                time.sleep(0.5)
                continue
            raise
        finally:
            shutil.rmtree(temp_root, ignore_errors=True)

    assert last_error is not None
    raise last_error


@dataclass
class QueueTaskState:
    job_id: str
    project_id: str
    status: str = "QUEUED"  # QUEUED | RUNNING | COMPLETED | FAILED_QC | FAILED
    progress_pct: int = 0
    stage: str = "queued"
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    result: dict[str, Any] | None = None
    error: dict[str, str] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "project_id": self.project_id,
            "status": self.status,
            "progress_pct": self.progress_pct,
            "stage": self.stage,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "result": self.result,
            "error": self.error,
        }


class RenderQueue:
    """Thread-safe bounded-concurrency render queue with disk/progress persistence."""

    def __init__(
        self,
        max_workers: int = 2,
        queue_dir: Path | None = None,
        output_dir: Path | None = None,
        timeout_sec: float = 240.0,
    ) -> None:
        self.max_workers = max(1, min(4, max_workers))
        self.queue_dir = (queue_dir or Path(tempfile.gettempdir()) / "cf_media_queue").resolve()
        self.queue_dir.mkdir(parents=True, exist_ok=True)
        self.output_dir = (output_dir or self.queue_dir / "outputs").resolve()
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.timeout_sec = timeout_sec
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=self.max_workers, thread_name_prefix="media-render")
        self._states: dict[str, QueueTaskState] = {}
        self._futures: dict[str, Future[None]] = {}
        self.active_count = 0
        self.max_observed_concurrency = 0

    def _persist_state(self, state: QueueTaskState) -> None:
        state_file = self.queue_dir / f"{state.job_id}.status.json"
        tmp_file = self.queue_dir / f"{state.job_id}.status.tmp"
        tmp_file.write_text(json.dumps(state.to_dict(), indent=2, ensure_ascii=False), encoding="utf-8")
        tmp_file.replace(state_file)

    def submit(self, payload: dict[str, Any], base_dir: Path | None = None) -> str:
        job_id = str(uuid.uuid4())
        project_id = str(payload.get("project_id") or job_id[:8])
        state = QueueTaskState(job_id=job_id, project_id=project_id)
        with self._lock:
            self._states[job_id] = state
            self._persist_state(state)

        def _worker() -> None:
            with self._lock:
                self.active_count += 1
                self.max_observed_concurrency = max(self.max_observed_concurrency, self.active_count)
                state.status = "RUNNING"
                state.stage = "running"
                state.updated_at = datetime.now(timezone.utc).isoformat()
                self._persist_state(state)

            def _on_progress(pct: int, stage: str) -> None:
                with self._lock:
                    state.progress_pct = pct
                    state.stage = stage
                    state.updated_at = datetime.now(timezone.utc).isoformat()
                    self._persist_state(state)

            try:
                res = execute_media_job(
                    payload,
                    base_dir=base_dir,
                    output_dir=self.output_dir,
                    timeout_sec=self.timeout_sec,
                    progress_callback=_on_progress,
                )
                with self._lock:
                    state.status = res["status"]
                    state.progress_pct = 100
                    state.stage = "done"
                    state.result = res
                    state.updated_at = datetime.now(timezone.utc).isoformat()
                    self._persist_state(state)
            except MediaError as exc:
                with self._lock:
                    state.status = "FAILED"
                    state.stage = "error"
                    state.error = {"code": exc.code, "message": exc.message, "detail": exc.detail or ""}
                    state.updated_at = datetime.now(timezone.utc).isoformat()
                    self._persist_state(state)
            except Exception as exc:
                with self._lock:
                    state.status = "FAILED"
                    state.stage = "error"
                    state.error = {"code": "MEDIA_INTERNAL_ERROR", "message": str(exc)}
                    state.updated_at = datetime.now(timezone.utc).isoformat()
                    self._persist_state(state)
            finally:
                with self._lock:
                    self.active_count = max(0, self.active_count - 1)

        fut = self._executor.submit(_worker)
        with self._lock:
            self._futures[job_id] = fut
        return job_id

    def status(self, job_id: str) -> dict[str, Any]:
        with self._lock:
            st = self._states.get(job_id)
            if st is not None:
                return st.to_dict()
        state_file = self.queue_dir / f"{job_id}.status.json"
        if state_file.is_file():
            return json.loads(state_file.read_text(encoding="utf-8"))
        raise MediaError("MEDIA_JOB_NOT_FOUND", f"Job ID tidak ditemukan: {job_id}")

    def wait_all(self, timeout: float | None = None) -> list[dict[str, Any]]:
        with self._lock:
            futs = list(self._futures.items())
        for _, fut in futs:
            fut.result(timeout=timeout)
        return [self.status(jid) for jid, _ in futs]

    def shutdown(self, wait: bool = True) -> None:
        self._executor.shutdown(wait=wait)
