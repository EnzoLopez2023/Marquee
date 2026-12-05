import express from 'express'
import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.RADARR_AGENT_TOKEN = 'radarr-test-token'
})

import { requireRadarrAgent } from '../../server/auth/serviceTokens.js'
import { normalizeAgentRun } from '../../server/domain/radarr/agentRun.js'
import { createRadarrAgentRouter } from '../../server/routes/radarrAgent.js'
import { temporaryDatabase, withServer } from '../helpers.js'

const run = (overrides: Record<string, unknown> = {}) => ({
  schema: 1,
  run_id: '2026-12-03T14-00-00Z-live',
  mode: 'live',
  started_at: Date.now() - 60_000,
  finished_at: Date.now(),
  settings: { window_from: '2026-10-19', window_to: '2027-06-01', min_score: 30, max_adds: 15, quality_profile: 'HD-1080p', minimum_availability: 'released', tag: 'auto-upcoming' },
  sources: { discover: 20, franchise: 69, lookup_failures: 1 },
  schedule: { next_run: '2026-12-05T11:00:00Z', last_result: '0', interval_days: 3 },
  candidates: [
    { tmdb_id: 1, title: 'Dune: Part Three', year: 2026, release: '2026-12-15', studio: 'Legendary Pictures', genres: ['Science Fiction'], popularity: 72.6, franchise: 'Dune Collection', score: 105, dest: 'favorites', decision: 'ADDED', why: 'franchise', radarr_id: 18551 },
    { tmdb_id: 2, title: 'Violent Night 2', year: 2026, release: '2026-12-02', score: 27, dest: 'tier1', decision: 'below threshold', why: 'buzz +17' },
    { tmdb_id: 3, title: 'Nothing', decision: 'skip', why: 'no release date yet', dest: 'C:\\evil' },
  ],
  radarr: {
    observed_at: Date.now(),
    tracked: [{ radarr_id: 18551, tmdb_id: 1, title: 'Dune: Part Three', year: 2026, folder: "_Nino's Favorites", status: 'announced', monitored: true, has_file: false, in_cinemas: '2026-12-15T00:00:00Z' }],
    import_lists: [
      { id: 12, name: 'Agent - TMDb Upcoming (feed only)', type: 'TMDb Popular', list_type: 'Upcoming', enabled: true, auto_add: false, folder: 'Z:\\Movies\\__Tier2', feed_count: 3 },
    ],
    list_sync_level: 'disabled',
  },
  downloads: {
    observed_at: Date.now(), configured: true, connection_status: 'connected', dl_speed: 0, up_speed: 7418,
    torrents: [{
      name: 'The Mosquito Bowl 2026 1080p WEB-DL', category: 'radarr', state: 'uploading', progress: 100,
      size_bytes: 2131170918, left_bytes: 0, eta_seconds: null, ratio: 0.004, added_at: '2026-12-03T16:04:56Z',
      movie: 'The Mosquito Bowl (2026)', agent_pick: true,
      hash: '6C8602D76BDDAC5F0A940808E6A98A5592ECB882', save_path: 'D:\\Torrents\\radarr',
    }],
  },
  sandbox: {
    observed_at: Date.now(),
    items: [
      { radarr_id: 19134, title: 'Phantom of the Opera (1943)', dest: 'trash', step: 'sent to TMM', note: '' },
      { radarr_id: 19200, title: 'Odd One (2026)', dest: 'C:\\evil', step: 'hacked', note: "Error: 'Z:\\Sandbox\\Odd One (2026)' already exists in trash" },
    ],
    trail: [
      { at: '2026-12-05T09:04:37Z', radarr_id: 16754, title: 'Dominique (2024)', event: 'imported', detail: 'straight to its folder, not through Sandbox: Movies\\__Tier Trash\\Dominique (2024)' },
      { at: '2026-12-05T13:08:00Z', radarr_id: 16754, title: 'Dominique (2024)', event: 'verified', detail: 'in Radarr at Z:\\Movies\\__Tier Trash\\Dominique (2024), file on disk' },
      { at: '2026-12-05T13:08:00Z', radarr_id: 16754, title: 'Dominique (2024)', event: 'deleted everything' },
      { at: 'not a date', radarr_id: 16754, title: 'Dominique (2024)', event: 'grabbed' },
    ],
  },
  api_key: 'should-never-be-stored',
  ...overrides,
})

