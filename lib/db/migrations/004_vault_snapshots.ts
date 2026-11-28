export const version = 4
export const name = 'vault-daily-snapshots'

// The Vault is a daily snapshot of every Plex movie library, not a live read.
// vault_snapshots holds one row per local day (a manual snapshot replaces that day's);
// payload is the gzip'd page data and is kept only for recent days.
// vault_folder_stats keeps per-folder counts and sizes for every day, forever,
// for the history charts and the day-over-day change view.
export const sql = `
CREATE TABLE vault_snapshots (
  day TEXT PRIMARY KEY,
  taken_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('scheduled','manual','backfill')),
  complete INTEGER NOT NULL CHECK (complete IN (0,1)),
  failed_libraries TEXT,
  history_run_id INTEGER,
  titles INTEGER NOT NULL,
  files INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  payload BLOB
);
CREATE INDEX idx_vault_snapshots_taken_at ON vault_snapshots(taken_at);

CREATE TABLE vault_folder_stats (
  day TEXT NOT NULL REFERENCES vault_snapshots(day) ON DELETE CASCADE,
  folder TEXT NOT NULL,
  titles INTEGER NOT NULL,
  files INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (day, folder)
);
`
