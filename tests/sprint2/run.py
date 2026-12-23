#!/usr/bin/env python3
"""Non-interactive Sprint 2 QA Integration & Regression Runner (CI & local)."""

from __future__ import annotations

import argparse
import sys
import time
import unittest
from pathlib import Path

SUITE_DIR = Path(__file__).resolve().parent
if str(SUITE_DIR) not in sys.path:
    sys.path.insert(0, str(SUITE_DIR))

from fixtures.config import PrerequisiteError, load_qa_config
from fixtures.harness import bootstrap_runtime
from fixtures.pg import PgError


class QaTestResult(unittest.TextTestResult):
    """Structured test result counting PASS, FAIL, ERROR, and SKIPPED accurately."""

    def __init__(self, stream, descriptions: bool, verbosity: int) -> None:
        super().__init__(stream, descriptions, verbosity)
        self.passed_count = 0

    def addSuccess(self, test: unittest.TestCase) -> None:
        super().addSuccess(test)
        self.passed_count += 1


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Sprint 2 QA Regression & Integration Runner (AI Command Center)"
    )
    parser.add_argument(
        "--pattern",
        default="test_*.py",
        help="Pola penemuan file test unittest (default: test_*.py)",
    )
    parser.add_argument(
        "--verbosity",
        type=int,
        default=2,
        help="Verbosity output unittest (default: 2)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    start_ts = time.monotonic()

    try:
        cfg = load_qa_config()
    except PrerequisiteError as exc:
        print(f"ERROR PRASYARAT QA: {exc}", file=sys.stderr)
        return 2

    print(
        f"Sprint 2 QA Runner: target DB={cfg.db.host}:{cfg.db.port}/{cfg.db.database}, "
        f"core-api={cfg.core_api_bin.name}, worker={cfg.worker_bin.name}",
        flush=True,
    )

    try:
        rt = bootstrap_runtime(cfg)
    except (PrerequisiteError, PgError, RuntimeError) as exc:
        print(f"ERROR INISIALISASI QA: {exc}", file=sys.stderr)
        return 2

    exit_code = 1
    try:
        pg_ver = rt.pg.scalar("SELECT version()") or "unknown"
        print(f"PostgreSQL siap: {pg_ver}", flush=True)

        loader = unittest.TestLoader()
        suite = loader.discover(start_dir=str(SUITE_DIR), pattern=args.pattern, top_level_dir=str(SUITE_DIR))
        discovered = suite.countTestCases()
        if discovered == 0:
            print("ERROR QA: Tidak ada skenario test yang ditemukan untuk dijalankan.", file=sys.stderr)
            return 1

        runner = unittest.TextTestRunner(
            stream=sys.stdout,
            verbosity=args.verbosity,
            resultclass=QaTestResult,
            failfast=False,
        )
        result = runner.run(suite)

        total = result.testsRun
        passed = getattr(result, "passed_count", 0)
        failed = len(result.failures)
        errored = len(result.errors)
        skipped = len(result.skipped)
        elapsed = time.monotonic() - start_ts

        print("\n" + "=" * 64)
        print(
            f"RINGKASAN QA SPRINT 2 ({elapsed:.2f}s): "
            f"TOTAL={total} | PASS={passed} | FAIL={failed + errored} "
            f"(failures={failed}, errors={errored}) | SKIPPED={skipped}"
        )
        print("=" * 64, flush=True)

        if total == 0:
            print("ERROR QA: Nol test dieksekusi.", file=sys.stderr)
            exit_code = 1
        elif not result.wasSuccessful():
            exit_code = 1
        else:
            exit_code = 0
    finally:
        rt.shutdown()

    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
