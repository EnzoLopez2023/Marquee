import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import DownloadIcon from '@mui/icons-material/Download';
import { apiClient } from '../services/apiClient';
import { useUserPermissions } from '../context/UserPermissionsContext';
import vaultTemplate from './vaultTemplate.html?raw';

interface SnapshotDay { day: string; takenAt: number; source: string; complete: boolean }

interface VaultData {
  empty: boolean;
  taking: boolean;
  timeZone: string;
  snapshotHour: number;
  generatedAt: number;
  days: SnapshotDay[];
  series: unknown[];
  day?: string;
  scannedAt?: number;
  source?: string;
  complete?: boolean;
  failedLibraries?: string[];
  changes?: unknown;
  movies?: unknown[];
  k4?: unknown[];
  missing?: unknown[];
}

/** Embed JSON in a <script> block without letting a title close the tag. */
const jsonBlock = (id: string, value: unknown) =>
  `<script type="application/json" id="${id}">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>\n`;

/** The Vault page as one self-contained HTML document: the same file Marquee shows and emails. */
export function buildVaultDocument(data: VaultData) {
  const blocks = jsonBlock('d-meta', { generatedAt: data.generatedAt, scannedAt: data.scannedAt, day: data.day, timeZone: data.timeZone })
    + jsonBlock('d-movies', data.movies || [])
    + jsonBlock('d-4k', data.k4 || [])
    + jsonBlock('d-missing', data.missing || [])
    + jsonBlock('d-changes', data.changes || null)
    + jsonBlock('d-series', data.series || []);
  const scriptAt = vaultTemplate.lastIndexOf('<script>');
  const body = vaultTemplate.slice(0, scriptAt) + blocks + vaultTemplate.slice(scriptAt);
  const headEnd = body.indexOf('<header class="top">');
  return '<!doctype html>\n<html lang="en">\n<head>\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
    + body.slice(0, headEnd) + '</head>\n<body>\n' + body.slice(headEnd) + '\n</body>\n</html>\n';
}

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const hourLabel = (hour: number) => new Date(Date.UTC(2000, 0, 1, hour)).toLocaleTimeString(undefined, {
  hour: 'numeric', timeZone: 'UTC',
});

