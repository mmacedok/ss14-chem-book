"""Puts the Atmos sandbox in docs/atmos. Its project, SS14-Atmos, has to be in a folder next to this one.

    python gen/atmos.py
"""
import shutil
import subprocess
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "docs/atmos"


def main() -> None:
    project = next(p / "SS14-Atmos" for p in OUT.parents if (p / "SS14-Atmos").is_dir())
    npm = shutil.which("npm.cmd") or shutil.which("npm")
    subprocess.run([npm, "run", "build"], cwd=project, check=True)
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(project / "dist", OUT)


if __name__ == "__main__":
    main()
