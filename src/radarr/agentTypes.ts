import type { SonarrTone } from '../components/sonarr/sonarrFormat';

export interface AgentRunSummary {
  runId: string;
  startedAt: number;
  finishedAt: number;
  receivedAt: number;
  mode: 'dry-run' | 'live';
  candidates: number;
  picked: number;
  added: number;
  failed: number;
  error: string | null;
}

export interface TrackedMovie {
  radarrId: number | null;
  tmdbId: number | null;
  title: string;
  year: number | null;
  folder: string;
  status: string;
  monitored: boolean;
  hasFile: boolean;
  isAvailable: boolean;
  inCinemas: string | null;
  digitalRelease: string | null;
  physicalRelease: string | null;
  added: string | null;
  sizeBytes: number | null;
  quality: string;
  queue: { status: string; progress: number | null; timeLeft: string } | null;
  lastEvent: { type: string; date: string | null; source: string } | null;
}

export interface ImportListInfo {
  id: number | null;
  name: string;
  type: string;
  listType: string;
  enabled: boolean;
  autoAdd: boolean;
  searchOnAdd: boolean;
  folder: string;
  qualityProfile: string;
  minimumAvailability: string;
  feedCount: number | null;
}

export interface Torrent {
  name: string;
  category: string;
  state: string;
  progress: number | null;
  sizeBytes: number | null;
  leftBytes: number | null;
  dlSpeed: number | null;
  upSpeed: number | null;
  etaSeconds: number | null;
  ratio: number | null;
  seeds: number | null;
  peers: number | null;
  addedAt: number | null;
  completedAt: number | null;
  movie: string;
  agentPick: boolean;
}

export interface Downloads {
  observedAt: number;
  configured: boolean;
  connectionStatus: string;
  dlSpeed: number | null;
  upSpeed: number | null;
  dlSession: number | null;
  upSession: number | null;
  torrents: Torrent[];
  error: string;
}

export interface SandboxItem {
  radarrId: number | null;
  title: string;
  dest: string;
  step: string;
  note: string;
}

export interface SandboxInfo {
  observedAt: number;
  items: SandboxItem[];
}

export interface TrailEvent {
  at: number;
  radarrId: number | null;
  title: string;
  event: string;
  detail: string;
}

export interface SandboxMove {
  radarrId: number | null;
  title: string;
  dest: string;
  at: number;
}

export interface AgentState {
  observedAt: number;
  tracked: TrackedMovie[];
  importLists: ImportListInfo[];
  listSyncLevel: string;
  schedule?: { nextRun: number | null; lastResult: string; intervalDays: number | null };
  downloads?: Downloads | null;
  sandbox?: SandboxInfo | null;
  sandboxMoves?: SandboxMove[];
  sandboxTrail?: TrailEvent[];
}

export interface AgentOverview {
  ok: boolean;
  present: boolean;
  runId?: string;
  observedAt?: number;
  receivedAt?: number;
  stale?: boolean;
  statusStale?: boolean;
  state?: AgentState;
  runs: AgentRunSummary[];
}

export interface AgentCandidate {
  tmdbId: number | null;
  title: string;
  year: number | null;
  release: string | null;
  studio: string;
  genres: string[];
  popularity: number | null;
  franchise: string;
  score: number | null;
  dest: string;
  decision: string;
  why: string;
  radarrId: number | null;
}

export interface AgentRunDetail {
  runId: string;
  mode: 'dry-run' | 'live';
  startedAt: number;
  finishedAt: number;
  settings: {
    windowFrom: string | null;
    windowTo: string | null;
    minScore: number | null;
    maxAdds: number | null;
    qualityProfile: string;
    minimumAvailability: string;
    tag: string;
  };
  sources: { discover: number | null; franchise: number | null; lookupFailures: number | null };
  candidates: AgentCandidate[];
  error: string;
}

