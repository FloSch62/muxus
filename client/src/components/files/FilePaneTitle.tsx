import ButtonBase from '@mui/material/ButtonBase';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ComputerOutlinedIcon from '@mui/icons-material/ComputerOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

/** Whose files a side shows, above them; a button where other files can be shown instead. */
export function FilePaneTitle({
  label,
  local,
  onChangeSource,
}: {
  label: string;
  /** The files are this computer's. */
  local: boolean;
  onChangeSource?: (anchor: HTMLElement) => void;
}) {
  const Icon = local ? ComputerOutlinedIcon : DnsOutlinedIcon;
  const title = (
    <>
      <Icon sx={{ fontSize: 15, color: 'text.secondary' }} />
      <Typography noWrap sx={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.1, color: 'text.secondary' }}>
        {label}
      </Typography>
    </>
  );
  return (
    <Stack direction="row" sx={{ alignItems: 'center', px: 0.75, pt: 0.75, minHeight: 22 }}>
      {onChangeSource ? (
        <Tooltip title="Show other files here">
          <ButtonBase
            aria-label={`${label}: show other files here`}
            aria-haspopup="dialog"
            onClick={(event) => onChangeSource(event.currentTarget)}
            sx={{
              minWidth: 0,
              gap: 0.75,
              pl: 0.5,
              pr: 0.25,
              py: 0.25,
              borderRadius: 1,
              '&:hover, &:focus-visible': { bgcolor: 'action.hover' },
            }}
          >
            {title}
            <ExpandMoreIcon sx={{ fontSize: 15, color: 'text.secondary' }} />
          </ButtonBase>
        </Tooltip>
      ) : (
        <Stack direction="row" useFlexGap sx={{ alignItems: 'center', gap: 0.75, px: 0.5, py: 0.25, minWidth: 0 }}>
          {title}
        </Stack>
      )}
    </Stack>
  );
}
