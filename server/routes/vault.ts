import type Database from 'better-sqlite3'
import { Router } from 'express'
import { plexJson } from '../clients/plex.js'
import { canonicalPlexId } from '../domain/media/plexId.js'
import { createMediaHistory } from '../domain/history/mediaHistory.js'
import { collectPlexFiles, splitLibraryPath, type PlexFileRecord } from '../domain/history/plexFiles.js'

// The Vault: every movie file in every Plex movie library, plus the file history trail.
// Responses contain NAS file paths, so app.ts gates these routes like the duplicates scan.

const SNAPSHOT_MIN_INTERVAL_MS = 10 * 60_000
export const SCHEDULED_SNAPSHOT_INTERVAL_MS = 6 * 60 * 60_000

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
      trail: (trails.get(main.titleKey) || []).slice(0, 25),
    }
    if (main.root.toLowerCase() === '4k') k4.push(row)
    else movies.push(row)
  }
  return { movies, k4 }
}

export function createVaultRouter(db: Database.Database) {
  const router = Router()
  const history = createMediaHistory(db)
  type ScanResult = { at: number; files: PlexFileRecord[]; complete: boolean; failed: string[]; snapshot: any }
  let inFlight: Promise<ScanResult> | null = null
  let cached: ScanResult | null = null

  const scan = (force = false) => {
    if (!force && cached && Date.now() - cached.at < SNAPSHOT_MIN_INTERVAL_MS) return Promise.resolve(cached)
    if (inFlight) return inFlight
    inFlight = (async () => {
      const { files, complete, failed } = await loadPlexMovieSections()
      const snapshot = history.recordSnapshot(files, { complete })
      cached = { at: Date.now(), files, complete, failed, snapshot }
      return cached
    })().finally(() => { inFlight = null })
    return inFlight
  }

  router.get('/api/vault/library', async (req, res) => {
    try {
      const result = await scan(req.query.refresh === '1')
      const titleKeys = [...new Set(result.files.map((file) => file.titleKey))]
      const missing = history.missingTitles()
      const trails = history.trailsFor([...titleKeys, ...missing.map((row) => row.title_key)])
      const { movies, k4 } = buildVaultRows(result.files, trails)
      const missingRows = missing.map((row) => {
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
          trail: (trails.get(row.title_key) || []).slice(0, 25),
        }
      })
      res.json({
        generatedAt: Date.now(),
        scannedAt: result.at,
        complete: result.complete,
        failedLibraries: result.failed,
        snapshot: result.snapshot,
        movies,
        k4,
        missing: missingRows,
      })
    } catch (error) {
      console.error('Vault library failed:', error)
      res.status(502).json({ error: 'Failed to build the Vault from Plex' })
    }
  })

  router.get('/api/history/events', (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500)
    const offset = Math.max(Number(req.query.offset) || 0, 0)
    const search = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : undefined
    res.json({ ...history.events(limit, offset, search), lastRun: history.lastRun() || null })
  })

  router.post('/api/history/snapshot', async (_req, res) => {
    try {
      const result = await scan(true)
      res.json({ scannedAt: result.at, complete: result.complete, snapshot: result.snapshot })
    } catch (error) {
      console.error('History snapshot failed:', error)
      res.status(502).json({ error: 'Failed to record a history snapshot from Plex' })
    }
  })

  return { router, scan, history }
}
