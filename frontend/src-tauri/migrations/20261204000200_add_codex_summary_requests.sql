CREATE TABLE codex_summary_requests (
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    PRIMARY KEY (meeting_id, request_id)
);
