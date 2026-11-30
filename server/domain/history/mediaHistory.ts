import type Database from 'better-sqlite3'
import { isUntrackedPath, pathKeyOf, splitLibraryPath, titleKeyOf, type PlexFileRecord } from './plexFiles.js'

export interface SnapshotOptions {
  now?: number
  /** False when one or more Plex libraries failed to load: never mark files gone from a partial view. */
  complete?: boolean
}

export interface SnapshotResult {
  runId: number
  status: 'success' | 'skipped'
  filesSeen: number
  added: number
  moved: number
  removed: number
  returned: number
  note: string | null
}

// If a scan sees far fewer files than are on record, a drive is probably offline or a
// library failed to load. Record what was seen, but do not mark the rest as gone.
const MIN_SEEN_SHARE_FOR_REMOVALS = 0.5

interface FileRow {
  id: number
  path_key: string
  file_path: string
  top_folder: string | null
  title: string | null
  year: number | null
  guid: string | null
  title_key: string | null
  file_size: number | null
  status: 'present' | 'gone'
}

export function createMediaHistory(db: Database.Database) {
  const presentRows = db.prepare(`SELECT * FROM media_files WHERE status = 'present'`)
  const byPathKey = db.prepare(`SELECT * FROM media_files WHERE path_key = ?`)
  const insertFile = db.prepare(`
    INSERT INTO media_files (
      path_key, file_path, folder_name, top_folder, root, library_titles, title, year, guid,
      title_key, rating_key, media_id, file_size, resolution, duration_ms, video_codec,
      audio_codec, first_seen_at, last_seen_at, status
    ) VALUES (
      @path_key, @file_path, @folder_name, @top_folder, @root, @library_titles, @title, @year, @guid,
      @title_key, @rating_key, @media_id, @file_size, @resolution, @duration_ms, @video_codec,
      @audio_codec, @now, @now, 'present'
    )
  `)
  const refreshFile = db.prepare(`
    UPDATE media_files SET
      file_path = @file_path, folder_name = @folder_name, top_folder = @top_folder, root = @root,
      library_titles = @library_titles, title = @title, year = @year, guid = @guid,
      title_key = @title_key, rating_key = @rating_key, media_id = @media_id, file_size = @file_size,
      resolution = @resolution, duration_ms = @duration_ms, video_codec = @video_codec,
      audio_codec = @audio_codec, last_seen_at = @now, status = 'present', gone_at = NULL, gone_reason = NULL
    WHERE path_key = @path_key
  `)
  const markGone = db.prepare(`
    UPDATE media_files SET status = 'gone', gone_at = ?, gone_reason = ? WHERE id = ?
  `)
  const insertEvent = db.prepare(`
    INSERT OR IGNORE INTO media_file_events (
      ts, event, source, file_path, previous_path, title, year, guid, title_key,
      top_folder, previous_top_folder, file_size, correlation_id, detail
    ) VALUES (
      @ts, @event, @source, @file_path, @previous_path, @title, @year, @guid, @title_key,
      @top_folder, @previous_top_folder, @file_size, @correlation_id, @detail
    )
  `)
  const startRun = db.prepare(`INSERT INTO media_history_runs (started_at, status) VALUES (?, 'running')`)
  const finishRun = db.prepare(`
    UPDATE media_history_runs SET finished_at = @finished_at, status = @status, files_seen = @files_seen,
      added = @added, moved = @moved, removed = @removed, returned = @returned, error_message = @error_message
    WHERE id = @id
  `)
  const marqueeDeletes = db.prepare(`
    SELECT correlation_id, ts, title, year, movie_guid, file_path, file_size, kept_file_path, user_email
    FROM plex_action_log
    WHERE action = 'delete' AND status = 'success' AND file_path IS NOT NULL
  `)
  const lastRun = db.prepare(`SELECT * FROM media_history_runs ORDER BY id DESC LIMIT 1`)

  const event = (row: Record<string, unknown>) => insertEvent.run({
    previous_path: null, title: null, year: null, guid: null, title_key: null, top_folder: null,
    previous_top_folder: null, file_size: null, correlation_id: null, detail: null, ...row,
  })
  const fileParams = (file: PlexFileRecord, now: number) => ({
    path_key: file.pathKey,
    file_path: file.filePath,
    folder_name: file.folderName,
    top_folder: file.topFolder,
    root: file.root,
    library_titles: JSON.stringify(file.libraryTitles),
    title: file.title,
    year: file.year,
    guid: file.guid,
    title_key: file.titleKey,
    rating_key: file.ratingKey,
    media_id: file.mediaId,
    file_size: file.fileSize,
    resolution: file.resolution,
    duration_ms: file.durationMs,
    video_codec: file.videoCodec,
    audio_codec: file.audioCodec,
    now,
  })

  /** Copy every successful Marquee duplicate delete into the trail (idempotent). */
  function backfillMarqueeDeletes() {
    let inserted = 0
    for (const row of marqueeDeletes.all() as any[]) {
      const pathKey = pathKeyOf(row.file_path)
      const known = byPathKey.get(pathKey) as FileRow | undefined
      const result = event({
        ts: row.ts,
        event: 'deleted',
        source: 'duplicates',
        file_path: row.file_path,
        title: row.title,
        year: row.year,
        guid: row.movie_guid,
        title_key: titleKeyOf(row.title, row.year),
        top_folder: known?.top_folder ?? splitLibraryPath(String(row.file_path)).topFolder ?? null,
        file_size: row.file_size,
        correlation_id: row.correlation_id,
        detail: JSON.stringify({ keptFilePath: row.kept_file_path, deletedBy: row.user_email }),
      })
      inserted += result.changes
      if (known && known.status === 'present') {
        // Plex may still list a deleted file until its next scan; trust the delete log.
        markGone.run(row.ts, 'deleted through Marquee duplicates', known.id)
      }
    }
    return inserted
  }

  function recordSnapshot(files: PlexFileRecord[], options: SnapshotOptions = {}): SnapshotResult {
    const now = options.now ?? Date.now()
    const runId = Number(startRun.run(now).lastInsertRowid)
    const counts = { added: 0, moved: 0, removed: 0, returned: 0 }
    let note: string | null = null
    try {
      db.transaction(() => {
        backfillMarqueeDeletes()
        // Files in untracked roots (3D, Sandbox) are left alone rather than reported as removed.
        const present = new Map((presentRows.all() as FileRow[])
          .filter((row) => !isUntrackedPath(row.file_path)).map((row) => [row.path_key, row]))
        const firstScan = present.size === 0
          && !(db.prepare('SELECT 1 FROM media_files LIMIT 1').get())
        const seen = new Set<string>()
        const fresh: PlexFileRecord[] = []
        for (const file of files) {
          seen.add(file.pathKey)
          const existing = byPathKey.get(file.pathKey) as FileRow | undefined
          if (!existing) { fresh.push(file); continue }
          refreshFile.run(fileParams(file, now))
          if (existing.status === 'gone') {
            counts.returned++
            event({ ts: now, event: 'returned', source: 'scan', file_path: file.filePath, title: file.title,
              year: file.year, guid: file.guid, title_key: file.titleKey, top_folder: file.topFolder, file_size: file.fileSize })
          }
        }
        const vanished = [...present.values()].filter((row) => !seen.has(row.path_key))
        const allowRemovals = options.complete !== false
          && (present.size === 0 || seen.size >= present.size * MIN_SEEN_SHARE_FOR_REMOVALS)
        if (!allowRemovals && vanished.length) {
          note = options.complete === false
            ? 'Some Plex libraries failed to load; missing files were not marked gone.'
            : `Only ${seen.size} of ${present.size} known files were visible; missing files were not marked gone.`
        }
        const unmatched = new Set(allowRemovals ? vanished : [])
        for (const file of fresh) {
          // A move keeps the bytes: same size and same movie (guid or title/year).
          const origin = [...unmatched].find((row) => row.file_size === file.fileSize && file.fileSize > 0
            && ((row.guid && row.guid === file.guid) || row.title_key === file.titleKey))
          insertFile.run(fileParams(file, now))
          if (origin) {
            unmatched.delete(origin)
            markGone.run(now, `moved to ${file.filePath}`, origin.id)
            counts.moved++
            event({ ts: now, event: 'moved', source: 'scan', file_path: file.filePath, previous_path: origin.file_path,
              title: file.title, year: file.year, guid: file.guid, title_key: file.titleKey, top_folder: file.topFolder,
              previous_top_folder: origin.top_folder, file_size: file.fileSize })
          } else {
            counts.added++
            event({ ts: now, event: 'added', source: 'scan', file_path: file.filePath, title: file.title,
              year: file.year, guid: file.guid, title_key: file.titleKey, top_folder: file.topFolder,
              file_size: file.fileSize, detail: firstScan ? 'first history scan' : null })
          }
        }
        for (const row of unmatched) {
          counts.removed++
          markGone.run(now, 'no longer in Plex', row.id)
          event({ ts: now, event: 'removed', source: 'scan', file_path: row.file_path, title: row.title, year: row.year,
            guid: row.guid, title_key: row.title_key, top_folder: row.top_folder, file_size: row.file_size })
        }
      })()
      finishRun.run({ id: runId, finished_at: Date.now(), status: note ? 'skipped' : 'success', files_seen: files.length,
        ...counts, error_message: note })
      return { runId, status: note ? 'skipped' : 'success', filesSeen: files.length, ...counts, note }
    } catch (error) {
      finishRun.run({ id: runId, finished_at: Date.now(), status: 'failed', files_seen: files.length, ...counts,
        error_message: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  /** Every event for the given title keys, newest first. */
  function trailsFor(titleKeys: string[]) {
    const trails = new Map<string, any[]>()
    if (!titleKeys.length) return trails
    const rows = db.prepare(`
      SELECT ts, event, source, file_path, previous_path, top_folder, previous_top_folder, file_size, detail, title_key
      FROM media_file_events ORDER BY ts DESC, id DESC
    `).all() as any[]
    const wanted = new Set(titleKeys)
    for (const row of rows) {
      if (!wanted.has(row.title_key)) continue
      const list = trails.get(row.title_key) || []
      list.push(row)
      trails.set(row.title_key, list)
    }
    return trails
  }

  /** Titles that once had a file and have none in Plex now. */
  // The 4K library is not shared with remote users, so a 4K copy does not count as having the movie:
  // a title is missing when it once had a non-4K file and has none now. The Vault marks its 4K copy.
  const NOT_4K = `(top_folder IS NULL OR lower(top_folder) <> '4k')`
  function missingTitles() {
    const presentKeys = new Set((db.prepare(`
      SELECT DISTINCT title_key FROM media_files
      WHERE status = 'present' AND title_key IS NOT NULL AND ${NOT_4K}
    `).all() as any[]).map((row) => row.title_key))
    const candidates = db.prepare(`
      SELECT title_key, title, year, MAX(ts) AS last_ts FROM media_file_events
      WHERE title_key IS NOT NULL AND ${NOT_4K} GROUP BY title_key
    `).all() as any[]
    const lastPath = db.prepare(`
      SELECT file_path, top_folder, event, ts FROM media_file_events
      WHERE title_key = ? AND ${NOT_4K} ORDER BY ts DESC, id DESC LIMIT 1
    `)
    return candidates
      .filter((row) => !presentKeys.has(row.title_key))
      .map((row) => ({ ...row, last: lastPath.get(row.title_key) as any }))
  }

  function events(limit: number, offset: number, search?: string) {
    const where = search ? `WHERE lower(title) LIKE @q OR lower(file_path) LIKE @q OR lower(previous_path) LIKE @q` : ''
    const params = { limit, offset, q: `%${(search || '').toLowerCase()}%` }
    const total = (db.prepare(`SELECT COUNT(*) AS count FROM media_file_events ${where}`).get(params) as any).count
    const rows = db.prepare(`
      SELECT * FROM media_file_events ${where} ORDER BY ts DESC, id DESC LIMIT @limit OFFSET @offset
    `).all(params)
    return { total, limit, offset, events: rows }
  }

  return {
    recordSnapshot,
    backfillMarqueeDeletes,
    trailsFor,
    missingTitles,
    events,
    lastRun: () => lastRun.get() as any,
  }
}
