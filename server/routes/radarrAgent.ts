import type Database from 'better-sqlite3'
import { Router } from 'express'
import {
  normalizeAgentRun,
  normalizeAgentStatus,
  runCounts,
  RUN_ID,
  type AgentRun,
  type Downloads,
  type RadarrState,
  type SandboxInfo,
  type TrailEvent,
  type Schedule,
} from '../domain/radarr/agentRun.js'

const RUN_RETENTION_MS = 400 * 24 * 60 * 60 * 1000
const RUN_LIST_LIMIT = 120
// The agent runs every few days; flag the runs as stale once two runs have been missed.
const DEFAULT_INTERVAL_DAYS = 3
// Status updates come every 15 minutes while the agent PC is on.
const STATUS_STALE_MS = 60 * 60 * 1000
// Movies the Sandbox processor moved out of Sandbox, newest first.
const SANDBOX_MOVE_HISTORY = 50
// The trail: the newest events across all movies.
const SANDBOX_TRAIL_HISTORY = 1_000

interface SandboxMove { radarrId: number | null; title: string; dest: string; at: number }

interface StoredState extends RadarrState {
  schedule: Schedule
  downloads: Downloads | null
  sandbox: SandboxInfo | null
  sandboxMoves: SandboxMove[]
  sandboxTrail: TrailEvent[]
}

