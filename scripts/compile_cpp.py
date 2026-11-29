import shutil
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
CPP_DIR = ROOT_DIR / "cpp_core"

SOURCES = ["solver_2d.cpp", "optical_flow.cpp", "routing.cpp", "physics_engine.cpp"]
OUT_DLL = "libufns_physics_v4.dll"


def compile_dll() -> int:
    # Prefer MSVC if BuildTools installed, otherwise fall back to MinGW g++
    msvc_candidates = sorted(
        Path(r"C:\Program Files (x86)\Microsoft Visual Studio").glob("**/vcvars64.bat")
    )
    if msvc_candidates:
        vcvars = str(msvc_candidates[-1])
        src_str = " ".join(SOURCES)
        cmd = (
            f'call "{vcvars}" && cd /d "{CPP_DIR}" && '
            f"cl.exe /nologo /O2 /std:c++20 /openmp /EHsc /LD {src_str} /Fe:{OUT_DLL}"
        )
        res = subprocess.run(cmd, shell=True, capture_output=True, text=True)
        print("MSVC Returncode:", res.returncode)
        if res.stdout:
            print(res.stdout)
        if res.stderr:
            print(res.stderr)
        if res.returncode == 0:
            return 0

    gpp = shutil.which("g++")
    if gpp:
        cmd = [
            gpp,
            "-O3",
            "-std=c++20",
            "-fopenmp",
            "-shared",
            *SOURCES,
            "-o",
            OUT_DLL,
        ]
        res = subprocess.run(cmd, cwd=str(CPP_DIR), capture_output=True, text=True)
        print("g++ Returncode:", res.returncode)
        if res.stdout:
            print(res.stdout)
        if res.stderr:
            print(res.stderr)
        return res.returncode

    print("ERROR: Neither MSVC Build Tools nor g++ found on PATH.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(compile_dll())
