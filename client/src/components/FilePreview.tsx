import { useEffect, useId, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
import type { FilePreviewFormat } from '../file-preview.js';
import { FileTypeIcon } from './FileTypeIcon.js';

/** Each effect owns its URL, including when Strict Mode runs setup and cleanup twice. */
function useObjectUrl(blob: Blob): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

interface ViewerProps {
  blob: Blob;
  name: string;
  /** The bytes are not what the name promised, or nothing here can read them. */
  onFailed: () => void;
  /** Something worth saying beside the file's kind, such as a picture's size. */
  onDetail: (detail: string | undefined) => void;
}

type ImageZoom = 'fit' | 'actual' | 'fill';

function ImageViewer({ blob, name, onFailed, onDetail }: ViewerProps) {
  const theme = useTheme();
  const url = useObjectUrl(blob);
  const [zoom, setZoom] = useState<ImageZoom>('fit');
  const dark = theme.palette.mode === 'dark';
  // Squares behind the picture, so what is transparent reads as transparent.
  const [even, odd] = dark ? ['#2b2f36', '#23262c'] : ['#ffffff', '#e9ebee'];

  const toggle = (event: SyntheticEvent<HTMLImageElement>) => {
    if (zoom !== 'fit') {
      setZoom('fit');
      return;
    }
    const image = event.currentTarget;
    const scaledDown = image.naturalWidth > image.clientWidth + 1 || image.naturalHeight > image.clientHeight + 1;
    setZoom(scaledDown ? 'actual' : 'fill');
  };

  return (
    <Box sx={{ height: '100%', overflow: 'auto', display: 'flex', p: zoom === 'actual' ? 0 : 2 }}>
      <Box
        component="img"
        src={url}
        alt={name}
        draggable={false}
        title={zoom === 'fit' ? 'Click to enlarge' : 'Click to fit'}
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          onDetail(naturalWidth && naturalHeight ? `${naturalWidth} × ${naturalHeight}` : undefined);
        }}
        onError={onFailed}
        onClick={toggle}
        sx={{
          // Auto margins keep it centered while it fits and in reach of the scrollbars once it does not.
          m: 'auto',
          flexShrink: 0,
          display: 'block',
          cursor: zoom === 'fit' ? 'zoom-in' : 'zoom-out',
          backgroundImage: `conic-gradient(${odd} 25%, ${even} 0 50%, ${odd} 0 75%, ${even} 0)`,
          backgroundSize: '16px 16px',
          ...(zoom === 'actual'
            ? {}
            : zoom === 'fill'
              ? { width: '100%', height: '100%', objectFit: 'contain', imageRendering: 'pixelated', backgroundImage: 'none' }
              : { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }),
        }}
      />
    </Box>
  );
}

function AudioViewer({ blob, name, onFailed }: ViewerProps) {
  const url = useObjectUrl(blob);
  return (
    <Stack spacing={2} sx={{ height: '100%', alignItems: 'center', justifyContent: 'center', p: 3 }}>
      <Box sx={{ transform: 'scale(2.4)', display: 'flex' }}>
        <FileTypeIcon name={name} />
      </Box>
      <Typography variant="body2" noWrap sx={{ maxWidth: '100%' }}>
        {name}
      </Typography>
      <Box
        component="audio"
        controls
        src={url}
        aria-label={name}
        onError={onFailed}
        sx={{ width: 460, maxWidth: '100%' }}
      />
    </Stack>
  );
}

function VideoViewer({ blob, name, onFailed, onDetail }: ViewerProps) {
  const url = useObjectUrl(blob);
  return (
    <Box sx={{ height: '100%', display: 'grid', placeItems: 'center', bgcolor: '#000' }}>
      <Box
        component="video"
        controls
        src={url}
        aria-label={name}
        onError={onFailed}
        onLoadedMetadata={(event) => {
          const { videoWidth, videoHeight } = event.currentTarget;
          onDetail(videoWidth && videoHeight ? `${videoWidth} × ${videoHeight}` : undefined);
        }}
        sx={{ maxWidth: '100%', maxHeight: '100%', minHeight: 0, outline: 'none' }}
      />
    </Box>
  );
}