export const FOLDER_LABEL: Record<string, string> = {
  tier1: 'Tier 1',
  tier2: 'Tier 2',
  favorites: "Nino's Favorites",
};

/** Radarr folder name ("__Tier1", "_Nino's Favorites") as a readable label. */
export function folderLabel(folder: string) {
  if (FOLDER_LABEL[folder]) return FOLDER_LABEL[folder];
  return folder.replace(/^_+/, '').replace(/^Tier(\d)$/, 'Tier $1') || '—';
}

/** The date a movie is expected: theatrical first, then digital, then physical. */
export function releaseDate(movie: Pick<TrackedMovie, 'inCinemas' | 'digitalRelease' | 'physicalRelease'>) {
  return movie.inCinemas || movie.digitalRelease || movie.physicalRelease || null;
}

export type MovieStage = 'on-disk' | 'downloading' | 'searching' | 'waiting';

/** Where an agent-added movie is in Radarr's pipeline right now. */
export function movieStage(movie: TrackedMovie): MovieStage {
  if (movie.hasFile) return 'on-disk';
  if (movie.queue) return 'downloading';
  if (movie.isAvailable) return 'searching';
  return 'waiting';
}

export function stageLabel(movie: TrackedMovie): { label: string; tone: SonarrTone } {
  const stage = movieStage(movie);
  if (stage === 'on-disk') return { label: 'On disk', tone: 'good' };
  if (stage === 'downloading') {
    const progress = movie.queue?.progress;
    return { label: progress == null ? 'Downloading' : `Downloading ${Math.round(progress)}%`, tone: 'info' };
  }
  if (stage === 'searching') return { label: 'Released, searching', tone: 'warn' };
  return { label: 'Waiting for release', tone: 'neutral' };
}

const DECISION_TONE: Record<string, SonarrTone> = {
  ADDED: 'good',
  add: 'info',
  FAILED: 'bad',
  deferred: 'warn',
  'below threshold': 'neutral',
  skip: 'neutral',
};

export function decisionLabel(decision: string, mode: 'dry-run' | 'live'): { label: string; tone: SonarrTone } {
  if (decision === 'add') return { label: mode === 'live' ? 'Picked' : 'Would add', tone: 'info' };
  if (decision === 'ADDED') return { label: 'Added', tone: 'good' };
  if (decision === 'FAILED') return { label: 'Add failed', tone: 'bad' };
  if (decision === 'deferred') return { label: 'Deferred', tone: 'warn' };
  if (decision === 'below threshold') return { label: 'Near miss', tone: 'neutral' };
  return { label: 'Skipped', tone: DECISION_TONE[decision] ?? 'neutral' };
}

/** Where a Sandbox processor dest-... tag sends a movie. */
export const SANDBOX_DEST_LABEL: Record<string, string> = {
  tier1: 'Tier 1',
  tier2: 'Tier 2',
  tier3: 'Tier 3',
  trash: 'Tier Trash',
  favorites: "Nino's Favorites",
  kids: 'Kids Movies',
  christmas: 'Christmas',
  halloween: 'Halloween',
  mcu: 'MCU',
  starwars: 'Star Wars',
  newreleases: 'New Releases',
};

/** The Sandbox processor's steps, in the order a movie goes through them. */
export const SANDBOX_STEPS: { step: string; label: string; tone: SonarrTone; detail: string }[] = [
  { step: 'waiting', label: 'Waiting for import', tone: 'neutral', detail: 'Radarr hasn\'t imported a file yet' },
  { step: 'sent to TMM', label: 'In TinyMediaManager', tone: 'info', detail: 'scraping, artwork and rename' },
  { step: 'relinked', label: 'Relinked', tone: 'info', detail: 'Radarr pointed at the renamed folder' },
  { step: 'needs tag', label: 'Needs a destination', tone: 'warn', detail: 'add a dest-… tag in Radarr' },
  { step: 'ready', label: 'Ready, not moved', tone: 'warn', detail: 'see the note' },
  { step: 'moved', label: 'Moving', tone: 'good', detail: 'Radarr is moving it to its folder' },
  { step: 'error', label: 'Error', tone: 'bad', detail: 'see the note' },
];

