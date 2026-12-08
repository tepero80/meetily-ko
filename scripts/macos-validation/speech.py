"""Check the macOS import and summary commands against the pinned public Korean corpus."""

import argparse
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/windows-validation"))
from fleurs_check import FIXTURES, prepare, score_database, sha256_file

MODEL_FILE = "ggml-large-v3-turbo.bin"
MODEL_SHA256 = "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69"
MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/" + MODEL_FILE


def download(url, destination):
    subprocess.run(["curl", "--fail", "--location", "--retry", "3", "--silent",
                    "--show-error", "--output", str(destination), url], check=True)


def check_calls(log, expected):
    calls = log.read_text().splitlines()
    if calls != ["exec"] * expected:
        raise RuntimeError(f"Expected {expected} Codex starts, observed {calls!r}")


def driver_binary(profile):
    build = subprocess.run([
        "cargo", "build", "--profile", "release" if profile == "release" else "dev",
        "--locked", "--target", "aarch64-apple-darwin",
        "-p", "meetily", "--features", "macos-acceptance,tauri/custom-protocol",
        "--example", "macos_korean_acceptance", "--message-format=json-render-diagnostics",
    ], check=True, cwd=ROOT / "frontend/src-tauri", stdout=subprocess.PIPE, text=True)
    for line in build.stdout.splitlines():
        message = json.loads(line)
        if (message.get("reason") == "compiler-artifact"
                and message["target"]["name"] == "macos_korean_acceptance" and message["executable"]):
            return message["executable"]
    raise RuntimeError("Cargo did not produce the native acceptance driver")


def validate(root, binary):
    models = root / "models"
    models.mkdir()
    archive = root / "ko-dev.tar.gz"
    download(FIXTURES["archive"], archive)
    prepare(archive, root / "samples")
    archive.unlink()
    model = models / MODEL_FILE
    download(MODEL_URL, model)
    if sha256_file(model) != MODEL_SHA256:
        raise ValueError("Whisper model SHA-256 differs from the Korean baseline")

    calls = root / "codex-starts"
    calls.touch()
    probe = root / "codex"
    probe.write_text(r"""#!/bin/sh
set -eu
printf '%s\n' "$1" >> "$MEETILY_TEST_ROOT/codex-starts"
grep -q '전사 데이터' || exit 1
while [ ! -f "$MEETILY_TEST_ROOT/finish-codex" ]; do sleep 0.1; done
printf '%s\n' '한국어 회의록 검증 결과'
""", encoding="utf-8")
    probe.chmod(0o700)
    env = dict(os.environ, HOME=str(root), MEETILY_CODEX_PATH=str(probe), MEETILY_TEST_ROOT=str(root))
    samples = FIXTURES["samples"]
    wavs = [root / "samples" / sample["pcmFile"] for sample in samples]
    subprocess.run([binary, "import", *wavs], check=True, env=env, timeout=900)
    ids = json.loads((root / "meeting-ids.json").read_text())
    meetings = dict(zip((item["id"] for item in samples), ids, strict=True))
    score = score_database(root / "meeting_minutes.sqlite", meetings)
    print(json.dumps(score, indent=2), flush=True)
    if score["corpusCerPercent"] != 0:
        raise ValueError("The three pinned Korean samples must match the baseline (0% CER)")
    check_calls(calls, 0)
    for mode in ("generate", "reopen"):
        subprocess.run([binary, mode, ids[0]], check=True, env=env, timeout=90)
        check_calls(calls, 1)
    print("Public Korean import, duplicate manual summary request, fresh-process read: passed (0 → 1 → 1).")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["debug", "release"], default="release")
    args = parser.parse_args()
    if (sys.platform, platform.machine()) != ("darwin", "arm64"):
        sys.exit("This acceptance check requires an Apple Silicon Mac")
    binary = driver_binary(args.profile)
    with tempfile.TemporaryDirectory() as folder:
        validate(Path(folder).resolve(), binary)
