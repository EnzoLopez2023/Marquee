import type Database from 'better-sqlite3'
import { Router } from 'express'
import { plexJson } from '../clients/plex.js'
import { canonicalPlexId } from '../domain/media/plexId.js'
import { createMediaHistory } from '../domain/history/mediaHistory.js'
import { collectPlexFiles, splitLibraryPath, type PlexFileRecord } from '../domain/history/plexFiles.js'
import { createVaultSnapshots, localParts } from '../domain/history/vaultSnapshots.js'

// The Vault: a daily snapshot of every movie file in every Plex movie library, plus the
// file history trail. Opening the page never reads Plex; the scheduler (or "Snapshot now")
// does, once per local day. Responses contain NAS file paths, so app.ts gates these
// routes like the duplicates scan.

/** How often the scheduler checks whether today's snapshot is due. */
export const SNAPSHOT_CHECK_INTERVAL_MS = 15 * 60_000
const INCOMPLETE_RETRY_MS = 60 * 60_000

const validTimeZone = (value: string | undefined) => {
  if (!value) return null
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return value } catch { return null }
}
export const VAULT_TIME_ZONE = validTimeZone(process.env.VAULT_TIME_ZONE) ?? 'America/New_York'
const hourEnv = Number(process.env.VAULT_SNAPSHOT_HOUR)
export const VAULT_SNAPSHOT_HOUR = Number.isInteger(hourEnv) && hourEnv >= 0 && hourEnv <= 23 ? hourEnv : 4

async function loadPlexMovieSections() {
  const sections = await plexJson<any>('/library/sections')
  const movieSections: any[] = (sections.MediaContainer?.Directory || [])
    .filter((section: any) => section.type === 'movie')
  const failed: string[] = []
  const results = await Promise.all(movieSections.map(async (section) => {
    const sectionId = canonicalPlexId(String(section.key))
    if (!sectionId) { failed.push(String(section.title || section.key)); return { section, metadata: [] as any[] } }
    try {
      const data = await plexJson<any>(`/library/sections/${sectionId}/all?includeGuids=1`)
      return { section, metadata: (data.MediaContainer?.Metadata || []) as any[] }
    } catch (error) {
      console.error(`Vault scan of Plex section ${section.key} failed:`, error)
      failed.push(String(section.title || section.key))
      return { section, metadata: [] as any[] }
    }
  }))
  return { files: collectPlexFiles(results), complete: failed.length === 0, failed: failed.sort() }
}

const resolutionLabel = (value: string | null) => {
  const resolution = String(value || '').toLowerCase()
  if (resolution === '4k' || resolution === '2160') return '2160p'
  if (resolution === '1080') return '1080p'
  if (resolution === '720') return '720p'
  if (resolution === 'sd' || resolution === '480' || resolution === '576') return '480p'
  return ''
}