export function sandboxStep(step: string) {
  return SANDBOX_STEPS.find((s) => s.step === step) ?? SANDBOX_STEPS[SANDBOX_STEPS.length - 1];
}

/** Trail events: Radarr and qBittorrent ones, the Sandbox steps, and the check after an import or move. */
const TRAIL_LABEL: Record<string, { label: string; tone: SonarrTone }> = {
  grabbed: { label: 'Grabbed', tone: 'info' },
  imported: { label: 'Imported', tone: 'info' },
  'download failed': { label: 'Download failed', tone: 'bad' },
  'removed from qBittorrent': { label: 'Removed from qBittorrent', tone: 'neutral' },
  moved: { label: 'Moved', tone: 'info' },
  verified: { label: 'Verified', tone: 'good' },
  'verify failed': { label: 'Verify failed', tone: 'bad' },
};

export function trailEvent(event: string) {
  if (TRAIL_LABEL[event]) return TRAIL_LABEL[event];
  const step = sandboxStep(event);
  return { label: step.label, tone: step.tone };
}

/** Human wording for Radarr history event types. */
export function eventLabel(type: string) {
  const labels: Record<string, string> = {
    grabbed: 'Grabbed',
    downloadFolderImported: 'Imported',
    movieFileImported: 'Imported',
    downloadFailed: 'Download failed',
    movieFileDeleted: 'File deleted',
    movieFileRenamed: 'Renamed',
    downloadIgnored: 'Ignored',
  };
  return labels[type] ?? type;
}

/** qBittorrent torrent states, grouped the way the Downloads tab shows them. */
export function torrentStage(torrent: Torrent): { label: string; tone: SonarrTone; active: boolean } {
  const state = torrent.state;
  if (/^(error|missingFiles)$/.test(state)) return { label: state === 'missingFiles' ? 'Files missing' : 'Error', tone: 'bad', active: false };
  if (state === 'stalledDL') return { label: 'Stalled', tone: 'warn', active: true };
  if (/^(downloading|forcedDL|metaDL|forcedMetaDL|allocating)$/.test(state)) return { label: /meta/i.test(state) ? 'Getting metadata' : 'Downloading', tone: 'info', active: true };
  if (/^(queuedDL|checkingDL|checkingResumeData|moving)$/.test(state)) return { label: state === 'moving' ? 'Moving' : state.startsWith('checking') ? 'Checking' : 'Queued', tone: 'neutral', active: true };
  if (/^(pausedDL|stoppedDL)$/.test(state)) return { label: 'Paused', tone: 'neutral', active: true };
  if (/^(uploading|forcedUP|stalledUP|queuedUP|checkingUP)$/.test(state)) return { label: 'Seeding', tone: 'good', active: false };
  if (/^(pausedUP|stoppedUP)$/.test(state)) return { label: 'Done', tone: 'good', active: false };
  return { label: state || 'Unknown', tone: 'neutral', active: false };
}

export function fmtSpeed(bytesPerSecond: number | null | undefined): string {
  if (bytesPerSecond == null || !Number.isFinite(bytesPerSecond)) return '—';
  if (bytesPerSecond < 1_000) return bytesPerSecond > 0 ? `${Math.round(bytesPerSecond)} B/s` : '0';
  if (bytesPerSecond < 1_000_000) return `${Math.round(bytesPerSecond / 1_000)} KB/s`;
  return `${(bytesPerSecond / 1_000_000).toFixed(1)} MB/s`;
}

export function fmtEta(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3_600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ${Math.round((seconds % 3_600) / 60)}m`;
  return `${Math.round(seconds / 86_400)}d`;
}
