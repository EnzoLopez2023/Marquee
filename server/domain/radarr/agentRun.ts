// ── Radarr upcoming-agent run reports ────────────────────────────────
// The agent posts one report per run. Everything is rebuilt field by field from known
// keys, so nothing unexpected (paths, API keys, raw Radarr objects) is ever stored.

export const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/
const MAX_CANDIDATES = 2_000
const MAX_TRACKED = 2_000
const MAX_LISTS = 100
const MAX_TORRENTS = 1_000
const MAX_SANDBOX = 500
const MAX_TRAIL = 500
const DESTINATIONS = new Set(['tier1', 'tier2', 'favorites'])
// Sandbox processor: the dest-... tags it understands and the steps a movie moves through.
const SANDBOX_DESTINATIONS = new Set([
  'tier1', 'tier2', 'tier3', 'trash', 'favorites', 'kids', 'christmas', 'halloween', 'mcu', 'starwars', 'newreleases',
])
const SANDBOX_STEPS = new Set(['waiting', 'sent to TMM', 'relinked', 'ready', 'needs tag', 'moved', 'error'])
// Trail: everything that happened to a movie, from Radarr's grab through to the check after its move.
const TRAIL_EVENTS = new Set([
  'grabbed', 'imported', 'download failed', 'removed from qBittorrent', ...SANDBOX_STEPS, 'verified', 'verify failed',
])
const DECISIONS = new Set(['add', 'ADDED', 'FAILED', 'below threshold', 'deferred', 'skip'])
const DATE = /^\d{4}-\d{2}-\d{2}$/
// Folder names only: anything with a slash, backslash or drive letter is dropped.
const LOOKS_LIKE_PATH = /[\\/]|^[A-Za-z]:/

const text = (value: unknown, max = 200) => {
  if (value == null) return ''
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
}
// Number(null) and Number('') are 0, so a missing value must be checked before converting.
const missing = (value: unknown) => value == null || value === '' || typeof value === 'boolean'
const int = (value: unknown) => {
  if (missing(value)) return null
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : null
}
const num = (value: unknown) => {
  if (missing(value)) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}
