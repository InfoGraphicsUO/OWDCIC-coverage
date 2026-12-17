"""lists the steps of a data update that are still done by hand, for the GUI to show once a
publishing run and its checks finish"""

from __future__ import annotations

from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
# what a publishing run or a metrics run writes for the map and the release
DATA_PATHS = ("data", "docs/cameras-without-viewsheds.md")


def new_tilesets(since: float, root: Path = ROOT) -> list[Path]:
    """the map tilesets a run rebuilt, which still go to Mapbox by hand"""
    return sorted(
        path.relative_to(root)
        for path in (root / "outputs").glob("*/mapbox/*.mbtiles")
        if path.stat().st_mtime >= since
    )


def changed_data_files(root: Path = ROOT) -> list[str] | None:
    """the data files that differ from the last commit, or None when git can't say"""
    try:
        result = subprocess.run(
            ["git", "status", "--porcelain", "--untracked-files=all", "--", *DATA_PATHS],
            cwd=root, capture_output=True, text=True, timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        return None

    if result.returncode:
        return None

    return [line[3:].strip('"') for line in result.stdout.splitlines() if line.strip()]


def manual_steps(sites_published: bool, since: float, root: Path = ROOT) -> list[str]:
    """the steps left after a run, in order; sites_published is False for a metrics-only run"""
    steps = []

    if sites_published:
        tilesets = new_tilesets(since, root)

        if tilesets:
            # the paths are long, so the names go one per line and the folder is described once
            names = "\n".join(f"    {path.name}" for path in tilesets)
            steps.append(
                "Upload the rebuilt tilesets to Mapbox, replacing the ones the map uses. Each is "
                f"in its provider's outputs folder, under mapbox:\n{names}"
            )

        steps.append(
            "Add a note to docs/cameras-without-viewsheds.md for any camera that needed a judgment call, "
            "such as an estimated height, a moved location or a row held out of the map."
        )
        steps.append("Add the sheet's date and the cameras it added to SOURCES.md.")

    changed = changed_data_files(root)

    if changed is None:
        steps.append("Review and commit the changed data files.")
    elif changed:
        steps.append(
            f"Review and commit the {len(changed)} changed data "
            f"{'file' if len(changed) == 1 else 'files'}, then open a pull request."
        )

    return steps