export function createRadarrAgentRouter(db: Database.Database) {
  const router = Router()
  const insertRun = db.prepare(`
    INSERT OR IGNORE INTO radarr_agent_runs(
      run_id, started_at, finished_at, received_at, mode,
      candidates, picked, added, failed, error, payload
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const readState = db.prepare(
    'SELECT run_id, observed_at, received_at, payload FROM radarr_agent_state WHERE id = 1',
  )
  const upsertState = db.prepare(`
    INSERT INTO radarr_agent_state(id, run_id, observed_at, received_at, payload)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      run_id = excluded.run_id,
      observed_at = excluded.observed_at,
      received_at = excluded.received_at,
      payload = excluded.payload
    WHERE excluded.observed_at >= radarr_agent_state.observed_at
  `)
  const prune = db.prepare('DELETE FROM radarr_agent_runs WHERE started_at < ?')

  const previousState = () => {
    const row = readState.get() as { run_id: string; payload: string } | undefined
    return row ? { runId: row.run_id, state: JSON.parse(row.payload) as StoredState } : null
  }

  /** Newer Radarr state wins, but counts a status update can't know (list feed sizes) carry over. */
  const saveState = (
    runId: string,
    radarr: RadarrState,
    schedule: Schedule,
    downloads: Downloads | null,
    sandbox: SandboxInfo | null,
    now: number,
  ) => {
    const previous = previousState()?.state
    const feed = new Map((previous?.importLists ?? []).map((list) => [list.id, list.feedCount]))
    // A moved movie leaves Sandbox on the next pass, so keep the moves as history.
    const moves: SandboxMove[] = [
      ...(sandbox?.items ?? [])
        .filter((item) => item.step === 'moved')
        .map((item) => ({ radarrId: item.radarrId, title: item.title, dest: item.dest, at: sandbox!.observedAt })),
      ...(previous?.sandboxMoves ?? []),
    ]
    const seen = new Set<string>()
    const sandboxMoves = moves.filter((move) => {
      const key = `${move.radarrId ?? move.title}|${move.dest}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, SANDBOX_MOVE_HISTORY)
    // Each pass sends only what happened since the last one; keep a running trail, newest first.
    const trailSeen = new Set<string>()
    const sandboxTrail = [...(sandbox?.trail ?? []), ...(previous?.sandboxTrail ?? [])]
      .filter((e) => {
        const key = `${e.at}|${e.radarrId ?? e.title}|${e.event}|${e.detail}`
        if (trailSeen.has(key)) return false
        trailSeen.add(key)
        return true
      })
      .sort((a, b) => b.at - a.at)
      .slice(0, SANDBOX_TRAIL_HISTORY)
    const state: StoredState = {
      ...radarr,
      importLists: radarr.importLists.map((list) => ({
        ...list,
        feedCount: list.feedCount ?? feed.get(list.id) ?? null,
      })),
      schedule,
      downloads: downloads ?? previous?.downloads ?? null,
      sandbox: sandbox ? { ...sandbox, trail: [] } : previous?.sandbox ?? null,
      sandboxMoves,
      sandboxTrail,
    }
    upsertState.run(runId, radarr.observedAt, now, JSON.stringify(state))
  }

  const ingest = db.transaction((run: AgentRun, now: number) => {
    const counts = runCounts(run)
    const { radarr, downloads, sandbox, ...report } = run
    const stored = insertRun.run(
      run.runId, run.startedAt, run.finishedAt, now, run.mode,
      counts.candidates, counts.picked, counts.added, counts.failed,
      run.error || null, JSON.stringify(report),
    ).changes > 0
    if (stored) {
      saveState(run.runId, radarr, run.schedule, downloads, sandbox, now)
      prune.run(now - RUN_RETENTION_MS)
    }
    return stored
  })

  const inWindow = (at: number, now: number, maxAgeDays: number) =>
    at <= now + 86_400_000 && at >= now - maxAgeDays * 86_400_000

  router.get('/api/radarr-agent/agent-check', (_req, res) => res.json({ ok: true }))

  router.post('/api/radarr-agent/ingest', (req, res) => {
    try {
      const run = normalizeAgentRun(req.body)
      const now = Date.now()
      if (!inWindow(run.finishedAt, now, 30)) {
        return res.status(400).json({ error: 'Run timestamp is outside the accepted window' })
      }
      const stored = ingest(run, now)
      return res.json({ ok: true, duplicate: !stored, run_id: run.runId, received_at: now })
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : String(error) })
    }
  })

  router.post('/api/radarr-agent/status', (req, res) => {
    try {
      const status = normalizeAgentStatus(req.body)
      const now = Date.now()
      if (!inWindow(status.observedAt, now, 1)) {
        return res.status(400).json({ error: 'Status timestamp is outside the accepted window' })
      }
      db.transaction(() => {
        saveState(previousState()?.runId ?? 'status', status.radarr, status.schedule, status.downloads, status.sandbox, now)
      })()
      return res.json({ ok: true, received_at: now })
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : String(error) })
    }
  })

  router.get('/api/radarr-agent/overview', (_req, res) => {
    res.set('Cache-Control', 'no-store')
    const runs = db.prepare(`
      SELECT run_id AS runId, started_at AS startedAt, finished_at AS finishedAt,
             received_at AS receivedAt, mode, candidates, picked, added, failed, error
      FROM radarr_agent_runs ORDER BY started_at DESC LIMIT ?
    `).all(RUN_LIST_LIMIT) as Array<{ receivedAt: number }>
    const row = readState.get() as
      { run_id: string; observed_at: number; received_at: number; payload: string } | undefined
    if (!row) return res.json({ ok: true, present: false, runs })
    const state = JSON.parse(row.payload) as StoredState
    const now = Date.now()
    const intervalDays = Number(state.schedule?.intervalDays) || DEFAULT_INTERVAL_DAYS
    const lastRunAt = runs[0]?.receivedAt
    return res.json({
      ok: true,
      present: true,
      runId: row.run_id,
      observedAt: row.observed_at,
      receivedAt: row.received_at,
      // Runs missing: more than two intervals since the last run report.
      stale: lastRunAt != null && now - lastRunAt > (intervalDays * 2 + 1) * 86_400_000,
      // Live status missing: no Radarr/qBittorrent update in the last hour.
      statusStale: now - row.received_at > STATUS_STALE_MS,
      state,
      runs,
    })
  })

  router.get('/api/radarr-agent/runs/:runId', (req, res) => {
    const runId = String(req.params.runId)
    if (!RUN_ID.test(runId)) return res.status(400).json({ error: 'Invalid run id' })
    const row = db.prepare(
      'SELECT received_at, payload FROM radarr_agent_runs WHERE run_id = ?',
    ).get(runId) as { received_at: number; payload: string } | undefined
    if (!row) return res.status(404).json({ error: 'Run not found' })
    return res.json({ ok: true, receivedAt: row.received_at, run: JSON.parse(row.payload) })
  })

  return router
}
