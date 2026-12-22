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
const startSx = {
  minWidth: 0,
  height: '1lh',
  overflow: 'hidden',
  whiteSpace: 'normal',
  wordBreak: 'break-all',
  '@container (min-width: 120px)': { textAlign: 'justify', textJustify: 'inter-character' },
  [NARROW]: { flexShrink: 0, maxWidth: '100%', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
} as const;

const endSx = {
  ...clipped,
  flexShrink: 0,
  maxWidth: '100%',
  '&::before': { content: '"…"' },
  [NARROW]: { flexShrink: 1, '&::before': { content: 'none' } },
} as const;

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
  ref,
}: {
  name: string;
  sx: SxProps<Theme>;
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
        <Box component="span" sx={startSx}>
          {parts.start}
        </Box>
        <Box component="span" sx={endSx}>
          {parts.end}
        </Box>
      </Box>
    </Box>
  );
}
