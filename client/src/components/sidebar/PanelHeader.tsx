import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import { layout } from '../../theme.js';

/**
 * For a panel shown as a pane under a heading: the place in that heading for
 * the panel's actions. The heading already says what the pane shows and whose
 * it is, so the panel adds its actions there and draws no title row of its own.
 */
export const PanelActionsSlotContext = createContext<HTMLElement | null>(null);

export function PanelFillButton({
  label,
  full,
  onFullChange,
}: {
  label: string;
  full: boolean;
  onFullChange: (full: boolean) => void;
}) {
  return (
    <Tooltip title={full ? 'Back to the sidebar (Esc)' : 'Fill the window'}>
      <IconButton
        size="small"
        aria-label={label}
        aria-pressed={full}
        onClick={() => onFullChange(!full)}
      >
        {full ? <CloseFullscreenIcon /> : <OpenInFullIcon />}
      </IconButton>
    </Tooltip>
  );
}

/**
 * The title row a sidebar panel opens with: what it shows, and its few
 * actions. It is as tall as a pane's tab strip and ends on the same hairline,
 * so the line under it carries on across the gap into the panes.
 *
 * Icon buttons passed as actions get one size here, whatever they ask for.
 */
export function PanelHeader({
  icon,
  title,
  caption,
  children,
}: {
  /** The panel's own icon, as on its rail item. */
  icon: ReactNode;
  title: ReactNode;
  /** Said quietly after the title, such as the protocol. */
  caption?: ReactNode;
  /** Actions, at the far end. */
  children?: ReactNode;
}) {
  const paneHeading = useContext(PanelActionsSlotContext);
  if (paneHeading) return createPortal(children, paneHeading);
  return (
    <Stack
      direction="row"
      useFlexGap
      sx={{
        height: layout.tabStripHeight,
        flexShrink: 0,
        boxSizing: 'border-box',
        pl: 1.5,
        pr: 0.75,
        gap: 0.25,
        alignItems: 'center',
        borderBottom: 1,
        borderColor: 'divider',
        '& .MuiIconButton-root': { p: '5px' },
        '& .MuiIconButton-root .MuiSvgIcon-root': { fontSize: 18 },
      }}
    >
      <Box
        aria-hidden
        sx={{
          display: 'flex',
          mr: 0.75,
          color: 'primary.main',
          '& .MuiSvgIcon-root': { fontSize: 18 },
        }}
      >
        {icon}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {typeof title === 'string' ? (
          <Typography variant="subtitle2" noWrap>
            {title}
          </Typography>
        ) : (
          title
        )}
      </Box>
      {caption ? (
        <Typography variant="caption" color="textSecondary" noWrap sx={{ mx: 0.5, flexShrink: 0 }}>
          {caption}
        </Typography>
      ) : null}
      {children}
    </Stack>
  );
}
