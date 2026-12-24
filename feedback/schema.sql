CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, words TEXT NOT NULL, context TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0);
-- Who sent something lately, as a keyed hash that is dropped after an hour: only to stop floods.
CREATE TABLE IF NOT EXISTS senders (who TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS senders_at ON senders (at);
