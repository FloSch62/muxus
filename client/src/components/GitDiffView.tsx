import { useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useQueries } from '@tanstack/react-query';
import { fetchSourceControlFile, type SourceControlFile } from '../api/source-control.js';
import { languageForPath } from '../editor/language-detection.js';
import { fileFallbackText, filePreviewKindName } from '../file-preview.js';
import { loadMonacoDiffEditor } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';
import { diffTabFile, type DiffSide, type DiffTab } from '../source-control.js';
import { FilePreview } from './FilePreview.js';
import { formatSize } from './TransferProgress.js';

const MonacoDiffEditor = lazyReady(loadMonacoDiffEditor, (module) => module.MonacoDiffEditor);

function sideText(response: SourceControlFile | undefined): string {
  return response?.status === 'ok' ? response.text : '';
}

/** Why a version cannot be displayed. */
function sideProblem(response: SourceControlFile | undefined, label: string): string | undefined {
  if (response?.status === 'binary') return `${label} is a binary file.`;
  if (response?.status === 'too-large') {
    return `${label} is ${(response.bytes / 1024 / 1024).toFixed(1)} MiB, larger than can be compared.`;
  }
  return undefined;
}

/**
 * The session's read-only comparison. Both text and previews come from the
 * requested Git versions, including when there is no working copy.
 */
export function GitDiffView({
  diff,
  inline,
  active,
}: {
  diff: DiffTab;
  inline: boolean;
  /** In front of the focused pane, so it takes focus. */
  active: boolean;
}) {
  const { target, root, request } = diff;
  const sides: (DiffSide | undefined)[] = [request.original, request.modified];
  const results = useQueries({
    queries: sides.map((side) => ({
      queryKey: ['source-control-file', target, root, side?.path, side?.version],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        side
          ? fetchSourceControlFile(target, root, side.path, side.version, signal)
          : Promise.resolve<SourceControlFile>({ status: 'missing' }),
      // A working tree file and the index change under the view; commits never do.
      staleTime:
        side?.version.kind === 'worktree' || (side?.version.kind === 'rev' && side.version.rev === '')
          ? 0
          : Infinity,
      retry: false,
    })),
  });
  const [original, modified] = results;
  const loading = results.some((result) => result.isPending);
  const error = results.find((result) => result.error)?.error;
  if (loading) return <Loading />;
  if (!error && results.some((result) => result.data?.status === 'preview')) {
    return (
      <Stack
        direction={inline ? 'column' : 'row'}
        divider={<Divider orientation={inline ? 'horizontal' : 'vertical'} flexItem />}
        sx={{ height: '100%' }}
      >
        {results.map(({ data, dataUpdatedAt }, index) => {
          const side = sides[index];
          if (!side || !data || data.status === 'missing') return null;
          return <PreviewSide key={`${index}-${dataUpdatedAt}`} side={side} file={data} />;
        })}
      </Stack>
    );
  }
  const problems = [
    sideProblem(original?.data, request.original?.label ?? 'The original'),
    sideProblem(modified?.data, request.modified?.label ?? 'The changed file'),
  ].filter((problem) => !!problem);
  if (error || problems.length > 0) {
    return (
      <Stack spacing={1} sx={{ p: 2 }}>
        {error ? <Alert severity="error">{error instanceof Error ? error.message : String(error)}</Alert> : null}
        {problems.map((problem) => (
          <Alert key={problem} severity="info">
            {problem}
          </Alert>
        ))}
      </Stack>
    );
  }
  return (
    <MonacoDiffEditor
      fallback={<Loading />}
      original={sideText(original?.data)}
      modified={sideText(modified?.data)}
      language={languageForPath(diffTabFile(diff), sideText(modified?.data))}
      label={request.title}
      inline={inline}
      active={active}
    />
  );
}

function Loading() {
  return (
    <Stack sx={{ height: '100%', alignItems: 'center', justifyContent: 'center' }}>
      <CircularProgress size={22} />
    </Stack>
  );
}

/** A rename or a change of file type can leave text or an unreadable file opposite a preview. */
function PreviewSide({ side, file }: { side: DiffSide; file: SourceControlFile }) {
  const [detail, setDetail] = useState<string>();
  const [failed, setFailed] = useState(false);
  const version = side.version.kind === 'worktree' ? 'Working tree' : side.version.rev.slice(0, 7) || 'Index';
  const problem =
    failed && file.status === 'preview'
      ? fileFallbackText(side.path, 'preview-failed', { kind: file.format.kind }).detail
      : sideProblem(file, side.label);
  return (
    <Stack sx={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        {problem ? (
          <Alert severity="info" sx={{ m: 2 }}>{problem}</Alert>
        ) : file.status === 'preview' ? (
          <FilePreview
            format={file.format}
            blob={file.blob}
            name={side.label}
            onDetail={setDetail}
            onFailed={() => setFailed(true)}
          />
        ) : (
          <Box component="pre" sx={{ m: 2 }}>{sideText(file)}</Box>
        )}
      </Box>
      <Stack
        direction="row"
        sx={{ alignItems: 'center', px: 1.5, py: 0.5, gap: 1, borderTop: 1, borderColor: 'divider' }}
      >
        <Typography variant="caption" title={side.label} noWrap sx={{ flexShrink: 0 }}>
          {version}
        </Typography>
        {file.status === 'preview' ? (
          <Typography variant="caption" color="textSecondary" noWrap sx={{ ml: 'auto' }}>
            {[filePreviewKindName(file.format.kind), detail, formatSize(file.blob.size)].filter(Boolean).join(' · ')}
          </Typography>
        ) : null}
      </Stack>
    </Stack>
  );
}
