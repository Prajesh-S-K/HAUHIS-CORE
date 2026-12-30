"""Install and launch the local simulator on Windows, macOS or Linux."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parent
PYTHON = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
WEB = ROOT / "frontend"


def main():
    os.chdir(ROOT)
    if sys.version_info < (3, 11):
        sys.exit("Install Python 3.11 or newer.")
    setup = "--setup" in sys.argv or not (ROOT / ".venv/.ready").exists()
    if setup or not (WEB / "dist/index.html").exists():
        npm = shutil.which("npm")
        if not npm:
            sys.exit("Install Node.js 22 or newer with npm, then reopen your terminal.")
        venv.create(".venv", with_pip=True)
        subprocess.run([PYTHON, "-m", "pip", "install", "-r", "requirements-lock.txt"], check=True)
        for args in (["ci"], ["run", "build"]):
            subprocess.run([npm, *args], cwd=WEB, check=True)
        (ROOT / ".venv/.ready").touch()
    telemetry = "--telemetry" in sys.argv
    demo = "--demo" in sys.argv
    host = "127.0.0.1"
    if demo:
        env = dict(os.environ, HAUHIS_MODE="demo", HAUHIS_ENABLE_HARDWARE="NO",
                   HAUHIS_GATEWAY_URL=os.environ.get("HAUHIS_GATEWAY_URL", "http://192.168.4.1"),
                   HAUHIS_DATA_DIR=str(ROOT / "data/demo"))
        host = "0.0.0.0"
        print("LIVE DEMO mode (real S3 GET /latest/N01, N02 + armed wireless E1 rover dispatch). Open http://127.0.0.1:8000 after startup.", flush=True)
    elif telemetry:
        env = dict(os.environ, HAUHIS_MODE="telemetry", HAUHIS_ENABLE_HARDWARE="NO",
                   HAUHIS_DATA_DIR=str(ROOT / "data/telemetry"))
        print("LIVE S3 READ ONLY telemetry mode (GET /latest/N01 and /latest/N02 only; no control commands). Open http://127.0.0.1:8000 after startup.", flush=True)
    else:
        env = dict(os.environ, HAUHIS_MODE="simulator", HAUHIS_ENABLE_HARDWARE="NO",
                   HAUHIS_DATA_DIR=str(ROOT / "data/simulator"))
        if env.get("HAUHIS_MANUAL_ROVER_URL"):
            print("Simulator with separate LIVE rover controls at http://127.0.0.1:8000/#control", flush=True)
        else:
            print("Simulator only. Open http://127.0.0.1:8000 after startup.", flush=True)
    subprocess.run([PYTHON, "-m", "uvicorn", "backend.app:app", "--host", host,
                    "--port", "8000"], env=env, check=True)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
