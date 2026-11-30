import { gunzipSync, gzipSync } from 'node:zlib'
import type Database from 'better-sqlite3'
import { isUntrackedPath, splitLibraryPath, UNTRACKED_ROOTS } from './plexFiles.js'

// Daily Vault snapshots: the page data for recent days, folder counts and sizes for every
// day, and the file events between two snapshots ("Tier 2 -1, Nino's Favorites +1: Heat moved").

/** Full page data is kept for this many most recent days; folder stats are kept forever. */
export const PAYLOAD_DAYS = 14

export interface VaultPayload { movies: any[]; k4: any[]; missing: any[] }
export interface FolderStat { titles: number; files: number; bytes: number }

/** The Vault folder a file belongs to: the top folder under P:\Movies, "4K", or the drive. */
export function vaultFolderOf(filePath: string | null | undefined) {
  if (!filePath) return 'Unknown'
  const { root, topFolder } = splitLibraryPath(String(filePath))
  if (root.toLowerCase() === 'movies') return topFolder
  if (root.toLowerCase() === '4k') return '4K'
  return root || 'Unknown'
}

/** The calendar day and hour of a timestamp in the given IANA time zone. */
export function localParts(ts: number, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ts)).map((part) => [part.type, part.value]))
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) }
}

export function folderStatsOf(payload: Pick<VaultPayload, 'movies' | 'k4'>) {
  const stats = new Map<string, FolderStat>()
  for (const row of [...payload.movies, ...payload.k4]) {
    const stat = stats.get(row.f) || { titles: 0, files: 0, bytes: 0 }
    stat.titles++
    stat.files += Number(row.fc) || 0
    stat.bytes += Number(row.b) || 0
    stats.set(row.f, stat)
  }
  return stats
}

const untrackedFolder = (folder: string) => UNTRACKED_ROOTS.has(String(folder).toLowerCase())

