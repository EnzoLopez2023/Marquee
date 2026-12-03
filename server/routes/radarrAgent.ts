import type Database from 'better-sqlite3'
import { Router } from 'express'
import { normalizeAgentRun, runCounts, RUN_ID, type AgentRun } from '../domain/radarr/agentRun.js'

const RUN_RETENTION_MS = 400 * 24 * 60 * 60 * 1000
const RUN_LIST_LIMIT = 120
// The agent runs every few days; flag the state as stale once two runs have been missed.
const DEFAULT_INTERVAL_DAYS = 3

export function createRadarrAgentRouter(db: Database.Database) {
  const router = Router()
  const insertRun = db.prepare(`
    INSERT OR IGNORE INTO radarr_agent_runs(
      run_id, started_at, finished_at, received_at, mode,
      candidates, picked, added, failed, error, payload
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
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

  const ingest = db.transaction((run: AgentRun, now: number) => {
    const counts = runCounts(run)
    const { radarr, ...report } = run
    const stored = insertRun.run(
      run.runId, run.startedAt, run.finishedAt, now, run.mode,
      counts.candidates, counts.picked, counts.added, counts.failed,
      run.error || null, JSON.stringify(report),
    ).changes > 0
    if (stored) {
      upsertState.run(run.runId, radarr.observedAt, now, JSON.stringify({ ...radarr, schedule: run.schedule }))
      prune.run(now - RUN_RETENTION_MS)
    }
    return stored
  })

  router.get('/api/radarr-agent/agent-check', (_req, res) => res.json({ ok: true }))

  router.post('/api/radarr-agent/ingest', (req, res) => {
    try {
      const run = normalizeAgentRun(req.body)
      const now = Date.now()
      if (run.finishedAt > now + 86_400_000 || run.finishedAt < now - 30 * 86_400_000) {
        return res.status(400).json({ error: 'Run timestamp is outside the accepted window' })
      }
      const stored = ingest(run, now)
      return res.json({ ok: true, duplicate: !stored, run_id: run.runId, received_at: now })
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
    `).all(RUN_LIST_LIMIT)
    const row = db.prepare(
      'SELECT run_id, observed_at, received_at, payload FROM radarr_agent_state WHERE id = 1',
    ).get() as { run_id: string; observed_at: number; received_at: number; payload: string } | undefined
    if (!row) return res.json({ ok: true, present: false, runs })
    const state = JSON.parse(row.payload)
    const intervalDays = Number(state.schedule?.intervalDays) || DEFAULT_INTERVAL_DAYS
    const ageMs = Math.max(0, Date.now() - row.received_at)
    return res.json({
      ok: true,
      present: true,
      runId: row.run_id,
      observedAt: row.observed_at,
      receivedAt: row.received_at,
      stale: ageMs > (intervalDays * 2 + 1) * 86_400_000,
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
