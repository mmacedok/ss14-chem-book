CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, words TEXT NOT NULL, context TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0);
-- Who sent something lately, as a keyed hash that is dropped after an hour: only to stop floods.
CREATE TABLE IF NOT EXISTS senders (who TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS senders_at ON senders (at);

CREATE TABLE IF NOT EXISTS builds (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'plumbing',
    at INTEGER NOT NULL,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    parent_id TEXT,
    parent_title TEXT,
    encoded TEXT NOT NULL,
    summary TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS builds_at ON builds (at DESC);
CREATE INDEX IF NOT EXISTS builds_kind_at ON builds (kind, at DESC);