export function createVaultSnapshots(db: Database.Database, options: { timeZone: string }) {
  const { timeZone } = options
  const byDay = db.prepare(`SELECT * FROM vault_snapshots WHERE day = ?`)
  const deleteStats = db.prepare(`DELETE FROM vault_folder_stats WHERE day = ?`)
  const deleteSnapshot = db.prepare(`DELETE FROM vault_snapshots WHERE day = ?`)
  const insertSnapshot = db.prepare(`
    INSERT INTO vault_snapshots (day, taken_at, source, complete, failed_libraries, history_run_id, titles, files, bytes, payload)
    VALUES (@day, @taken_at, @source, @complete, @failed_libraries, @history_run_id, @titles, @files, @bytes, @payload)
  `)
  const insertStat = db.prepare(`
    INSERT INTO vault_folder_stats (day, folder, titles, files, bytes) VALUES (?, ?, ?, ?, ?)
  `)
  const pruneOldPayloads = db.prepare(`
    UPDATE vault_snapshots SET payload = NULL
    WHERE payload IS NOT NULL AND day NOT IN (
      SELECT day FROM vault_snapshots WHERE payload IS NOT NULL ORDER BY day DESC LIMIT ${PAYLOAD_DAYS}
    )
  `)
  const listDays = db.prepare(`
    SELECT day, taken_at, source, complete, titles, files, bytes, payload IS NOT NULL AS has_payload
    FROM vault_snapshots ORDER BY day DESC
  `)
  const latestWithPayload = db.prepare(`SELECT day FROM vault_snapshots WHERE payload IS NOT NULL ORDER BY day DESC LIMIT 1`)
  const previousComplete = db.prepare(`
    SELECT day, taken_at FROM vault_snapshots WHERE complete = 1 AND day < ? ORDER BY day DESC LIMIT 1
  `)
  const allStats = db.prepare(`
    SELECT s.day, s.taken_at, f.folder, f.titles, f.files, f.bytes
    FROM vault_folder_stats f JOIN vault_snapshots s ON s.day = f.day
    WHERE s.complete = 1 ORDER BY s.day, f.folder
  `)
  const statsFor = db.prepare(`SELECT folder, titles, files, bytes FROM vault_folder_stats WHERE day = ?`)
  const eventsBetween = db.prepare(`
    SELECT ts, event, source, file_path, previous_path, title, year, title_key, file_size
    FROM media_file_events WHERE ts > ? AND ts <= ? ORDER BY ts, id
  `)

  const writeDay = db.transaction((row: Record<string, unknown>, stats: Map<string, FolderStat>) => {
    deleteStats.run(row.day)
    deleteSnapshot.run(row.day)
    insertSnapshot.run(row)
    for (const [folder, stat] of stats) insertStat.run(row.day, folder, stat.titles, stat.files, stat.bytes)
    pruneOldPayloads.run()
  })

  /** Store a snapshot as the snapshot of its local day. An incomplete read never replaces a complete one. */
  function save(input: {
    takenAt: number
    source: 'scheduled' | 'manual'
    complete: boolean
    failedLibraries: string[]
    historyRunId: number | null
    payload: VaultPayload
  }) {
    const { day } = localParts(input.takenAt, timeZone)
    const existing = byDay.get(day) as any
    if (existing?.complete && !input.complete) return { day, stored: false }
    const stats = folderStatsOf(input.payload)
    const totals = [...stats.values()].reduce((sum, stat) => ({
      titles: sum.titles + stat.titles, files: sum.files + stat.files, bytes: sum.bytes + stat.bytes,
    }), { titles: 0, files: 0, bytes: 0 })
    writeDay({
      day,
      taken_at: input.takenAt,
      source: input.source,
      complete: input.complete ? 1 : 0,
      failed_libraries: input.failedLibraries.length ? JSON.stringify(input.failedLibraries) : null,
      history_run_id: input.historyRunId,
      ...totals,
      payload: gzipSync(JSON.stringify(input.payload)),
    }, stats)
    return { day, stored: true }
  }

  function get(day: string) {
    const row = byDay.get(day) as any
    if (!row) return null
    return {
      day: row.day as string,
      takenAt: row.taken_at as number,
      source: row.source as string,
      complete: !!row.complete,
      failedLibraries: row.failed_libraries ? JSON.parse(row.failed_libraries) as string[] : [],
      historyRunId: row.history_run_id as number | null,
      payload: row.payload ? JSON.parse(gunzipSync(row.payload).toString('utf8')) as VaultPayload : null,
    }
  }

  const days = () => (listDays.all() as any[]).map((row) => ({
    day: row.day as string, takenAt: row.taken_at as number, source: row.source as string,
    complete: !!row.complete, titles: row.titles, files: row.files, bytes: row.bytes, hasPayload: !!row.has_payload,
  }))

  /** Folder titles/files/bytes for every complete day, oldest first. */
  function series() {
    const out: Array<{ day: string; takenAt: number; folders: Record<string, [number, number, number]> }> = []
    for (const row of allStats.all() as any[]) {
      if (untrackedFolder(row.folder)) continue
      let last = out[out.length - 1]
      if (!last || last.day !== row.day) { last = { day: row.day, takenAt: row.taken_at, folders: {} }; out.push(last) }
      last.folders[row.folder] = [row.titles, row.files, row.bytes]
    }
    return out
  }

  /** What changed from the previous complete snapshot to this day's: per-folder deltas and the file events behind them. */
  function changes(day: string) {
    const current = byDay.get(day) as any
    if (!current) return null
    const previous = previousComplete.get(day) as any
    const statsOf = (of: string) => (statsFor.all(of) as any[]).filter((row) => !untrackedFolder(row.folder))
    const now = new Map(statsOf(day).map((row) => [row.folder, row]))
    const before = new Map(previous ? statsOf(previous.day).map((row) => [row.folder, row]) : [])
    const folders = [...new Set([...now.keys(), ...before.keys()])].map((folder) => {
      const a = before.get(folder), b = now.get(folder)
      return {
        f: folder,
        titles: b?.titles ?? 0, files: b?.files ?? 0, bytes: b?.bytes ?? 0,
        dTitles: previous ? (b?.titles ?? 0) - (a?.titles ?? 0) : 0,
        dFiles: previous ? (b?.files ?? 0) - (a?.files ?? 0) : 0,
        dBytes: previous ? (b?.bytes ?? 0) - (a?.bytes ?? 0) : 0,
      }
    })
    const events = previous ? groupEvents(eventsBetween.all(previous.taken_at, current.taken_at) as any[]) : []
    return { since: previous?.day ?? null, sinceTakenAt: previous?.taken_at ?? null, folders, events }
  }

  /** One line per movie and change: a two-file movie that moved shows once with files: 2. */
  function groupEvents(rows: any[]) {
    const KIND: Record<string, string> = { added: 'added', returned: 'added', moved: 'moved', removed: 'gone', deleted: 'deleted' }
    const groups = new Map<string, any>()
    for (const row of rows) {
      let kind = KIND[row.event]
      if (!kind || isUntrackedPath(row.file_path)) continue
      // Moved in from an untracked root (Sandbox -> Tier 1): to the Vault it is simply new.
      if (kind === 'moved' && isUntrackedPath(row.previous_path)) kind = 'added'
      const to = kind === 'gone' || kind === 'deleted' ? null : vaultFolderOf(row.file_path)
      const from = kind === 'moved' ? vaultFolderOf(row.previous_path) : kind === 'added' ? null : vaultFolderOf(row.file_path)
      const key = `${kind}|${row.title_key || row.file_path}|${from}|${to}`
      const group = groups.get(key) || { kind, t: row.title || row.file_path, y: row.year, from, to, files: 0, bytes: 0, ts: row.ts, path: row.file_path, previousPath: row.previous_path || null }
      group.files++
      group.bytes += Number(row.file_size) || 0
      group.ts = Math.max(group.ts, row.ts)
      groups.set(key, group)
    }
    return [...groups.values()].sort((left, right) => right.ts - left.ts)
  }

  /**
   * Seed the history from the file trail when no snapshots exist yet: for each past day
   * with a successful scan, count the files that were present at that day's last scan.
   */
  function backfillFromHistory(now = Date.now()) {
    if ((db.prepare(`SELECT COUNT(*) AS n FROM vault_snapshots`).get() as any).n) return 0
    const today = localParts(now, timeZone).day
    const lastRunPerDay = new Map<string, any>()
    for (const run of db.prepare(`
      SELECT id, finished_at FROM media_history_runs WHERE status = 'success' AND finished_at IS NOT NULL ORDER BY finished_at
    `).all() as any[]) {
      const { day } = localParts(run.finished_at, timeZone)
      if (day < today) lastRunPerDay.set(day, run)
    }
    const presentAt = db.prepare(`
      SELECT file_path, folder_name, root, top_folder, file_size FROM media_files
      WHERE first_seen_at <= @t AND (gone_at IS NULL OR gone_at > @t)
    `)
    let seeded = 0
    for (const [day, run] of lastRunPerDay) {
      const folderKeys = new Map<string, Set<string>>()
      const stats = new Map<string, FolderStat>()
      for (const file of presentAt.all({ t: run.finished_at }) as any[]) {
        const folder = vaultFolderOf(file.file_path)
        const stat = stats.get(folder) || { titles: 0, files: 0, bytes: 0 }
        const keys = folderKeys.get(folder) || new Set<string>()
        keys.add(`${file.root}|${file.top_folder}|${file.folder_name}`.toLowerCase())
        stat.titles = keys.size
        stat.files++
        stat.bytes += Number(file.file_size) || 0
        folderKeys.set(folder, keys)
        stats.set(folder, stat)
      }
      if (!stats.size) continue
      const totals = [...stats.values()].reduce((sum, stat) => ({
        titles: sum.titles + stat.titles, files: sum.files + stat.files, bytes: sum.bytes + stat.bytes,
      }), { titles: 0, files: 0, bytes: 0 })
      writeDay({ day, taken_at: run.finished_at, source: 'backfill', complete: 1, failed_libraries: null,
        history_run_id: run.id, ...totals, payload: null }, stats)
      seeded++
    }
    return seeded
  }

  return {
    save,
    get,
    days,
    series,
    changes,
    backfillFromHistory,
    latestDay: () => (latestWithPayload.get() as any)?.day as string | undefined,
    timeZone,
  }
}
