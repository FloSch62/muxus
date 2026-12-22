import type { Ref } from 'react';
import Box from '@mui/material/Box';
import type { SxProps, Theme } from '@mui/material/styles';
import { hostNameParts } from '../host-name-parts.js';

const clipped = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

/** Room for hardly more than the end of a name, which then says less than its start. */
const NARROW = '@container (max-width: 110px)';

/**
 * The start of a name that is cut: the letters that fit on its first line,
 * spread to fill it, so that the dots follow them without a gap. Where only a
 * few fit, that would tear them apart.
 */
const startSx = (narrow: string) => ({
  minWidth: 0,
  height: '1lh',
  overflow: 'hidden',
  whiteSpace: 'normal',
  wordBreak: 'break-all',
  // A place to break before the first letter, which would show in part where it does not fit.
  '&::before': { content: '"\\200b"' },
  '@container (min-width: 120px)': { textAlign: 'justify', textJustify: 'inter-character' },
  [narrow]: { flexShrink: 0, maxWidth: '100%', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
} as const);

const endSx = (narrow: string) => ({
  ...clipped,
  flexShrink: 0,
  maxWidth: '100%',
  '&::before': { content: '"…"' },
  [narrow]: { flexShrink: 1, '&::before': { content: 'none' } },
} as const);

/**
 * A host's name in a row of a list. One that does not fit is cut in its
 * middle, so that names which differ only at their end can be told apart.
 *
 * The name is written twice, and one line of it shows. Where it fits, it is
 * on the first line, as plain text. Where it does not, it wraps to the second
 * line and takes the cut one below it to the third, which is drawn two lines
 * higher: on the first.
 */
export function HostName({
  name,
  sx,
  narrow = NARROW,
  ref,
}: {
  name: string;
  sx: SxProps<Theme>;
  /** The container query for a place too narrow for both parts, where only the start is kept. */
  narrow?: string;
  ref?: Ref<HTMLElement>;
}) {
  const parts = hostNameParts(name);
  const look = Array.isArray(sx) ? sx : [sx];
  if (!parts) {
    return (
      <Box component="span" ref={ref} sx={[clipped, ...look]}>
        {name}
      </Box>
    );
  }
  return (
    <Box
      component="span"
      ref={ref}
      sx={[
        clipped,
        ...look,
        {
          display: 'flex',
          flexWrap: 'wrap',
          alignContent: 'flex-start',
          height: '1lh',
          // Holds the first line, so that the name has a second one to go to.
          '&::before': { content: '""', width: 0, height: '1lh' },
        },
      ]}
    >
      <span>{name}</span>
      <Box
        component="span"
        aria-hidden
        sx={{
          display: 'flex',
          width: 0,
          minWidth: '100%',
          position: 'relative',
          top: '-2lh',
          containerType: 'inline-size',
        }}
      >
        <Box component="span" sx={startSx(narrow)}>
          {parts.start}
        </Box>
        <Box component="span" sx={endSx(narrow)}>
          {parts.end}
        </Box>
      </Box>
    </Box>
  );
}