const bool = (value: unknown) => value === true
const day = (value: unknown) => {
  const raw = text(value, 32)
  if (DATE.test(raw)) return raw
  const parsed = raw ? new Date(raw) : null
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null
}
const instant = (value: unknown) => {
  const number = int(value)
  if (number != null && number > 0) return number
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}
const folder = (value: unknown) => {
  const name = text(value, 120)
  return LOOKS_LIKE_PATH.test(name) ? '' : name
}
const list = (value: unknown, max: number) => (Array.isArray(value) ? value.slice(0, max) : [])
// Sandbox notes can quote error messages that contain Windows paths: keep the words, drop the paths.
const note = (value: unknown) => text(value, 300).replace(/(?:[A-Za-z]:|\\\\)\\[^'"]*/g, '…')

export interface AgentCandidate {
  tmdbId: number | null
  title: string
  year: number | null
  release: string | null
  studio: string
  genres: string[]
  popularity: number | null
  franchise: string
  score: number | null
  dest: string
  decision: string
  why: string
  radarrId: number | null
}

export interface TrackedMovie {
  radarrId: number | null
  tmdbId: number | null
  title: string
  year: number | null
  folder: string
  status: string
  monitored: boolean
  hasFile: boolean
  isAvailable: boolean
  inCinemas: string | null
  digitalRelease: string | null
  physicalRelease: string | null
  added: string | null
  sizeBytes: number | null
  quality: string
  queue: { status: string; progress: number | null; timeLeft: string } | null
  lastEvent: { type: string; date: string | null; source: string } | null
}

export interface ImportListInfo {
  id: number | null
  name: string
  type: string
  listType: string
  enabled: boolean
  autoAdd: boolean
  searchOnAdd: boolean
  folder: string
  qualityProfile: string
  minimumAvailability: string
  feedCount: number | null
}

export interface Torrent {
  name: string
  category: string
  state: string
  progress: number | null
  sizeBytes: number | null
  leftBytes: number | null
  dlSpeed: number | null
  upSpeed: number | null
  etaSeconds: number | null
  ratio: number | null
  seeds: number | null
  peers: number | null
  addedAt: number | null
  completedAt: number | null
  movie: string
  agentPick: boolean
}

export interface Downloads {
  observedAt: number
  configured: boolean
  connectionStatus: string
  dlSpeed: number | null
  upSpeed: number | null
  dlSession: number | null
  upSession: number | null
  torrents: Torrent[]
  error: string
}

/** One Radarr movie in Sandbox and where it is in TinyMediaManager → move. */
export interface SandboxItem {
  radarrId: number | null
  title: string
  dest: string
  step: string
  note: string
}

/** One thing that happened to one movie (Radarr grab/import, qBittorrent cleanup, Sandbox step, check). */
export interface TrailEvent {
  at: number
  radarrId: number | null
  title: string
  event: string
  detail: string
}

export interface SandboxInfo {
  observedAt: number
  items: SandboxItem[]
  trail: TrailEvent[]
}

export interface RadarrState {
  observedAt: number
  tracked: TrackedMovie[]
  importLists: ImportListInfo[]
  listSyncLevel: string
}

export interface Schedule { nextRun: number | null; lastResult: string; intervalDays: number | null }

export interface AgentRun {
  schema: 1
  runId: string
  mode: 'dry-run' | 'live'
  startedAt: number
  finishedAt: number
  settings: {
    windowFrom: string | null
    windowTo: string | null
    minScore: number | null
    maxAdds: number | null
    qualityProfile: string
    minimumAvailability: string
    tag: string
  }
  sources: { discover: number | null; franchise: number | null; lookupFailures: number | null }
  schedule: Schedule
  candidates: AgentCandidate[]
  radarr: RadarrState
  downloads: Downloads | null
  sandbox: SandboxInfo | null
  error: string
}

/** A status-only update: Radarr and qBittorrent as they are now, sent between runs. */
export interface AgentStatus {
  observedAt: number
  schedule: Schedule
  radarr: RadarrState
  downloads: Downloads | null
  sandbox: SandboxInfo | null
  error: string
}

function normalizeSchedule(schedule: any): Schedule {
  return {
    nextRun: instant(schedule?.next_run),
    lastResult: text(schedule?.last_result, 80),
    intervalDays: int(schedule?.interval_days),
  }
}

function normalizeRadarrState(radarr: any, fallbackObservedAt: number): RadarrState {
  return {
    observedAt: instant(radarr?.observed_at) ?? fallbackObservedAt,
    tracked: list(radarr?.tracked, MAX_TRACKED).map((m: any): TrackedMovie => ({
      radarrId: int(m?.radarr_id),
      tmdbId: int(m?.tmdb_id),
      title: text(m?.title),
      year: int(m?.year),
      folder: folder(m?.folder),
      status: text(m?.status, 40),
      monitored: bool(m?.monitored),
      hasFile: bool(m?.has_file),
      isAvailable: bool(m?.is_available),
      inCinemas: day(m?.in_cinemas),
      digitalRelease: day(m?.digital_release),
      physicalRelease: day(m?.physical_release),
      added: day(m?.added),
      sizeBytes: int(m?.size_bytes),
      quality: text(m?.quality, 60),
      queue: m?.queue && typeof m.queue === 'object'
        ? {
            status: text(m.queue.status, 40),
            progress: num(m.queue.progress),
            timeLeft: text(m.queue.time_left, 40),
          }
        : null,
      lastEvent: m?.last_event && typeof m.last_event === 'object'
        ? {
            type: text(m.last_event.type, 40),
            date: day(m.last_event.date),
            source: text(m.last_event.source, 240),
          }
        : null,
    })),
    importLists: list(radarr?.import_lists, MAX_LISTS).map((l: any): ImportListInfo => ({
      id: int(l?.id),
      name: text(l?.name, 120),
      type: text(l?.type, 80),
      listType: text(l?.list_type, 60),
      enabled: bool(l?.enabled),
      autoAdd: bool(l?.auto_add),
      searchOnAdd: bool(l?.search_on_add),
      folder: folder(l?.folder),
      qualityProfile: text(l?.quality_profile, 80),
      minimumAvailability: text(l?.minimum_availability, 40),
      feedCount: int(l?.feed_count),
    })),
    listSyncLevel: text(radarr?.list_sync_level, 40),
  }
}

// Torrent names are kept, but save paths, hashes, trackers and magnet links are never read.
function normalizeDownloads(downloads: any, fallbackObservedAt: number): Downloads | null {
  if (!downloads || typeof downloads !== 'object') return null
  return {
    observedAt: instant(downloads.observed_at) ?? fallbackObservedAt,
    configured: bool(downloads.configured),
    connectionStatus: text(downloads.connection_status, 40),
    dlSpeed: int(downloads.dl_speed),
    upSpeed: int(downloads.up_speed),
    dlSession: int(downloads.dl_session),
    upSession: int(downloads.up_session),
    torrents: list(downloads.torrents, MAX_TORRENTS).map((t: any): Torrent => ({
      name: text(t?.name, 300),
      category: text(t?.category, 80),
      state: text(t?.state, 40),
      progress: num(t?.progress),
      sizeBytes: int(t?.size_bytes),
      leftBytes: int(t?.left_bytes),
      dlSpeed: int(t?.dl_speed),
      upSpeed: int(t?.up_speed),
      etaSeconds: int(t?.eta_seconds),
      ratio: num(t?.ratio),
      seeds: int(t?.seeds),
      peers: int(t?.peers),
      addedAt: instant(t?.added_at),
      completedAt: instant(t?.completed_at),
      movie: text(t?.movie, 200),
      agentPick: bool(t?.agent_pick),
    })),
    error: text(downloads.error, 500),
  }
}

function normalizeSandbox(sandbox: any, fallbackObservedAt: number): SandboxInfo | null {
  if (!sandbox || typeof sandbox !== 'object') return null
  return {
    observedAt: instant(sandbox.observed_at) ?? fallbackObservedAt,
    items: list(sandbox.items, MAX_SANDBOX).map((i: any): SandboxItem => ({
      radarrId: int(i?.radarr_id),
      title: text(i?.title),
      dest: SANDBOX_DESTINATIONS.has(i?.dest) ? i.dest : '',
      step: SANDBOX_STEPS.has(i?.step) ? i.step : 'error',
      note: note(i?.note),
    })),
    trail: list(sandbox.trail, MAX_TRAIL).flatMap((e: any): TrailEvent[] => {
      const at = instant(e?.at)
      if (at == null || !TRAIL_EVENTS.has(e?.event)) return []
      return [{ at, radarrId: int(e?.radarr_id), title: text(e?.title), event: e.event, detail: note(e?.detail) }]
    }),
  }
}

export function normalizeAgentRun(body: any): AgentRun {
  if (!body || typeof body !== 'object' || body.schema !== 1) throw new Error('Run report schema is invalid')
  const runId = text(body.run_id, 100)
  if (!RUN_ID.test(runId)) throw new Error('A valid run_id is required')
  const mode = body.mode === 'live' ? 'live' : body.mode === 'dry-run' ? 'dry-run' : null
  if (!mode) throw new Error('mode must be live or dry-run')
  const startedAt = instant(body.started_at)
  const finishedAt = instant(body.finished_at)
  if (!startedAt || !finishedAt) throw new Error('started_at and finished_at are required')

  const settings = body.settings ?? {}
  const sources = body.sources ?? {}

  return {
    schema: 1,
    runId,
    mode,
    startedAt,
    finishedAt,
    settings: {
      windowFrom: day(settings.window_from),
      windowTo: day(settings.window_to),
      minScore: int(settings.min_score),
      maxAdds: int(settings.max_adds),
      qualityProfile: text(settings.quality_profile, 80),
      minimumAvailability: text(settings.minimum_availability, 40),
      tag: text(settings.tag, 80),
    },
    sources: {
      discover: int(sources.discover),
      franchise: int(sources.franchise),
      lookupFailures: int(sources.lookup_failures),
    },
    schedule: normalizeSchedule(body.schedule),
    candidates: list(body.candidates, MAX_CANDIDATES).map((c: any): AgentCandidate => ({
      tmdbId: int(c?.tmdb_id),
      title: text(c?.title),
      year: int(c?.year),
      release: day(c?.release),
      studio: text(c?.studio, 120),
      genres: list(c?.genres, 12).map((g: unknown) => text(g, 40)).filter(Boolean),
      popularity: num(c?.popularity),
      franchise: text(c?.franchise, 160),
      score: int(c?.score),
      dest: DESTINATIONS.has(c?.dest) ? c.dest : '',
      decision: DECISIONS.has(c?.decision) ? c.decision : 'skip',
      why: text(c?.why, 500),
      radarrId: int(c?.radarr_id),
    })),
    radarr: normalizeRadarrState(body.radarr, finishedAt),
    downloads: normalizeDownloads(body.downloads, finishedAt),
    sandbox: normalizeSandbox(body.sandbox, finishedAt),
    error: text(body.error, 1_000),
  }
}

export function normalizeAgentStatus(body: any): AgentStatus {
  if (!body || typeof body !== 'object' || body.schema !== 1) throw new Error('Status schema is invalid')
  const observedAt = instant(body.observed_at)
  if (!observedAt) throw new Error('observed_at is required')
  if (!body.radarr || typeof body.radarr !== 'object') throw new Error('radarr state is required')
  return {
    observedAt,
    schedule: normalizeSchedule(body.schedule),
    radarr: normalizeRadarrState(body.radarr, observedAt),
    downloads: normalizeDownloads(body.downloads, observedAt),
    sandbox: normalizeSandbox(body.sandbox, observedAt),
    error: text(body.error, 1_000),
  }
}

export function runCounts(run: AgentRun) {
  const picked = run.candidates.filter((c) => ['add', 'ADDED', 'FAILED'].includes(c.decision)).length
  return {
    candidates: run.candidates.length,
    picked,
    added: run.candidates.filter((c) => c.decision === 'ADDED').length,
    failed: run.candidates.filter((c) => c.decision === 'FAILED').length,
  }
}
