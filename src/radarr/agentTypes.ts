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

export interface AgentState {
  observedAt: number;
  tracked: TrackedMovie[];
  importLists: ImportListInfo[];
  listSyncLevel: string;
  schedule?: { nextRun: number | null; lastResult: string; intervalDays: number | null };
}

export interface AgentOverview {
  ok: boolean;
  present: boolean;
  runId?: string;
  observedAt?: number;
  receivedAt?: number;
  stale?: boolean;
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