export default function VaultPage() {
  const { hasRole, loading: permissionsLoading } = useUserPermissions();
  const [data, setData] = useState<VaultData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [taking, setTaking] = useState(false);
  const [day, setDay] = useState('');

  const load = useCallback(async (wanted = '') => {
    setLoading(true);
    setError('');
    try {
      const next = await apiClient.get<VaultData>(`/api/vault/library${wanted ? `?day=${encodeURIComponent(wanted)}` : ''}`);
      setData(next);
      setDay(next.day || '');
    } catch (reason) {
      const status = (reason as { status?: number }).status;
      setError(status === 403
        ? 'The Vault shows file paths on the NAS, so it needs the duplicate-delete role.'
        : 'The Vault snapshot could not be loaded. Try again in a moment.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!permissionsLoading && hasRole('duplicate_delete')) void load();
  }, [permissionsLoading, hasRole, load]);

  const snapshotNow = async () => {
    setTaking(true);
    setError('');
    try {
      await apiClient.post('/api/vault/snapshot', {});
      await load();
    } catch {
      setError('Marquee could not read the Plex libraries for a snapshot. Check that Plex is reachable, then try again.');
    } finally {
      setTaking(false);
    }
  };

  const documentHtml = useMemo(() => (data && !data.empty ? buildVaultDocument(data) : ''), [data]);

  const exportCopy = () => {
    if (!documentHtml) return;
    const url = URL.createObjectURL(new Blob([documentHtml], { type: 'text/html' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `The-Movie-Vault-${data?.day || new Date().toISOString().slice(0, 10)}.html`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  if (!permissionsLoading && !hasRole('duplicate_delete')) {
    return <Box sx={{ maxWidth: 900, mx: 'auto', p: 3 }}>
      <Alert severity="info">The Vault shows file paths on the NAS, so it needs the duplicate-delete role.</Alert>
    </Box>;
  }

  const schedule = data ? `A new snapshot is taken every day after ${hourLabel(data.snapshotHour)} (${data.timeZone}).` : '';
  return <Box sx={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 64px)', minHeight: 600 }}>
    <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap" sx={{ px: { xs: 1.5, md: 3 }, py: 1.5 }}>
      <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
        <Typography variant="h5" fontWeight={800}>The Vault</Typography>
        <Typography variant="body2" color="text.secondary">
          {data && !data.empty && data.scannedAt
            ? `Snapshot of ${new Date(data.scannedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
              + `${data.source === 'manual' ? ' (taken by hand)' : ''}. ${schedule}`
            : 'A daily snapshot of every movie file in your Plex libraries, with its history.'}
        </Typography>
      </Box>
      {data && data.days.length > 0 && <TextField
        select size="small" label="Day" value={day} sx={{ minWidth: 190 }}
        onChange={(event) => { setDay(event.target.value); void load(event.target.value); }}
        disabled={loading || taking}
      >
        {data.days.map((option) => <MenuItem key={option.day} value={option.day}>
          {dayLabel(option.day)}{option.complete ? '' : ' (partial)'}
        </MenuItem>)}
      </TextField>}
      <Button startIcon={taking ? <CircularProgress size={16} /> : <CameraAltIcon />} onClick={() => void snapshotNow()} disabled={taking || loading}
        title="Read every Plex movie library now and replace today's snapshot">
        {taking ? 'Reading Plex…' : 'Snapshot now'}
      </Button>
      <Button variant="contained" startIcon={<DownloadIcon />} onClick={exportCopy} disabled={!documentHtml}>
        Export email copy
      </Button>
    </Stack>
    {data && !data.empty && data.complete === false && <Alert severity="warning" sx={{ mx: { xs: 1.5, md: 3 }, mb: 1 }}>
      {data.failedLibraries?.length
        ? `Plex did not return ${data.failedLibraries.length === 1 ? 'the library' : 'these libraries'}: ${data.failedLibraries.join(', ')}. `
        : 'Some Plex libraries did not load. '}
      Their files are left out of this snapshot and were not marked as gone. Marquee retries within the hour.
    </Alert>}
    {error && <Alert severity="error" sx={{ mx: { xs: 1.5, md: 3 }, mb: 1 }}>{error}</Alert>}
    <Box sx={{ flex: 1, position: 'relative', borderTop: '1px solid', borderColor: 'divider' }}>
      {loading && !data && <Stack alignItems="center" justifyContent="center" sx={{ position: 'absolute', inset: 0 }} gap={1}>
        <CircularProgress />
        <Typography color="text.secondary">Loading the latest snapshot…</Typography>
      </Stack>}
      {data?.empty && <Stack alignItems="center" justifyContent="center" sx={{ position: 'absolute', inset: 0, p: 3, textAlign: 'center' }} gap={1.5}>
        <Typography variant="h6">No snapshot yet</Typography>
        <Typography color="text.secondary" sx={{ maxWidth: 520 }}>
          {data.taking ? 'Marquee is reading the Plex libraries for the first snapshot. This takes a minute.' : `${schedule} You can also take the first one now.`}
        </Typography>
        <Button variant="contained" startIcon={<CameraAltIcon />} onClick={() => void snapshotNow()} disabled={taking}>
          {taking ? 'Reading Plex…' : 'Take the first snapshot'}
        </Button>
      </Stack>}
      {documentHtml && <Box
        component="iframe"
        title="The Vault"
        srcDoc={documentHtml}
        sandbox="allow-scripts allow-popups"
        allow="clipboard-write"
        sx={{ border: 0, width: '100%', height: '100%', display: 'block', opacity: loading || taking ? 0.6 : 1 }}
      />}
    </Box>
  </Box>;
}
