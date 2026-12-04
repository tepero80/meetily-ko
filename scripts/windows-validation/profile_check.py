"""Compare a synthetic Meetily profile to the profile opened by a candidate app."""

import argparse
import hashlib
import json
import sqlite3
from contextlib import closing
from pathlib import Path


MEETING_ROWS = {
    "meetings": "SELECT id, title, created_at FROM meetings ORDER BY id",
    "transcripts": """SELECT meeting_id, id, transcript, timestamp, speaker,
                              audio_start_time, audio_end_time, duration
                       FROM transcripts ORDER BY meeting_id, audio_start_time, timestamp, rowid""",
    "notes": "SELECT meeting_id, notes_markdown, notes_json FROM meeting_notes ORDER BY meeting_id",
    "summaries": "SELECT meeting_id, status, result FROM summary_processes ORDER BY meeting_id",
}

AUDIO_EXTENSIONS = {".mp4", ".m4a", ".wav", ".mp3", ".flac", ".ogg", ".aac", ".mkv", ".webm", ".wma"}


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def within(path, root):
    resolved = path.resolve(strict=True)
    if not resolved.is_relative_to(root):
        raise ValueError("A profile reference points outside the supplied test profile")
    return resolved


def read_profile(database, root):
    database = within(database, root)
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as connection:
        if connection.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise ValueError("Profile database integrity check failed")
        contents = {name: connection.execute(query).fetchall() for name, query in MEETING_ROWS.items()}
        media = {}
        for meeting_id, location in connection.execute("SELECT id, folder_path FROM meetings ORDER BY id"):
            if not location:
                continue
            path = Path(location)
            if not path.is_absolute():
                path = root / path
            folder = within(path, root)
            files = {
                file.name: digest(within(file, root)) for file in sorted(folder.iterdir())
                if file.is_file() and file.suffix.lower() in AUDIO_EXTENSIONS
            }
            if files:
                media[meeting_id] = files
        contents["media"] = media
    return contents


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    original = args.original.resolve(strict=True)
    candidate = args.candidate.resolve(strict=True)
    if original.is_relative_to(candidate) or candidate.is_relative_to(original):
        parser.error("Choose distinct, non-nested synthetic profile directories")
    expected = read_profile(original / "meeting_minutes.sqlite", original)
    actual = read_profile(candidate / "meeting_minutes.sqlite", candidate)
    if any(not entries for entries in expected.values()) or len(expected["meetings"]) < 2:
        parser.error("The baseline must contain two meetings and representative transcripts, notes, summaries and audio")
    mismatched = [key for key in expected if expected[key] != actual[key]]
    print(json.dumps({"rows": {key: len(rows) for key, rows in actual.items()},
                      "mismatched": mismatched, "passed": not mismatched}, indent=2))
    return 1 if mismatched else 0


if __name__ == "__main__":
    raise SystemExit(main())