/** Rows in the shape the Vault page renders: one per movie folder (or loose file). */
export function buildVaultRows(files: PlexFileRecord[], trails: Map<string, any[]>) {
  const folders = new Map<string, PlexFileRecord[]>()
  for (const file of files) {
    const key = `${file.root}|${file.topFolder}|${file.folderName}`.toLowerCase()
    folders.set(key, [...(folders.get(key) || []), file])
  }
  const movies: any[] = []
  const k4: any[] = []
  for (const copies of folders.values()) {
    copies.sort((left, right) => right.fileSize - left.fileSize)
    const main = copies[0]!
    const bytes = copies.reduce((sum, copy) => sum + copy.fileSize, 0)
    const extension = /\.([a-z0-9]+)$/i.exec(main.filePath)?.[1]?.toLowerCase() || ''
    const row = {
      f: main.root.toLowerCase() === 'movies' ? main.topFolder : main.root.toLowerCase() === '4k' ? '4K' : main.root,
      n: main.folderName,
      t: main.title,
      y: main.year,
      r: resolutionLabel(main.resolution),
      m: (main.contentRating || '').replace(/^[a-z]{2}\//i, ''), // Plex prefixes non-US ratings: gb/15
      b: bytes,
      vb: bytes,
      fc: copies.length,
      vc: copies.length,
      x: extension,
      g: main.genres,
      p: main.summary && main.summary.length > 600 ? `${main.summary.slice(0, 597)}...` : main.summary || '',
      s: main.rating ? Math.round(main.rating * 10) / 10 : null,
      rt: main.durationMs ? Math.round(main.durationMs / 60_000) : null,
      st: main.studio || '',
      d: main.directors.join(', '),
      tl: main.tagline || '',
      mod: main.updatedAt ? new Date(main.updatedAt * 1000).toISOString().slice(0, 10) : '',
      vc2: main.videoCodec ? main.videoCodec.toUpperCase() : '',
      w: main.width,
      h: main.height,
      vbr: main.bitrateKbps ? `${(main.bitrateKbps / 1000).toFixed(1)} Mb/s` : '',
      ac: main.audioCodec || '',
      ach: main.audioChannels,
      path: main.filePath,
      lib: main.libraryTitles,
      tk: main.titleKey,
      trail: (trails.get(main.titleKey) || []).slice(0, 25),
    }
    if (main.root.toLowerCase() === '4k') k4.push(row)
    else movies.push(row)
  }
  return { movies, k4 }
}

export function createVaultRouter(db: Database.Database, options: { timeZone?: string; snapshotHour?: number } = {}) {
  const router = Router()
  const history = createMediaHistory(db)
  const timeZone = options.timeZone ?? VAULT_TIME_ZONE
  const snapshotHour = options.snapshotHour ?? VAULT_SNAPSHOT_HOUR
  const snapshots = createVaultSnapshots(db, { timeZone })
  try {
    const seeded = snapshots.backfillFromHistory()
    if (seeded) console.log(`Vault: seeded ${seeded} past day(s) of folder history from the file trail`)
  } catch (error) {
    console.error('Vault history backfill failed:', error)
  }
  let inFlight: Promise<{ day: string; stored: boolean }> | null = null
  let lastAttemptAt = 0

  /** Read every Plex movie library once, record the file history, and store it as today's snapshot. */
  const takeSnapshot = (source: 'scheduled' | 'manual', takenAt?: number) => {
    if (inFlight) return inFlight
    lastAttemptAt = Date.now()
    inFlight = (async () => {
      const { files, complete, failed } = await loadPlexMovieSections()
      const run = history.recordSnapshot(files, { complete })
      const { movies, k4 } = buildVaultRows(files, new Map())
      const missing = history.missingTitles().map((row) => {
        const last = row.last || {}
        const folder = String(last.top_folder || (last.file_path ? splitLibraryPath(String(last.file_path)).topFolder : ''))
        return {
          f: folder || 'Unknown',
          n: last.file_path ? splitLibraryPath(String(last.file_path)).folderName || row.title : row.title,
          t: row.title,
          y: row.year,
          r: '', m: '', b: 0, vb: 0, fc: 0, vc: 0, x: '', g: [], p: '', s: null, rt: null, st: '', d: '', tl: '',
          mod: new Date(row.last_ts).toISOString().slice(0, 10),
          path: last.file_path || null,
          gone: { at: row.last_ts, event: last.event || null },
          tk: row.title_key,
        }
      })
      return snapshots.save({
        takenAt: takenAt ?? Date.now(), source, complete, failedLibraries: failed, historyRunId: run.runId,
        payload: { movies, k4, missing },
      })
    })().finally(() => { inFlight = null })
    return inFlight
  }

  /** Scheduler tick: take today's snapshot once the snapshot hour has passed, retrying an incomplete one hourly. */
  const snapshotIfDue = (at?: number) => {
    const now = at ?? Date.now()
    const { day, hour } = localParts(now, timeZone)
    if (hour < snapshotHour) return null
    const existing = snapshots.days().find((row) => row.day === day)
    if (existing?.complete && existing.source !== 'backfill') return null
    if (existing && now - lastAttemptAt < INCOMPLETE_RETRY_MS) return null
    return takeSnapshot('scheduled', at)
  }

  const withTrails = (rows: any[], trails: Map<string, any[]>) =>
    rows.map(({ tk, ...row }) => ({ ...row, trail: (trails.get(tk) || []).slice(0, 25) }))

  router.get('/api/vault/library', (req, res) => {
    try {
      const days = snapshots.days()
      const requested = typeof req.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.day) ? req.query.day : null
      const day = requested && days.some((row) => row.day === requested && row.hasPayload) ? requested : snapshots.latestDay()
      const base = {
        timeZone, snapshotHour, generatedAt: Date.now(),
        days: days.filter((row) => row.hasPayload).map(({ day, takenAt, source, complete }) => ({ day, takenAt, source, complete })),
        series: snapshots.series(),
      }
      if (!day) {
        res.json({ ...base, empty: true, taking: !!inFlight })
        return
      }
      const snapshot = snapshots.get(day)!
      const payload = snapshot.payload!
      const titleKeys = [...payload.movies, ...payload.k4, ...payload.missing].map((row) => row.tk).filter(Boolean)
      const trails = history.trailsFor([...new Set(titleKeys)])
      res.json({
        ...base,
        empty: false,
        taking: !!inFlight,
        day,
        scannedAt: snapshot.takenAt,
        source: snapshot.source,
        complete: snapshot.complete,
        failedLibraries: snapshot.failedLibraries,
        changes: snapshots.changes(day),
        movies: withTrails(payload.movies, trails),
        k4: withTrails(payload.k4, trails),
        missing: withTrails(payload.missing, trails),
      })
    } catch (error) {
      console.error('Vault library failed:', error)
      res.status(500).json({ error: 'Failed to load the Vault snapshot' })
    }
  })

  const snapshotNow = async (_req: any, res: any) => {
    try {
      const result = await takeSnapshot('manual')
      res.json({ ...result, lastRun: history.lastRun() || null })
    } catch (error) {
      console.error('Vault snapshot failed:', error)
      res.status(502).json({ error: 'Failed to read the Plex libraries for a snapshot' })
    }
  }
  router.post('/api/vault/snapshot', snapshotNow)
  router.post('/api/history/snapshot', snapshotNow)

  router.get('/api/history/events', (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500)
    const offset = Math.max(Number(req.query.offset) || 0, 0)
    const search = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : undefined
    res.json({ ...history.events(limit, offset, search), lastRun: history.lastRun() || null })
  })

  return { router, takeSnapshot, snapshotIfDue, history, snapshots }
}
