/*
THESIS: One page answers "what has the upcoming-movie agent done, and where is each pick now?"
FIRST VIEWPORT: Last run and next run, then a Picked → Waiting → Searching → Downloading → On disk strip.
ROOMS: Movies the agent added (live Radarr state), qBittorrent downloads, the Sandbox (TinyMediaManager → move), every run with its reasoning, and the import lists.
*/
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  CircularProgress,
  LinearProgress,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import {
  ArrowForward as ArrowIcon,
  CheckCircleOutline as OnDiskIcon,
  CloudDownload as DownloadingIcon,
  ErrorOutline as ErrorIcon,
  ExpandMore as ExpandIcon,
  PlaylistAdd as PickedIcon,
  Refresh as RefreshIcon,
  Schedule as WaitingIcon,
  Search as SearchingIcon,
} from '../components/AppIcons';
import PageHero from '../components/PageHero';
import { EmptyState, Panel, SectionTitle, StatusChip } from '../components/sonarr/sonarrUi';
import { fmtBytes, fmtDate, fmtNumber, fmtRelative, toneColor } from '../components/sonarr/sonarrFormat';
import { useThemeMode } from '../context/ThemeContext';
import { apiClient } from '../services/apiClient';
import { pageShellSx, toggleGroupSx } from '../theme/controls';
import type { HearthTokens } from '../theme/tokens';
import { tokensFor } from '../theme/tokens';
import {
  decisionLabel,
  eventLabel,
  fmtEta,
  fmtSpeed,
  FOLDER_LABEL,
  folderLabel,
  movieStage,
  releaseDate,
  SANDBOX_DEST_LABEL,
  sandboxStep,
  stageLabel,
  torrentStage,
  trailEvent,
  type AgentOverview,
  type AgentRunDetail,
  type AgentRunSummary,
  type Downloads,
  type ImportListInfo,
  type SandboxInfo,
  type SandboxMove,
  type TrackedMovie,
  type TrailEvent,
} from './agentTypes';

type Tab = 'movies' | 'downloads' | 'sandbox' | 'trail' | 'runs' | 'lists';

const headSx = (t: HearthTokens) => ({
  bgcolor: t.surface, color: t.muted, borderColor: t.line,
  fontSize: '0.67rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap',
});
const cellText = (t: HearthTokens, strong = false) => ({
  color: strong ? t.ink : t.inkSoft, fontSize: '0.74rem', fontWeight: strong ? 700 : 400,
});

