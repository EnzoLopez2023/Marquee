export const version = 5
export const name = 'radarr-upcoming-agent'

// The upcoming-movie agent runs on a LAN machine, reads Radarr, adds Tier 1/Tier 2/Favorites
// picks, and posts each run here (Azure cannot reach Radarr directly).
// radarr_agent_runs keeps one row per run: counts for the list view, the full report as JSON.
// radarr_agent_state holds Radarr's state as of the newest run: the movies the agent added
// and the import lists, so the page can show what each one is doing now.
export const sql = `
CREATE TABLE radarr_agent_runs (
  run_id TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('dry-run','live')),
  candidates INTEGER NOT NULL,
  picked INTEGER NOT NULL,
  added INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  error TEXT,
  payload TEXT NOT NULL
);
CREATE INDEX idx_radarr_agent_runs_started_at ON radarr_agent_runs(started_at);

CREATE TABLE radarr_agent_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  run_id TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  payload TEXT NOT NULL
);
`