describe('Radarr agent run normalization', () => {
  it('keeps known fields, drops paths and unknown keys', () => {
    const normalized = normalizeAgentRun(run())
    const json = JSON.stringify(normalized)
    expect(json).not.toContain('should-never-be-stored')
    expect(json).not.toContain('Z:')
    expect(json).not.toContain('evil')
    expect(normalized.radarr.importLists[0]?.folder).toBe('')
    expect(normalized.radarr.tracked[0]?.folder).toBe("_Nino's Favorites")
    expect(normalized.radarr.tracked[0]?.inCinemas).toBe('2026-12-15')
    expect(normalized.candidates[2]?.dest).toBe('')
    expect(normalized.downloads?.torrents[0]).toMatchObject({ movie: 'The Mosquito Bowl (2026)', agentPick: true, etaSeconds: null })
    expect(json).not.toContain('6C8602D7')
    expect(json).not.toContain('Torrents')
  })

  it('keeps Sandbox steps but not paths or unknown steps', () => {
    const normalized = normalizeAgentRun(run())
    expect(normalized.sandbox?.items[0]).toMatchObject({ radarrId: 19134, dest: 'trash', step: 'sent to TMM' })
    expect(normalized.sandbox?.items[1]).toMatchObject({ dest: '', step: 'error' })
    expect(normalized.sandbox?.items[1]?.note).toBe("Error: '…' already exists in trash")
    expect(JSON.stringify(normalized.sandbox)).not.toContain('Sandbox\\')
  })

  it('keeps known trail events with short paths, drops full paths and unknown events', () => {
    const trail = normalizeAgentRun(run()).sandbox?.trail ?? []
    expect(trail.map((e) => e.event)).toEqual(['imported', 'verified'])
    expect(trail[0]?.detail).toContain('Movies\\__Tier Trash\\Dominique (2024)')
    expect(trail[1]?.detail).not.toContain('Z:')
  })

  it('keeps missing numbers empty instead of zero', () => {
    const normalized = normalizeAgentRun(run())
    expect(normalized.candidates[1]?.radarrId).toBeNull()
    expect(normalized.radarr.tracked[0]?.sizeBytes).toBeNull()
    expect(normalized.radarr.tracked[0]?.radarrId).toBe(18551)
  })

  it('rejects bad schema, run id, or mode', () => {
    expect(() => normalizeAgentRun(run({ schema: 2 }))).toThrow()
    expect(() => normalizeAgentRun(run({ run_id: '../x' }))).toThrow()
    expect(() => normalizeAgentRun(run({ mode: 'sometimes' }))).toThrow()
  })
})

