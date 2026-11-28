import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import RefreshIcon from '@mui/icons-material/Refresh';
import { apiClient } from '../services/apiClient';
import { useUserPermissions } from '../context/UserPermissionsContext';
import vaultTemplate from './vaultTemplate.html?raw';

interface VaultData {
  generatedAt: number;
  scannedAt: number;
  complete: boolean;
  failedLibraries?: string[];
  snapshot: { status: string; added: number; moved: number; removed: number; returned: number; note: string | null } | null;
  movies: unknown[];
  k4: unknown[];
  missing: unknown[];
}

/** Embed JSON in a <script> block without letting a title close the tag. */
const jsonBlock = (id: string, value: unknown) =>
  `<script type="application/json" id="${id}">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>\n`;

/** The Vault page as one self-contained HTML document: the same file Marquee shows and emails. */
export function buildVaultDocument(data: VaultData) {
  const blocks = jsonBlock('d-meta', { generatedAt: data.generatedAt, scannedAt: data.scannedAt })
    + jsonBlock('d-movies', data.movies)
    + jsonBlock('d-4k', data.k4)
    + jsonBlock('d-missing', data.missing);
  const scriptAt = vaultTemplate.lastIndexOf('<script>');
  const body = vaultTemplate.slice(0, scriptAt) + blocks + vaultTemplate.slice(scriptAt);
  const headEnd = body.indexOf('<header class="top">');
  return '<!doctype html>\n<html lang="en">\n<head>\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
    + body.slice(0, headEnd) + '</head>\n<body>\n' + body.slice(headEnd) + '\n</body>\n</html>\n';
}

export default function VaultPage() {
  const { hasRole, loading: permissionsLoading } = useUserPermissions();
  const [data, setData] = useState<VaultData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    setError('');
    try {
      setData(await apiClient.get<VaultData>(`/api/vault/library${refresh ? '?refresh=1' : ''}`));
    } catch (reason) {
      const status = (reason as { status?: number }).status;
      setError(status === 403
        ? 'The Vault shows file paths on the NAS, so it needs the duplicate-delete role.'
        : 'The Vault could not read the Plex libraries. Check that Plex is reachable, then refresh.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!permissionsLoading && hasRole('duplicate_delete')) void load();
  }, [permissionsLoading, hasRole, load]);

  const documentHtml = useMemo(() => (data ? buildVaultDocument(data) : ''), [data]);

  const exportCopy = () => {
    if (!documentHtml) return;
    const url = URL.createObjectURL(new Blob([documentHtml], { type: 'text/html' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `The-Movie-Vault-${new Date().toISOString().slice(0, 10)}.html`;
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

  const snapshot = data?.snapshot;
  return <Box sx={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 64px)', minHeight: 600 }}>
    <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap" sx={{ px: { xs: 1.5, md: 3 }, py: 1.5 }}>
      <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
        <Typography variant="h5" fontWeight={800}>The Vault</Typography>
        <Typography variant="body2" color="text.secondary">
          {data
            ? `Read from Plex ${new Date(data.scannedAt).toLocaleString()}`
              + (snapshot ? ` · history: ${snapshot.added} added, ${snapshot.moved} moved, ${snapshot.removed} gone` : '')
            : 'Every movie file in your Plex libraries, with its history.'}
        </Typography>
      </Box>
      <Button startIcon={<RefreshIcon />} onClick={() => void load(true)} disabled={loading}>Refresh from Plex</Button>
      <Button variant="contained" startIcon={<DownloadIcon />} onClick={exportCopy} disabled={!documentHtml}>
        Export email copy
      </Button>
    </Stack>
    {data && !data.complete && <Alert severity="warning" sx={{ mx: { xs: 1.5, md: 3 }, mb: 1 }}>
      {data.failedLibraries?.length
        ? `Plex did not return ${data.failedLibraries.length === 1 ? 'the library' : 'these libraries'}: ${data.failedLibraries.join(', ')}. `
        : 'Some Plex libraries did not load. '}
      Their files are left out of this view and were not marked as gone.
    </Alert>}
    {snapshot?.note && data?.complete && <Alert severity="info" sx={{ mx: { xs: 1.5, md: 3 }, mb: 1 }}>{snapshot.note}</Alert>}
    {error && <Alert severity="error" sx={{ mx: { xs: 1.5, md: 3 }, mb: 1 }}>{error}</Alert>}
    <Box sx={{ flex: 1, position: 'relative', borderTop: '1px solid', borderColor: 'divider' }}>
      {loading && !data && <Stack alignItems="center" justifyContent="center" sx={{ position: 'absolute', inset: 0 }} gap={1}>
        <CircularProgress />
        <Typography color="text.secondary">Reading every Plex movie library…</Typography>
      </Stack>}
      {documentHtml && <Box
        component="iframe"
        title="The Vault"
        srcDoc={documentHtml}
        sandbox="allow-scripts allow-popups"
        allow="clipboard-write"
        sx={{ border: 0, width: '100%', height: '100%', display: 'block', opacity: loading ? 0.6 : 1 }}
      />}
    </Box>
  </Box>;
}
