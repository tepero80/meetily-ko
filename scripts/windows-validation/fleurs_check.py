"""Prepare the fixed Korean audio fixtures and score transcripts stored by Meetily."""

import argparse
import hashlib
import io
import json
import re
import sqlite3
import struct
import tarfile
import unicodedata
import wave
from contextlib import closing
from pathlib import Path, PurePosixPath


FIXTURES = json.loads(Path(__file__).with_name("fleurs-ko-dev.json").read_text(encoding="utf-8"))


def sha256_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def pcm16(source):
    if source[:4] != b"RIFF" or source[8:12] != b"WAVE":
        raise ValueError("Expected a RIFF/WAVE source")
    chunks = {}
    offset = 12
    while offset + 8 <= len(source):
        name, size = struct.unpack_from("<4sI", source, offset)
        offset += 8
        chunks[name] = source[offset:offset + size]
        offset += size + size % 2
    if struct.unpack_from("<HHIIHH", chunks[b"fmt "]) != (3, 1, 16000, 64000, 4, 32):
        raise ValueError("Expected the pinned mono 16 kHz float32 format")

    frames = bytearray()
    for (sample,) in struct.iter_unpack("<f", chunks[b"data"]):
        frames += struct.pack("<h", max(-32768, min(32767, round(sample * 32768))))
    result = io.BytesIO()
    with wave.open(result, "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        stream.writeframes(frames)
    return result.getvalue()


def prepare(archive, output):
    if sha256_file(archive) != FIXTURES["archiveSha256"]:
        raise ValueError("FLEURS archive SHA-256 does not match the pinned revision")
    expected = {item["originalFile"]: item for item in FIXTURES["samples"]}
    rendered = {}
    with tarfile.open(archive, "r:gz") as files:
        for member in files:
            name = PurePosixPath(member.name).name
            if name not in expected:
                continue
            if not member.isfile() or name in rendered:
                raise ValueError(f"Unexpected archive entry: {member.name}")
            with files.extractfile(member) as source:
                audio = source.read()
            entry = expected[name]
            if hashlib.sha256(audio).hexdigest() != entry["originalSha256"]:
                raise ValueError(f"Unexpected source WAV: {name}")
            result = pcm16(audio)
            if hashlib.sha256(result).hexdigest() != entry["pcmSha256"]:
                raise ValueError(f"Unexpected PCM WAV: {name}")
            rendered[name] = result
    if rendered.keys() != expected.keys():
        raise ValueError("Missing required samples from FLEURS archive")
    output.mkdir(parents=True, exist_ok=True)
    for name, result in rendered.items():
        (output / expected[name]["pcmFile"]).write_bytes(result)


def normalize(value):
    return "".join(
        char for char in unicodedata.normalize("NFC", value)
        if not char.isspace() and not unicodedata.category(char).startswith("P")
    )


def edit_distance(expected, actual):
    previous = list(range(len(actual) + 1))
    for row, left in enumerate(expected, start=1):
        current = [row]
        for column, right in enumerate(actual, start=1):
            current.append(min(current[-1] + 1, previous[column] + 1,
                               previous[column - 1] + (left != right)))
        previous = current
    return previous[-1]


def score(transcripts):
    results = []
    for sample in FIXTURES["samples"]:
        sample_id = sample["id"]
        actual = normalize(transcripts[sample_id])
        if not re.search(r"[가-힣]", actual):
            raise ValueError(f"Sample {sample_id} has no Korean transcript")
        reference = normalize(sample["transcript"])
        results.append({"sample": sample_id, "edits": edit_distance(reference, actual),
                        "referenceCharacters": len(reference)})
    final_id = FIXTURES["samples"][-1]["id"]
    if not normalize(transcripts[final_id]).endswith(normalize(FIXTURES["lastWords"])):
        raise ValueError(f"Final Korean words are missing in sample {final_id}")
    cer = 100 * sum(row["edits"] for row in results) / sum(row["referenceCharacters"] for row in results)
    return {"samples": results, "corpusCerPercent": cer}


def score_database(database, meeting_ids):
    expected = {item["id"] for item in FIXTURES["samples"]}
    if meeting_ids.keys() != expected or len(set(meeting_ids.values())) != len(expected):
        raise ValueError("Supply a different Meetily meeting ID for each required sample")
    transcripts = {}
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as connection:
        for sample_id, meeting_id in meeting_ids.items():
            rows = connection.execute(
                """SELECT transcript FROM transcripts WHERE meeting_id = ?
                   ORDER BY audio_start_time, timestamp, rowid""",
                (meeting_id,),
            )
            transcripts[sample_id] = " ".join(text for (text,) in rows)
    return score(transcripts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    fixture = commands.add_parser("prepare")
    fixture.add_argument("archive", type=Path)
    fixture.add_argument("output", type=Path)
    database = commands.add_parser("score-db")
    database.add_argument("database", type=Path)
    database.add_argument("--meeting", action="append", required=True, metavar="SAMPLE_ID=MEETING_ID")
    database.add_argument("--max-cer", type=float, required=True, metavar="PERCENT")
    args = parser.parse_args()
    if args.command == "prepare":
        prepare(args.archive, args.output)
        return 0
    if not 0 <= args.max_cer <= 100:
        parser.error("--max-cer must be between 0 and 100 percent")
    mappings = dict(value.split("=", 1) for value in args.meeting)
    if len(mappings) != len(args.meeting):
        parser.error("Each sample ID must be mapped once")
    result = score_database(args.database, mappings)
    result["maxCerPercent"] = args.max_cer
    result["passed"] = result["corpusCerPercent"] <= args.max_cer
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