function PdfViewer({ blob, name }: ViewerProps) {
  const url = useObjectUrl(blob);
  // The engine's own reader, in a frame of its own. Only a blob of this kind
  // is ever framed, and the page's policy holds inside the frame as well.
  return (
    <Box
      component="iframe"
      src={url}
      title={name}
      sx={{ display: 'block', width: '100%', height: '100%', border: 0, bgcolor: 'background.default' }}
    />
  );
}

const SPECIMEN_SIZES = [48, 32, 24, 18, 14];
const SPECIMEN_LINE = 'The quick brown fox jumps over the lazy dog';
const SPECIMEN_GLYPHS = [
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  'abcdefghijklmnopqrstuvwxyz',
  '0123456789 .,:;!? @#&%$ ()[]{} +-=/*<>',
];

function FontViewer({ blob, onFailed }: ViewerProps) {
  const family = `muxus-preview-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [ready, setReady] = useState(false);
  // Told once per file: a new callback is no new file to load.
  const failed = useRef(onFailed);
  failed.current = onFailed;

  useEffect(() => {
    let face: FontFace | undefined;
    let cancelled = false;
    setReady(false);
    void blob
      .arrayBuffer()
      // From the bytes, not from an address: a font is then no request the page's policy would refuse.
      .then((bytes) => new FontFace(family, bytes).load())
      .then((loaded) => {
        if (cancelled) return;
        face = loaded;
        document.fonts.add(loaded);
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) failed.current();
      });
    return () => {
      cancelled = true;
      if (face) document.fonts.delete(face);
    };
  }, [blob, family]);

  if (!ready) return null;
  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, fontFamily: `"${family}"` }}>
      {SPECIMEN_GLYPHS.map((line) => (
        <Box key={line} sx={{ fontSize: 22, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          {line}
        </Box>
      ))}
      <Box sx={{ mt: 3 }}>
        {SPECIMEN_SIZES.map((size) => (
          <Stack key={size} direction="row" spacing={2} sx={{ alignItems: 'baseline', mb: 1 }}>
            <Typography variant="caption" color="textDisabled" sx={{ width: 28, flexShrink: 0, textAlign: 'right' }}>
              {size}
            </Typography>
            <Box sx={{ fontSize: size, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{SPECIMEN_LINE}</Box>
          </Stack>
        ))}
      </Box>
    </Box>
  );
}

const VIEWERS = {
  image: ImageViewer,
  audio: AudioViewer,
  video: VideoViewer,
  pdf: PdfViewer,
  font: FontViewer,
} as const;

/** A file shown as itself: a picture, something to play, a document, a typeface. */
export function FilePreview({ format, ...viewer }: ViewerProps & { format: FilePreviewFormat }) {
  const Viewer = VIEWERS[format.kind];
  return <Viewer {...viewer} />;
}

/**
 * What stands where a file cannot be shown: what it is, why it is not here,
 * and the ways that do open it.
 */
export function FileFallback({
  name,
  title,
  detail,
  children,
}: {
  name: string;
  title: string;
  detail?: string;
  /** The ways out, as buttons. */
  children?: ReactNode;
}) {
  return (
    <Stack spacing={1.5} sx={{ height: '100%', alignItems: 'center', justifyContent: 'center', p: 3, textAlign: 'center' }}>
      <Box sx={{ transform: 'scale(2.4)', display: 'flex', mb: 1.5 }}>
        <FileTypeIcon name={name} />
      </Box>
      <Typography variant="subtitle1" sx={{ maxWidth: 520, overflowWrap: 'anywhere' }}>
        {title}
      </Typography>
      {detail ? (
        <Typography variant="body2" color="textSecondary" sx={{ maxWidth: 520 }}>
          {detail}
        </Typography>
      ) : null}
      {children ? (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', justifyContent: 'center', pt: 0.5 }}>
          {children}
        </Stack>
      ) : null}
    </Stack>
  );
}
