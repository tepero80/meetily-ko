ALTER TABLE meetings ADD COLUMN transcript_ready INTEGER NOT NULL DEFAULT 1 CHECK (transcript_ready IN (0, 1));