export default function RadarrAgentPage() {
  const { mode, palette } = useThemeMode();
  const isDark = mode === 'dark';
  const t = tokensFor(isDark, palette);
  const [tab, setTab] = useState<Tab>('movies');
  const [overview, setOverview] = useState<AgentOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setOverview(await apiClient.get<AgentOverview>('/api/radarr-agent/overview', { cache: 'no-store' }));
    } catch (reason) {
      const status = (reason as { status?: number }).status;
      setError(status === 403 ? 'This page needs access to the Command center.' : 'The agent report could not be loaded.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const state = overview?.state;
  const tracked = useMemo(() => state?.tracked ?? [], [state]);
  const lastRun = overview?.runs[0];
  const lastLive = overview?.runs.find((run) => run.mode === 'live');
  const counts = useMemo(() => {
    const result = { waiting: 0, searching: 0, downloading: 0, 'on-disk': 0 };
    for (const movie of tracked) result[movieStage(movie)] += 1;
    return result;
  }, [tracked]);

  return (
    <Box sx={pageShellSx()}>
      <PageHero
        title="Upcoming movie agent"
        accentPhrase="agent"
        subtitle="Every few days the agent looks for movies coming out soon that fit Tier 1, Tier 2 or Nino's Favorites, adds them to Radarr, and reports here. Radarr then downloads each one once it's released."
        actions={
          <Button
            variant="outlined"
            onClick={() => void load(true)}
            disabled={loading || refreshing}
            startIcon={refreshing ? <CircularProgress size={14} color="inherit" /> : <RefreshIcon />}
            sx={{ color: t.ink, borderColor: t.line, textTransform: 'none' }}
          >
            Refresh
          </Button>
        }
      />

      {loading && <Skeleton variant="rounded" height={180} sx={{ borderRadius: 3 }} />}

      {!loading && error && (
        <Panel t={t} sx={{ p: 3, textAlign: 'center' }}>
          <ErrorIcon sx={{ color: toneColor('bad', isDark, t), fontSize: 34 }} />
          <Typography sx={{ color: t.ink, fontWeight: 800, mt: 1 }}>{error}</Typography>
          <Button variant="outlined" onClick={() => void load()} sx={{ mt: 2, color: t.ink, borderColor: t.line, textTransform: 'none' }}>Try again</Button>
        </Panel>
      )}

      {!loading && !error && overview && !overview.present && (
        <Panel t={t} sx={{ p: { xs: 2, md: 3 } }}>
          <Typography component="h2" sx={{ color: t.ink, fontSize: '1.1rem', fontWeight: 850 }}>Waiting for the agent's first report</Typography>
          <Typography sx={{ color: t.inkSoft, fontSize: '0.82rem', lineHeight: 1.6, mt: 0.75, maxWidth: 680 }}>
            Azure can't reach Radarr on the home network, so the agent sends a report here after every run.
          </Typography>
          <Box sx={{ mt: 2, display: 'grid', borderTop: `1px solid ${t.line}`, maxWidth: 680 }}>
            {[
              ['1', 'Set RADARR_AGENT_TOKEN in Marquee\'s App Service settings.'],
              ['2', 'Put the Marquee URL and the same token in the agent\'s config.json (marqueeUrl, marqueeToken).'],
              ['3', 'Run the agent, or wait for its next scheduled run.'],
            ].map(([number, step]) => (
              <Box key={number} sx={{ display: 'grid', gridTemplateColumns: '28px 1fr', gap: 1, py: 0.85, borderBottom: `1px solid ${t.line}` }}>
                <Typography sx={{ color: isDark ? t.rustLight : t.rustDark, fontSize: '0.72rem', fontWeight: 850 }}>{number}</Typography>
                <Typography sx={{ color: t.ink, fontSize: '0.75rem' }}>{step}</Typography>
              </Box>
            ))}
          </Box>
        </Panel>
      )}

      {!loading && !error && overview?.present && state && (
        <>
          {overview.stale && (
            <Box role="status" sx={{ mb: 2, px: 1.5, py: 1, borderRadius: 2, bgcolor: `${toneColor('warn', isDark, t)}16`, border: `1px solid ${toneColor('warn', isDark, t)}55` }}>
              <Typography sx={{ color: t.ink, fontSize: '0.75rem' }}>
                The last report arrived {fmtRelative(overview.receivedAt)}, which is more than two missed runs ago. Check that the PC running the agent is on and the scheduled task is enabled.
              </Typography>
            </Box>
          )}
          {overview.statusStale && (
            <Box role="status" sx={{ mb: 2, px: 1.5, py: 1, borderRadius: 2, bgcolor: `${toneColor('warn', isDark, t)}16`, border: `1px solid ${toneColor('warn', isDark, t)}55` }}>
              <Typography sx={{ color: t.ink, fontSize: '0.75rem' }}>
                Radarr and download status were last updated {fmtRelative(overview.receivedAt)}. They refresh every 15 minutes while the agent PC is on.
              </Typography>
            </Box>
          )}
          {lastRun?.error && (
            <Box role="status" sx={{ mb: 2, px: 1.5, py: 1, borderRadius: 2, bgcolor: `${toneColor('bad', isDark, t)}12`, border: `1px solid ${toneColor('bad', isDark, t)}55` }}>
              <Typography sx={{ color: t.ink, fontSize: '0.75rem' }}>The last run reported a problem: {lastRun.error}</Typography>
            </Box>
          )}

          <Panel t={t} sx={{ mb: 2, overflow: 'hidden' }}>
            <Box sx={{ px: { xs: 1.5, md: 2 }, pt: 1.5, pb: 1, display: 'flex', gap: 1.5, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
              <Box>
                <Typography component="h2" sx={{ color: t.ink, fontSize: '0.92rem', fontWeight: 850 }}>Where the agent's picks are now</Typography>
                <Typography sx={{ color: t.muted, fontSize: '0.7rem', mt: 0.2 }}>
                  Radarr as of {fmtDate(state.observedAt, true)}.
                  {lastRun && <> Last run {fmtRelative(lastRun.startedAt)} ({lastRun.mode === 'live' ? 'live' : 'dry run'}).</>}
                  {state.schedule?.nextRun && <> Next run {fmtDate(state.schedule.nextRun, true)}.</>}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 0.7, flexWrap: 'wrap' }}>
                {lastLive && <StatusChip label={`${lastLive.added} added last live run`} tone={lastLive.failed ? 'warn' : 'good'} t={t} isDark={isDark} />}
                <StatusChip label={`list sync: ${state.listSyncLevel || 'unknown'}`} tone={state.listSyncLevel === 'disabled' ? 'good' : 'warn'} t={t} isDark={isDark} />
              </Box>
            </Box>
            <Box sx={{ display: 'flex', overflowX: 'auto', borderTop: `1px solid ${t.line}` }}>
              {[
                { key: 'picked', label: 'Added by agent', value: tracked.length, detail: 'tagged in Radarr', icon: <PickedIcon />, tone: 'info' as const },
                { key: 'waiting', label: 'Waiting', value: counts.waiting, detail: 'not released yet', icon: <WaitingIcon />, tone: 'neutral' as const },
                { key: 'searching', label: 'Searching', value: counts.searching, detail: 'released, no release found', icon: <SearchingIcon />, tone: counts.searching ? 'warn' as const : 'neutral' as const },
                { key: 'downloading', label: 'Downloading', value: counts.downloading, detail: 'in the queue', icon: <DownloadingIcon />, tone: 'info' as const },
                { key: 'on-disk', label: 'On disk', value: counts['on-disk'], detail: 'imported', icon: <OnDiskIcon />, tone: 'good' as const },
              ].map((stage, index) => (
                <Fragment key={stage.key}>
                  {index > 0 && (
                    <Box aria-hidden sx={{ width: 30, flex: '0 0 30px', display: 'grid', placeItems: 'center', color: t.muted, borderLeft: `1px solid ${t.line}` }}>
                      <ArrowIcon sx={{ fontSize: 16 }} />
                    </Box>
                  )}
                  <Box sx={{ minWidth: 150, flex: '1 0 150px', p: 1.4 }}>
                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', color: toneColor(stage.tone, isDark, t) }}>
                      {stage.icon}
                      <Typography sx={{ color: t.muted, fontSize: '0.66rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.07em' }}>{stage.label}</Typography>
                    </Box>
                    <Typography sx={{ color: t.ink, fontSize: '1.35rem', lineHeight: 1.15, fontWeight: 850, mt: 0.65 }}>{fmtNumber(stage.value)}</Typography>
                    <Typography sx={{ color: t.muted, fontSize: '0.65rem', mt: 0.2 }}>{stage.detail}</Typography>
                  </Box>
                </Fragment>
              ))}
            </Box>
          </Panel>

          <Box sx={{ mb: 2, overflowX: 'auto' }}>
            <ToggleButtonGroup exclusive value={tab} onChange={(_e, next: Tab | null) => next && setTab(next)} aria-label="Agent section" sx={{ ...toggleGroupSx(t), minWidth: 'max-content' }}>
              <ToggleButton value="movies">Movies ({tracked.length})</ToggleButton>
              <ToggleButton value="downloads">Downloads ({state.downloads?.torrents.length ?? 0})</ToggleButton>
              <ToggleButton value="sandbox">Sandbox ({state.sandbox?.items.length ?? 0})</ToggleButton>
              <ToggleButton value="trail">Trail</ToggleButton>
              <ToggleButton value="runs">Runs ({overview.runs.length})</ToggleButton>
              <ToggleButton value="lists">Import lists ({state.importLists.length})</ToggleButton>
            </ToggleButtonGroup>
          </Box>

          {tab === 'movies' && <MoviesPanel movies={tracked} t={t} isDark={isDark} />}
          {tab === 'downloads' && <DownloadsPanel downloads={state.downloads ?? null} t={t} isDark={isDark} />}
          {tab === 'sandbox' && <SandboxPanel sandbox={state.sandbox ?? null} moves={state.sandboxMoves ?? []} t={t} isDark={isDark} />}
          {tab === 'trail' && <TrailPanel trail={state.sandboxTrail ?? []} t={t} isDark={isDark} />}
          {tab === 'runs' && <RunsPanel runs={overview.runs} t={t} isDark={isDark} />}
          {tab === 'lists' && <ListsPanel lists={state.importLists} listSyncLevel={state.listSyncLevel} t={t} isDark={isDark} />}
        </>
      )}
    </Box>
  );
}

// ── Movies the agent added ───────────────────────────────────────────
function MoviesPanel({ movies, t, isDark }: { movies: TrackedMovie[]; t: HearthTokens; isDark: boolean }) {
  const sorted = useMemo(() => [...movies].sort((a, b) => (releaseDate(a) ?? '9999').localeCompare(releaseDate(b) ?? '9999')), [movies]);
  return (
    <Panel t={t} sx={{ overflow: 'hidden' }}>
      <Box sx={{ p: 2, pb: 0 }}>
        <SectionTitle title="Movies the agent added" detail="Everything in Radarr with the agent's tag, soonest release first. Remove the tag in Radarr to take a movie off this list." t={t} />
      </Box>
      {sorted.length === 0 ? (
        <EmptyState title="Nothing added yet" detail="Movies show up here after the first live run adds them." t={t} />
      ) : (
        <TableContainer sx={{ borderTop: `1px solid ${t.line}` }}>
          <Table size="small" aria-label="Movies added by the agent">
            <TableHead>
              <TableRow>
                {['Movie', 'Folder', 'Release', 'Status', 'Latest Radarr event', 'Added'].map((label) => (
                  <TableCell key={label} sx={headSx(t)}>{label}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {sorted.map((movie) => {
                const stage = stageLabel(movie);
                const release = releaseDate(movie);
                return (
                  <TableRow key={movie.radarrId ?? movie.title} hover sx={{ '& td': { borderColor: t.line } }}>
                    <TableCell sx={{ minWidth: 220 }}>
                      <Typography sx={cellText(t, true)}>{movie.title}{movie.year ? ` (${movie.year})` : ''}</Typography>
                      {movie.hasFile && (
                        <Typography sx={{ color: t.muted, fontSize: '0.64rem' }}>{[movie.quality, fmtBytes(movie.sizeBytes)].filter(Boolean).join(' · ')}</Typography>
                      )}
                    </TableCell>
                    <TableCell><Typography sx={cellText(t)}>{folderLabel(movie.folder)}</Typography></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Typography sx={cellText(t)}>{release ? fmtDate(release) : 'TBA'}</Typography>
                      <Typography sx={{ color: t.muted, fontSize: '0.64rem' }}>
                        {movie.inCinemas ? 'in theaters' : movie.digitalRelease ? 'digital' : movie.physicalRelease ? 'disc' : ''}
                        {movie.inCinemas && movie.digitalRelease ? ` · digital ${fmtDate(movie.digitalRelease)}` : ''}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <StatusChip label={stage.label} tone={stage.tone} t={t} isDark={isDark} />
                      {movie.queue?.timeLeft && <Typography sx={{ color: t.muted, fontSize: '0.64rem', mt: 0.3 }}>{movie.queue.timeLeft} left</Typography>}
                    </TableCell>
                    <TableCell sx={{ minWidth: 200 }}>
                      {movie.lastEvent ? (
                        <>
                          <Typography sx={cellText(t)}>{eventLabel(movie.lastEvent.type)}{movie.lastEvent.date ? `, ${fmtDate(movie.lastEvent.date)}` : ''}</Typography>
                          <Typography title={movie.lastEvent.source} sx={{ color: t.muted, fontSize: '0.64rem', maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{movie.lastEvent.source}</Typography>
                        </>
                      ) : <Typography sx={{ color: t.muted, fontSize: '0.7rem' }}>None yet</Typography>}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography sx={cellText(t)}>{fmtDate(movie.added)}</Typography></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Panel>
  );
}

// ── qBittorrent downloads ────────────────────────────────────────────
function DownloadsPanel({ downloads, t, isDark }: { downloads: Downloads | null; t: HearthTokens; isDark: boolean }) {
  const [scope, setScope] = useState<'active' | 'all'>('active');
  const torrents = useMemo(() => {
    const all = [...(downloads?.torrents ?? [])].sort((a, b) => {
      const activeA = torrentStage(a).active ? 0 : 1;
      const activeB = torrentStage(b).active ? 0 : 1;
      return activeA - activeB || (b.addedAt ?? 0) - (a.addedAt ?? 0);
    });
    return scope === 'active' ? all.filter((torrent) => torrentStage(torrent).active) : all;
  }, [downloads, scope]);
  const activeCount = (downloads?.torrents ?? []).filter((torrent) => torrentStage(torrent).active).length;

  if (!downloads?.configured) {
    return (
      <Panel t={t}>
        <EmptyState title="qBittorrent isn't connected" detail="Add qbittorrentUrl and qbittorrentApiKey to the agent's config.json to show downloads here." t={t} />
      </Panel>
    );
  }
  return (
    <Panel t={t} sx={{ overflow: 'hidden' }}>
      <Box sx={{ p: 2, pb: 1 }}>
        <SectionTitle
          title="qBittorrent downloads"
          detail={<>As of {fmtDate(downloads.observedAt, true)}. ↓ {fmtSpeed(downloads.dlSpeed)} · ↑ {fmtSpeed(downloads.upSpeed)} · {fmtBytes(downloads.dlSession)} down and {fmtBytes(downloads.upSession)} up since qBittorrent started.</>}
          action={
            <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <StatusChip label={downloads.connectionStatus || 'unknown'} tone={downloads.connectionStatus === 'connected' ? 'good' : 'warn'} t={t} isDark={isDark} />
              <ToggleButtonGroup size="small" exclusive value={scope} onChange={(_e, next: 'active' | 'all' | null) => next && setScope(next)} aria-label="Which downloads" sx={toggleGroupSx(t)}>
                <ToggleButton value="active">In progress ({activeCount})</ToggleButton>
                <ToggleButton value="all">All ({downloads.torrents.length})</ToggleButton>
              </ToggleButtonGroup>
            </Box>
          }
          t={t}
        />
        {downloads.error && <Typography sx={{ color: toneColor('bad', isDark, t), fontSize: '0.74rem' }}>qBittorrent could not be read: {downloads.error}</Typography>}
      </Box>
      {torrents.length === 0 ? (
        <EmptyState title={scope === 'active' ? 'Nothing downloading' : 'No torrents'} detail={scope === 'active' ? 'Finished downloads that are still seeding are under All.' : 'qBittorrent has no torrents.'} t={t} />
      ) : (
        <TableContainer sx={{ borderTop: `1px solid ${t.line}` }}>
          <Table size="small" aria-label="qBittorrent downloads">
            <TableHead>
              <TableRow>
                {['Download', 'Status', 'Progress', 'Size', 'Speed', 'Time left', 'Ratio', 'Added'].map((label) => (
                  <TableCell key={label} align={['Size', 'Speed', 'Time left', 'Ratio'].includes(label) ? 'right' : 'left'} sx={headSx(t)}>{label}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {torrents.map((torrent, index) => {
                const stage = torrentStage(torrent);
                return (
                  <TableRow key={`${torrent.name}-${torrent.addedAt ?? index}`} hover sx={{ '& td': { borderColor: t.line } }}>
                    <TableCell sx={{ minWidth: 260 }}>
                      <Typography title={torrent.name} sx={{ ...cellText(t, true), maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{torrent.name}</Typography>
                      <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', mt: 0.3, flexWrap: 'wrap' }}>
                        {torrent.agentPick && <StatusChip label="agent pick" tone="info" t={t} isDark={isDark} />}
                        <Typography sx={{ color: t.muted, fontSize: '0.64rem' }}>
                          {[torrent.movie, torrent.category && `category ${torrent.category}`].filter(Boolean).join(' · ') || 'Not linked to a Radarr movie'}
                        </Typography>
                      </Box>
                    </TableCell>
                    <TableCell><StatusChip label={stage.label} tone={stage.tone} t={t} isDark={isDark} /></TableCell>
                    <TableCell sx={{ minWidth: 140 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <LinearProgress
                          variant="determinate"
                          value={Math.max(0, Math.min(100, torrent.progress ?? 0))}
                          aria-label={`${Math.round(torrent.progress ?? 0)}% downloaded`}
                          sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: t.surface, '& .MuiLinearProgress-bar': { borderRadius: 3, bgcolor: toneColor(stage.tone === 'neutral' ? 'info' : stage.tone, isDark, t) } }}
                        />
                        <Typography sx={{ ...cellText(t), minWidth: 36, textAlign: 'right' }}>{Math.round(torrent.progress ?? 0)}%</Typography>
                      </Box>
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><Typography sx={cellText(t)}>{fmtBytes(torrent.sizeBytes)}</Typography></TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Typography sx={cellText(t)}>↓ {fmtSpeed(torrent.dlSpeed)}</Typography>
                      <Typography sx={{ color: t.muted, fontSize: '0.64rem' }}>↑ {fmtSpeed(torrent.upSpeed)}</Typography>
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><Typography sx={cellText(t)}>{stage.active ? fmtEta(torrent.etaSeconds) : 'done'}</Typography></TableCell>
                    <TableCell align="right"><Typography sx={cellText(t)}>{torrent.ratio == null ? '—' : torrent.ratio.toFixed(2)}</Typography></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography sx={cellText(t)}>{fmtDate(torrent.addedAt, true)}</Typography></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Panel>
  );
}

// ── Sandbox: TinyMediaManager, then move ─────────────────────────────
function SandboxPanel({ sandbox, moves, t, isDark }: { sandbox: SandboxInfo | null; moves: SandboxMove[]; t: HearthTokens; isDark: boolean }) {
  const items = useMemo(() => {
    const order = ['error', 'needs tag', 'ready', 'relinked', 'sent to TMM', 'moved', 'waiting'];
    return [...(sandbox?.items ?? [])].sort((a, b) => order.indexOf(a.step) - order.indexOf(b.step) || a.title.localeCompare(b.title));
  }, [sandbox]);

  return (
    <>
      <Panel t={t} sx={{ overflow: 'hidden', mb: 2 }}>
        <Box sx={{ p: 2, pb: 1 }}>
          <SectionTitle
            title="In Sandbox now"
            detail={sandbox
              ? <>As of {fmtDate(sandbox.observedAt, true)}. Radarr imports into Sandbox, TinyMediaManager renames the folder and adds artwork and an .nfo, then Radarr moves it to the folder its dest-… tag names. One step per 15-minute pass.</>
              : "The Sandbox processor hasn't reported yet. Turn it on with sandbox.enabled in the agent's config.json."}
            t={t}
          />
        </Box>
        {items.length === 0 ? (
          <EmptyState title="Sandbox is clear" detail="No Radarr movies are waiting in Sandbox." t={t} />
        ) : (
          <TableContainer sx={{ borderTop: `1px solid ${t.line}` }}>
            <Table size="small" aria-label="Movies in Sandbox">
              <TableHead>
                <TableRow>
                  {['Movie', 'Step', 'Going to', 'Note'].map((label) => (
                    <TableCell key={label} sx={headSx(t)}>{label}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((item) => {
                  const step = sandboxStep(item.step);
                  return (
                    <TableRow key={item.radarrId ?? item.title} hover sx={{ '& td': { borderColor: t.line } }}>
                      <TableCell sx={{ minWidth: 220 }}><Typography sx={cellText(t, true)}>{item.title}</Typography></TableCell>
                      <TableCell>
                        <StatusChip label={step.label} tone={step.tone} t={t} isDark={isDark} />
                        <Typography sx={{ color: t.muted, fontSize: '0.64rem', mt: 0.3 }}>{step.detail}</Typography>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Typography sx={cellText(t)}>{item.dest ? SANDBOX_DEST_LABEL[item.dest] ?? item.dest : 'No tag'}</Typography>
                      </TableCell>
                      <TableCell sx={{ minWidth: 220 }}><Typography sx={{ color: t.inkSoft, fontSize: '0.68rem' }}>{item.note || '—'}</Typography></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Panel>

      <Panel t={t} sx={{ overflow: 'hidden' }}>
        <Box sx={{ p: 2, pb: 1 }}>
          <SectionTitle title="Moved out of Sandbox" detail="Movies the processor sent to their folder, newest first." t={t} />
        </Box>
        {moves.length === 0 ? (
          <EmptyState title="Nothing moved yet" detail="Movies show up here once TinyMediaManager has processed them and Radarr moves them." t={t} />
        ) : (
          <TableContainer sx={{ borderTop: `1px solid ${t.line}` }}>
            <Table size="small" aria-label="Movies moved out of Sandbox">
              <TableHead>
                <TableRow>
                  {['Movie', 'Moved to', 'When'].map((label) => (
                    <TableCell key={label} sx={headSx(t)}>{label}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {moves.map((move) => (
                  <TableRow key={`${move.radarrId ?? move.title}-${move.dest}`} sx={{ '& td': { borderColor: t.line } }}>
                    <TableCell sx={{ minWidth: 220 }}><Typography sx={cellText(t, true)}>{move.title}</Typography></TableCell>
                    <TableCell><Typography sx={cellText(t)}>{SANDBOX_DEST_LABEL[move.dest] ?? move.dest}</Typography></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography sx={cellText(t)}>{fmtDate(move.at, true)}</Typography></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Panel>
    </>
  );
}

// ── Trail: everything that happened to each movie ──────────────────
function TrailPanel({ trail, t, isDark }: { trail: TrailEvent[]; t: HearthTokens; isDark: boolean }) {
  const [query, setQuery] = useState('');
  // One group per movie, the movie with the newest event first; events oldest first so they read as a story.
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byMovie = new Map<string, TrailEvent[]>();
    for (const e of trail) {
      if (q && !e.title.toLowerCase().includes(q)) continue;
      const key = String(e.radarrId ?? e.title);
      byMovie.set(key, [...(byMovie.get(key) ?? []), e]);
    }
    return [...byMovie.entries()]
      .map(([key, events]) => ({ key, title: events[0].title, latest: Math.max(...events.map((e) => e.at)), events: [...events].sort((a, b) => a.at - b.at) }))
      .sort((a, b) => b.latest - a.latest);
  }, [trail, query]);

  return (
    <Panel t={t} sx={{ overflow: 'hidden' }}>
      <Box sx={{ p: 2, pb: 1, display: 'flex', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <SectionTitle
          title="Trail"
          detail="What happened to each movie: Radarr grabbed it, qBittorrent downloaded it, Radarr imported it, TinyMediaManager processed it, Radarr moved it, and the check that it's in Radarr with its file on disk. The full log, with full paths, is sandbox.log next to the agent."
          t={t}
        />
        <TextField size="small" placeholder="Find a movie" value={query} onChange={(e) => setQuery(e.target.value)} inputProps={{ 'aria-label': 'Find a movie in the trail' }} sx={{ minWidth: 220 }} />
      </Box>
      {groups.length === 0 ? (
        <EmptyState title={trail.length ? 'No matching movies' : 'No trail yet'} detail={trail.length ? 'Try another title.' : 'Events show up here after the next 15-minute pass.'} t={t} />
      ) : (
        <TableContainer sx={{ borderTop: `1px solid ${t.line}` }}>
          <Table size="small" aria-label="Movie trail">
            <TableHead>
              <TableRow>
                {['When', 'What happened', 'Detail'].map((label) => (
                  <TableCell key={label} sx={headSx(t)}>{label}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {groups.map((group) => (
                <Fragment key={group.key}>
                  <TableRow sx={{ '& td': { borderColor: t.line, bgcolor: t.surface } }}>
                    <TableCell colSpan={3}><Typography sx={cellText(t, true)}>{group.title}</Typography></TableCell>
                  </TableRow>
                  {group.events.map((e, i) => {
                    const label = trailEvent(e.event);
                    return (
                      <TableRow key={`${e.at}-${e.event}-${i}`} sx={{ '& td': { borderColor: t.line } }}>
                        <TableCell sx={{ whiteSpace: 'nowrap', pl: 3 }}><Typography sx={cellText(t)}>{fmtDate(e.at, true)}</Typography></TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}><StatusChip label={label.label} tone={label.tone} t={t} isDark={isDark} /></TableCell>
                        <TableCell sx={{ minWidth: 260 }}><Typography sx={{ color: t.inkSoft, fontSize: '0.68rem', wordBreak: 'break-word' }}>{e.detail || '—'}</Typography></TableCell>
                      </TableRow>
                    );
                  })}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Panel>
  );
}

// ── Runs ─────────────────────────────────────────────────────────────
function RunsPanel({ runs, t, isDark }: { runs: AgentRunSummary[]; t: HearthTokens; isDark: boolean }) {
  const [open, setOpen] = useState<string | null>(runs[0]?.runId ?? null);
  return (
    <Panel t={t} sx={{ overflow: 'hidden' }}>
      <Box sx={{ p: 2, pb: 1 }}>
        <SectionTitle title="Runs" detail="Each run and what it decided. Open a run to see every pick, near miss and why." t={t} />
      </Box>
      {runs.length === 0 && <EmptyState title="No runs reported" detail="Runs appear after the agent posts its first report." t={t} />}
      {runs.map((run) => {
        const expanded = open === run.runId;
        return (
          <Box key={run.runId} sx={{ borderTop: `1px solid ${t.line}` }}>
            <Box
              component="button"
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : run.runId)}
              sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', px: 2, py: 1.1, display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap', '&:hover': { bgcolor: t.surface }, '&:focus-visible': { outline: `2px solid ${t.rust}`, outlineOffset: -2 } }}
            >
              <Box sx={{ color: t.muted, transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }}><ExpandIcon fontSize="small" /></Box>
              <Typography sx={{ color: t.ink, fontSize: '0.8rem', fontWeight: 750, minWidth: 150 }}>{fmtDate(run.startedAt, true)}</Typography>
              <StatusChip label={run.mode === 'live' ? 'live' : 'dry run'} tone={run.mode === 'live' ? 'info' : 'neutral'} t={t} isDark={isDark} />
              <Typography sx={{ color: t.inkSoft, fontSize: '0.74rem' }}>
                {fmtNumber(run.candidates)} checked · {fmtNumber(run.picked)} picked{run.mode === 'live' ? ` · ${fmtNumber(run.added)} added` : ''}
              </Typography>
              {run.failed > 0 && <StatusChip label={`${run.failed} failed`} tone="bad" t={t} isDark={isDark} />}
              {run.error && <StatusChip label="error" tone="bad" t={t} isDark={isDark} />}
            </Box>
            {expanded && <RunDetail runId={run.runId} t={t} isDark={isDark} />}
          </Box>
        );
      })}
    </Panel>
  );
}

function RunDetail({ runId, t, isDark }: { runId: string; t: HearthTokens; isDark: boolean }) {
  const [run, setRun] = useState<AgentRunDetail | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    apiClient.get<{ run: AgentRunDetail }>(`/api/radarr-agent/runs/${encodeURIComponent(runId)}`)
      .then((body) => { if (active) setRun(body.run); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [runId]);

  if (failed) return <Typography sx={{ px: 2, pb: 2, color: toneColor('bad', isDark, t), fontSize: '0.75rem' }}>This run's details could not be loaded.</Typography>;
  if (!run) return <Box sx={{ px: 2, pb: 2 }}><Skeleton height={80} /></Box>;

  const picked = run.candidates.filter((c) => ['add', 'ADDED', 'FAILED'].includes(c.decision)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const near = run.candidates.filter((c) => ['below threshold', 'deferred'].includes(c.decision)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const skipped = new Map<string, number>();
  for (const c of run.candidates.filter((c) => c.decision === 'skip')) skipped.set(c.why || 'other', (skipped.get(c.why || 'other') ?? 0) + 1);

  return (
    <Box sx={{ px: 2, pb: 2 }}>
      <Typography sx={{ color: t.muted, fontSize: '0.7rem', mb: 1.25 }}>
        Release window {fmtDate(run.settings.windowFrom)} to {fmtDate(run.settings.windowTo)} · score {run.settings.minScore} or more · at most {run.settings.maxAdds} per run
        · {run.settings.qualityProfile}, available when {run.settings.minimumAvailability} · sources: {fmtNumber(run.sources.discover)} trending/popular, {fmtNumber(run.sources.franchise)} franchise
        {run.sources.lookupFailures ? ` (${run.sources.lookupFailures} lookups failed)` : ''}
      </Typography>
      {run.error && <Typography sx={{ color: toneColor('bad', isDark, t), fontSize: '0.74rem', mb: 1 }}>Run error: {run.error}</Typography>}
      <CandidateTable title={run.mode === 'live' ? 'Picked' : 'Would add'} rows={picked} mode={run.mode} t={t} isDark={isDark} empty="Nothing new met the threshold." />
      {near.length > 0 && <CandidateTable title="Near misses" rows={near} mode={run.mode} t={t} isDark={isDark} />}
      {skipped.size > 0 && (
        <Box sx={{ mt: 1.5 }}>
          <Typography sx={{ color: t.ink, fontSize: '0.76rem', fontWeight: 800, mb: 0.5 }}>Skipped</Typography>
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
            {[...skipped.entries()].sort((a, b) => b[1] - a[1]).map(([why, count]) => (
              <StatusChip key={why} label={`${why}: ${count}`} tone="neutral" t={t} isDark={isDark} />
            ))}
          </Box>
        </Box>
      )}
    </Box>
  );
}

function CandidateTable({ title, rows, mode, t, isDark, empty }: {
  title: string;
  rows: AgentRunDetail['candidates'];
  mode: 'dry-run' | 'live';
  t: HearthTokens;
  isDark: boolean;
  empty?: string;
}) {
  return (
    <Box sx={{ mt: 1 }}>
      <Typography sx={{ color: t.ink, fontSize: '0.76rem', fontWeight: 800, mb: 0.5 }}>{title}</Typography>
      {rows.length === 0 ? <Typography sx={{ color: t.muted, fontSize: '0.72rem' }}>{empty}</Typography> : (
        <TableContainer sx={{ border: `1px solid ${t.line}`, borderRadius: 2 }}>
          <Table size="small" aria-label={title}>
            <TableHead>
              <TableRow>
                {['Movie', 'Release', 'Folder', 'Score', 'Result', 'Why'].map((label) => (
                  <TableCell key={label} align={label === 'Score' ? 'right' : 'left'} sx={headSx(t)}>{label}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((c) => {
                const decision = decisionLabel(c.decision, mode);
                return (
                  <TableRow key={`${c.tmdbId}-${c.title}`} sx={{ '& td': { borderColor: t.line } }}>
                    <TableCell sx={{ minWidth: 200 }}>
                      <Typography sx={cellText(t, true)}>{c.title}{c.year ? ` (${c.year})` : ''}</Typography>
                      <Typography sx={{ color: t.muted, fontSize: '0.64rem' }}>{[c.franchise, c.studio].filter(Boolean).join(' · ')}</Typography>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography sx={cellText(t)}>{c.release ? fmtDate(c.release) : 'TBA'}</Typography></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography sx={cellText(t)}>{FOLDER_LABEL[c.dest] ?? '—'}</Typography></TableCell>
                    <TableCell align="right"><Typography sx={cellText(t, true)}>{c.score ?? '—'}</Typography></TableCell>
                    <TableCell><StatusChip label={decision.label} tone={decision.tone} t={t} isDark={isDark} /></TableCell>
                    <TableCell sx={{ minWidth: 260 }}><Typography sx={{ color: t.inkSoft, fontSize: '0.68rem' }}>{c.why}</Typography></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  );
}

// ── Import lists ─────────────────────────────────────────────────────
function ListsPanel({ lists, listSyncLevel, t, isDark }: { lists: ImportListInfo[]; listSyncLevel: string; t: HearthTokens; isDark: boolean }) {
  return (
    <Panel t={t} sx={{ overflow: 'hidden' }}>
      <Box sx={{ p: 2, pb: 0 }}>
        <SectionTitle
          title="Radarr import lists"
          detail={<>Lists with auto-add off only feed the agent; lists with auto-add on add movies by themselves. List sync is <b>{listSyncLevel || 'unknown'}</b>{listSyncLevel === 'disabled' ? ', so nothing is ever removed because it dropped off a list.' : '. Radarr may remove or unmonitor movies that drop off a list.'}</>}
          t={t}
        />
      </Box>
      {lists.length === 0 ? <EmptyState title="No import lists" detail="Radarr has no import lists configured." t={t} /> : (
        <TableContainer sx={{ borderTop: `1px solid ${t.line}` }}>
          <Table size="small" aria-label="Radarr import lists">
            <TableHead>
              <TableRow>
                {['List', 'Source', 'Enabled', 'Adds by itself', 'Folder / profile', 'Items now'].map((label) => (
                  <TableCell key={label} align={label === 'Items now' ? 'right' : 'left'} sx={headSx(t)}>{label}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {lists.map((list) => (
                <TableRow key={list.id ?? list.name} sx={{ '& td': { borderColor: t.line } }}>
                  <TableCell sx={{ minWidth: 220 }}><Typography sx={cellText(t, true)}>{list.name}</Typography></TableCell>
                  <TableCell><Typography sx={cellText(t)}>{[list.type, list.listType].filter(Boolean).join(' · ')}</Typography></TableCell>
                  <TableCell><StatusChip label={list.enabled ? 'on' : 'off'} tone={list.enabled ? 'good' : 'neutral'} t={t} isDark={isDark} /></TableCell>
                  <TableCell>
                    <StatusChip label={list.autoAdd ? 'yes' : 'no, feed only'} tone={list.autoAdd ? 'warn' : 'neutral'} t={t} isDark={isDark} />
                    {list.autoAdd && list.searchOnAdd && <Typography sx={{ color: t.muted, fontSize: '0.64rem', mt: 0.3 }}>searches when added</Typography>}
                  </TableCell>
                  <TableCell>
                    <Typography sx={cellText(t)}>{folderLabel(list.folder)}</Typography>
                    <Typography sx={{ color: t.muted, fontSize: '0.64rem' }}>{[list.qualityProfile, list.minimumAvailability && `available when ${list.minimumAvailability}`].filter(Boolean).join(' · ')}</Typography>
                  </TableCell>
                  <TableCell align="right"><Typography sx={cellText(t, true)}>{fmtNumber(list.feedCount)}</Typography></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Panel>
  );
}