describe('Radarr agent ingest', () => {
  it('authenticates, stores each run once, and serves overview and run detail', async () => {
    const handle = temporaryDatabase()
    const app = express()
      .use(['/api/radarr-agent/agent-check', '/api/radarr-agent/ingest', '/api/radarr-agent/status'], requireRadarrAgent)
      .use(express.json({ limit: '8mb' }))
      .use(createRadarrAgentRouter(handle.db))
    try {
      await withServer(app, async (url) => {
        const send = (body: unknown, token = 'radarr-test-token', path = 'ingest') => fetch(`${url}/api/radarr-agent/${path}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        expect((await send(run(), 'wrong')).status).toBe(401)
        const first = await send(run())
        expect(first.status).toBe(200)
        expect((await first.json() as { duplicate: boolean }).duplicate).toBe(false)
        expect((await (await send(run())).json() as { duplicate: boolean }).duplicate).toBe(true)
        expect((await send(run({ finished_at: Date.now() - 90 * 86_400_000 }))).status).toBe(400)

        const overview = await (await fetch(`${url}/api/radarr-agent/overview`)).json() as any
        expect(overview.present).toBe(true)
        expect(overview.stale).toBe(false)
        expect(overview.runs).toHaveLength(1)
        expect(overview.runs[0]).toMatchObject({ mode: 'live', candidates: 3, picked: 1, added: 1, failed: 0 })
        expect(overview.state.tracked[0].title).toBe('Dune: Part Three')
        expect(overview.state.importLists[0].autoAdd).toBe(false)
        expect(overview.state.schedule.intervalDays).toBe(3)

        const detail = await fetch(`${url}/api/radarr-agent/runs/${encodeURIComponent('2026-12-03T14-00-00Z-live')}`)
        const body = await detail.json() as any
        expect(body.run.candidates).toHaveLength(3)
        expect(body.run.radarr).toBeUndefined()
        expect((await fetch(`${url}/api/radarr-agent/runs/missing`)).status).toBe(404)
        expect(overview.statusStale).toBe(false)
        expect(overview.state.downloads.torrents[0].movie).toBe('The Mosquito Bowl (2026)')

        // A status-only update refreshes Radarr and qBittorrent without adding a run,
        // and keeps the list feed count it can't know.
        const status = {
          schema: 1,
          observed_at: Date.now() + 1_000,
          schedule: { next_run: '2026-12-05T11:00:00Z', interval_days: 3 },
          radarr: {
            tracked: [{ radarr_id: 18551, title: 'Dune: Part Three', year: 2026, has_file: false, queue: { status: 'downloading', progress: 42.5, time_left: '00:10:00' } }],
            import_lists: [{ id: 12, name: 'Agent - TMDb Upcoming (feed only)', feed_count: null }],
            list_sync_level: 'disabled',
          },
          downloads: { configured: true, connection_status: 'connected', torrents: [] },
          sandbox: { items: [{ radarr_id: 19134, title: 'Phantom of the Opera (1943)', dest: 'trash', step: 'moved' }] },
        }
        expect((await send(status, 'wrong', 'status')).status).toBe(401)
        expect((await send({ ...status, radarr: undefined }, undefined, 'status')).status).toBe(400)
        expect((await send(status, undefined, 'status')).status).toBe(200)
        const after = await (await fetch(`${url}/api/radarr-agent/overview`)).json() as any
        expect(after.runs).toHaveLength(1)
        expect(after.runId).toBe('2026-12-03T14-00-00Z-live')
        expect(after.state.tracked[0].queue.progress).toBe(42.5)
        expect(after.state.importLists[0].feedCount).toBe(3)
        expect(after.state.downloads.torrents).toHaveLength(0)
        expect(after.state.sandbox.items[0].step).toBe('moved')
        expect(after.state.sandboxMoves).toEqual([expect.objectContaining({ radarrId: 19134, dest: 'trash' })])

        // The next pass no longer sees the movie in Sandbox, but the move stays in the history.
        expect((await send({ ...status, observed_at: Date.now() + 2_000, sandbox: { items: [] } }, undefined, 'status')).status).toBe(200)
        const later = await (await fetch(`${url}/api/radarr-agent/overview`)).json() as any
        expect(later.state.sandbox.items).toHaveLength(0)
        expect(later.state.sandboxMoves).toHaveLength(1)
        // The trail builds up across passes, newest first, without repeats, and isn't stored twice.
        expect(later.state.sandboxTrail.map((e: any) => e.event)).toEqual(['verified', 'imported'])
        expect(later.state.sandbox.trail).toEqual([])
        const nextTrail = { at: Date.now(), radarr_id: 19134, title: 'Phantom of the Opera (1943)', event: 'removed from qBittorrent', detail: '' }
        expect((await send({ ...status, observed_at: Date.now() + 3_000, sandbox: { items: [], trail: [nextTrail] } }, undefined, 'status')).status).toBe(200)
        expect((await send({ ...status, observed_at: Date.now() + 4_000, sandbox: { items: [], trail: [nextTrail] } }, undefined, 'status')).status).toBe(200)
        const last = await (await fetch(`${url}/api/radarr-agent/overview`)).json() as any
        expect(last.state.sandboxTrail.map((e: any) => e.event)).toEqual(['removed from qBittorrent', 'verified', 'imported'])
      })
    } finally {
      handle.cleanup()
    }
  })

  it('reports an empty state before the first run', async () => {
    const handle = temporaryDatabase()
    const app = express().use(createRadarrAgentRouter(handle.db))
    try {
      await withServer(app, async (url) => {
        const overview = await (await fetch(`${url}/api/radarr-agent/overview`)).json() as any
        expect(overview).toMatchObject({ ok: true, present: false, runs: [] })
      })
    } finally {
      handle.cleanup()
    }
  })
})
