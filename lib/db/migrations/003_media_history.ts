export const version = 3
export const name = 'media-file-history'

// A permanent trail of every movie file Marquee has seen in Plex.
// media_files holds the latest known state of each file path (rows are never
// deleted; a file that disappears is marked gone). media_file_events is the
// append-only trail: added, moved, removed, deleted through Marquee.
export const sql = `
CREATE TABLE media_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path_key TEXT NOT NULL UNIQUE,
  file_path TEXT NOT NULL,
  folder_name TEXT,
  top_folder TEXT,
  root TEXT,
  library_titles TEXT,
  title TEXT,
  year INTEGER,
  guid TEXT,
  title_key TEXT,
  rating_key TEXT,
  media_id TEXT,
  file_size INTEGER,
  resolution TEXT,
  duration_ms INTEGER,
  video_codec TEXT,
  audio_codec TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present','gone')),
  gone_at INTEGER,
  gone_reason TEXT
);
CREATE INDEX idx_media_files_title_key ON media_files(title_key);
CREATE INDEX idx_media_files_status ON media_files(status);
CREATE INDEX idx_media_files_guid ON media_files(guid);

CREATE TABLE media_file_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('added','moved','removed','deleted','returned')),
  source TEXT NOT NULL CHECK (source IN ('scan','duplicates','backfill')),
  file_path TEXT NOT NULL,
  previous_path TEXT,
  title TEXT,
  year INTEGER,
  guid TEXT,
  title_key TEXT,
  top_folder TEXT,
  previous_top_folder TEXT,
  file_size INTEGER,
  correlation_id TEXT,
  detail TEXT
);
CREATE INDEX idx_media_file_events_ts ON media_file_events(ts);
CREATE INDEX idx_media_file_events_title_key ON media_file_events(title_key);
CREATE UNIQUE INDEX idx_media_file_events_correlation ON media_file_events(correlation_id)
  WHERE correlation_id IS NOT NULL;

CREATE TABLE media_history_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('running','success','failed','skipped')),
  files_seen INTEGER,
  added INTEGER,
  moved INTEGER,
  removed INTEGER,
  returned INTEGER,
  error_message TEXT
);
`
