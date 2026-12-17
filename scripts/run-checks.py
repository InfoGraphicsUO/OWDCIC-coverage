#!/usr/bin/env python3
"""runs the project's checks after a data update: the Python tests, then the map's tests

    python scripts/run-checks.py

The tests fail when an update is only partly done, such as a queued camera or a published
viewshed without metrics. The map's tests need Node.js and are skipped without it.
Exits 1 when any check fails.
"""

from __future__ import annotations

import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / "tests"


def version_key(path: Path) -> tuple[int, ...]:
    return tuple(map(int, re.findall(r"\d+", path.parts[-3])))


def find_node() -> Path | None:
    """finds Node.js, including Homebrew and nvm installs a double-clicked launcher's PATH can miss"""
    discovered = shutil.which("node")
    nvm = sorted((Path.home() / ".nvm/versions/node").glob("*/bin/node"), key=version_key)
    candidates = [
        Path(discovered) if discovered else None,
        Path("/opt/homebrew/bin/node"),
        Path("/usr/local/bin/node"),
        *reversed(nvm),
    ]
    return next((path for path in candidates if path and path.is_file()), None)


def python_tests(node: Path | None) -> bool:
    print("Checking the data and scripts (Python tests)…", flush=True)
    # one Python test drives the results panel through Node.js too
    env = {**os.environ, "PATH": os.pathsep.join([str(node.parent), os.environ.get("PATH", "")])} if node else None
    result = subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-q", "-s", str(TESTS), "-p", "test_*.py"],
        cwd=ROOT,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors="replace",
    )
    lines = result.stdout.strip().splitlines()

    # a pass needs only its count; a failure needs every traceback
    if result.returncode:
        print(result.stdout.rstrip(), flush=True)
    else:
        print(next((line for line in lines if line.startswith("Ran ")), "Python tests passed"), flush=True)

    return result.returncode == 0


def map_tests(node: Path | None) -> bool:
    if node is None:
        print("Node.js is not installed, so the map's tests were skipped.", flush=True)
        return True

    print("Checking the map (Node.js tests)…", flush=True)
    failed = []
    env = {**os.environ, "NODE_NO_WARNINGS": "1"}

    for test in sorted(TESTS.glob("*_test.mjs")):
        result = subprocess.run(
            [str(node), str(test)], cwd=ROOT, env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
        )

        if result.returncode:
            failed.append(test.name)
            print(f"FAILED {test.name}\n{result.stdout.rstrip()}", flush=True)

    total = len(list(TESTS.glob("*_test.mjs")))
    print(f"{total - len(failed)} of {total} map test files passed", flush=True)

    return not failed


def main() -> int:
    # both suites run, so one report covers every problem
    node = find_node()
    passed = [python_tests(node), map_tests(node)]
    print("All checks passed" if all(passed) else "Some checks failed; the details are above", flush=True)

    return 0 if all(passed) else 1


if __name__ == "__main__":
    raise SystemExit(main())
