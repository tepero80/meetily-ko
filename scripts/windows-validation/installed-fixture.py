"""Seed a database initialized by the official legacy executable and compare the import."""
import json
from pathlib import Path
import shutil
import sqlite3
import sys
from contextlib import closing

from profile_check import digest, read_profile

DATE = "2026-01-02T03:04:05Z"
SUMMARY = json.dumps({"markdown": "## 이전 회의록\n\n기존 결정 사항"}, ensure_ascii=False)
MEETINGS = [
    ("meeting-legacy-empty", "이전 회의 요약 없음", DATE),
    ("meeting-legacy-ko", "이전 회의 검증", DATE),
    ("meeting-legacy-long", "긴 전사 검증", DATE),
    ("meeting-legacy-no-audio", "녹음 없는 이전 회의", DATE),
]


def write_fixture(root, legacy_database, aac):
    snapshot = root / "copied-profile"
    snapshot.mkdir()
    original_hash = digest(legacy_database)
    database = snapshot / "meeting_minutes.sqlite"
    with closing(sqlite3.connect(legacy_database.as_uri() + "?mode=ro", uri=True)) as old:
        migrations = old.execute("SELECT version FROM _sqlx_migrations WHERE success ORDER BY version").fetchall()
        if old.execute("SELECT COUNT(*) FROM meetings").fetchone() != (0,):
            raise ValueError("The official legacy profile must be empty before seeding synthetic meetings.")
        if migrations != [(v,) for v in [
            20250916100000, 20250920155811, 20251006000000, 20251010153942, 20251101000000,
            20251105120000, 20251110000000, 20251110000001, 20251223000000, 20251229000000,
        ]]:
            raise ValueError("Run the official v0.5.0 binary to initialize a fresh legacy profile.")
        with closing(sqlite3.connect(database)) as seed:
            old.backup(seed)
    baseline_recordings = root / "original-recordings"
    folder = baseline_recordings / "team" / "meeting-legacy-ko"
    folder.mkdir(parents=True)
    shutil.copyfile(aac, folder / "recording.AAC")
    transcripts = [
        (meeting, meeting + "-t1", "기존 전사 확인 문장", DATE, "화자 1", 0, 2, 2)
        for meeting, _, _ in MEETINGS[:2]
    ]
    long_lines = [
        (f"회의 안건 {n + 1:03d}과 저장된 편집 문장입니다." if n < 119 else "마지막 발화와 결정 사항을 저장했습니다.")
        for n in range(120)
    ]
    transcripts.extend(
        ("meeting-legacy-long", f"long-{n:03d}", text, DATE, "화자 2", n * 2, n * 2 + 2, 2)
        for n, text in enumerate(long_lines)
    )
    transcripts.append(("meeting-legacy-no-audio", "no-audio-t1", "녹음 없이 보존된 전사 문장", DATE, "화자 1", 0, 2, 2))
    notes = [("meeting-legacy-ko", "기존 메모", None), ("meeting-legacy-no-audio", "녹음 없이 보존된 메모", None)]
    summaries = [
        ("meeting-legacy-ko", "completed", SUMMARY),
        ("meeting-legacy-no-audio", "completed",
         json.dumps({"markdown": "녹음 없이 보존된 이전 회의록"}, ensure_ascii=False)),
    ]
    folders = {
        "meeting-legacy-ko": str(folder),
        "meeting-legacy-no-audio": str(baseline_recordings / "team" / "missing-recording"),
    }
    with closing(sqlite3.connect(database)) as db:
        db.executemany(
            "INSERT INTO meetings (id,title,created_at,updated_at,folder_path) VALUES (?,?,?,?,?)",
            [(id, title, created, DATE, folders.get(id))
             for id, title, created in MEETINGS],
        )
        db.executemany(
            "INSERT INTO transcripts (meeting_id,id,transcript,timestamp,speaker,audio_start_time,audio_end_time,duration)"
            " VALUES (?,?,?,?,?,?,?,?)", transcripts,
        )
        db.executemany("INSERT INTO meeting_notes VALUES (?,?,?,?,?)", [(*note, DATE, DATE) for note in notes])
        db.executemany(
            "INSERT INTO summary_processes (meeting_id,status,result,created_at,updated_at) VALUES (?,?,?,?,?)",
            [(*row, DATE, DATE) for row in summaries],
        )
        db.execute(
            "INSERT INTO transcript_chunks (meeting_id,transcript_text,model,model_name,created_at) VALUES (?,?,?,?,?)",
            ("meeting-legacy-ko", "기존 전사 확인 문장", "ollama", "legacy", DATE),
        )
        db.commit()
    if digest(legacy_database) != original_hash:
        raise ValueError("The original legacy database changed.")
    baseline_recordings.rename(root / "copied-recordings")
    expected = {
        "rows": {
            "meetings": MEETINGS, "transcripts": transcripts, "notes": notes, "summaries": summaries,
            "media": {"meeting-legacy-ko": {"recording.AAC": digest(aac)}},
        },
        "longLines": long_lines, "seedSha256": digest(database),
    }
    (root / "expected.json").write_text(json.dumps(expected, ensure_ascii=False), encoding="utf-8")


def main():
    action, target, *arguments = sys.argv[1:]
    directory = Path(target).resolve()
    if action == "prepare":
        write_fixture(directory, Path(arguments[0]).resolve(strict=True), Path(arguments[1]).resolve(strict=True))
    elif action == "compare":
        profile = Path(arguments[0]).resolve()
        actual = read_profile(profile / "meeting_minutes.sqlite", profile)
        expected = json.loads((directory / "expected.json").read_text(encoding="utf-8"))
        source = directory / "copied-profile" / "meeting_minutes.sqlite"
        copied_audio = directory / "copied-recordings" / "team" / "meeting-legacy-ko" / "recording.AAC"
        if digest(source) != expected["seedSha256"] or digest(copied_audio) != expected["rows"]["media"]["meeting-legacy-ko"]["recording.AAC"]:
            raise RuntimeError("The legacy database or audio was modified.")
        if json.loads(json.dumps(actual)) != expected["rows"]:
            raise RuntimeError("Imported meetings, transcripts, notes, summaries or audio differ from the expected snapshot.")
        print(json.dumps({key: len(items) for key, items in actual.items()}))
    else:
        raise ValueError(action)


if __name__ == "__main__":
    main()
