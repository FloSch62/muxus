import { useState } from 'react';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import ListSubheader from '@mui/material/ListSubheader';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Tooltip from '@mui/material/Tooltip';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import ViewListOutlinedIcon from '@mui/icons-material/ViewListOutlined';
import ViewModuleOutlinedIcon from '@mui/icons-material/ViewModuleOutlined';
import { nextSftpSort, type SftpSort, type SftpSortKey } from '../../sftp-sort.js';
import { FILE_BROWSER_VIEW_LABELS, FILE_BROWSER_VIEWS, type FileBrowserView } from '../../sftp-view.js';
import { usePrefsStore } from '../../state/prefs.js';

const VIEW_ICONS: Readonly<Record<FileBrowserView, typeof ViewListOutlinedIcon>> = {
  details: ViewListOutlinedIcon,
  tree: AccountTreeOutlinedIcon,
  icons: ViewModuleOutlinedIcon,
  'large-icons': GridViewOutlinedIcon,
};

const SORT_LABELS: ReadonlyArray<[SftpSortKey, string]> = [
  ['name', 'Name'],
  ['size', 'Size'],
  ['modified', 'Modified'],
];

/** The view of every file browser, and the order of this pane, behind one button. */
export function FileViewMenu({
  view,
  sort,
  onSortChange,
}: {
  view: FileBrowserView;
  sort: SftpSort;
  onSortChange: (sort: SftpSort) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const setPrefs = usePrefsStore((state) => state.set);
  const Current = VIEW_ICONS[view];
  const SortArrow = sort.descending ? ArrowDownwardRoundedIcon : ArrowUpwardRoundedIcon;
  return (
    <>
      <Tooltip title={`View: ${FILE_BROWSER_VIEW_LABELS[view]}`}>
        <IconButton
          size="small"
          aria-label="Change view"
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          <Current fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu
        open={anchor !== null}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        slotProps={{ list: { dense: true, 'aria-label': 'View' } }}
      >
        <ListSubheader sx={{ lineHeight: '28px', bgcolor: 'transparent' }}>View</ListSubheader>
        {FILE_BROWSER_VIEWS.map((option) => {
          const Icon = VIEW_ICONS[option];
          return (
            <MenuItem
              key={option}
              role="menuitemradio"
              aria-checked={option === view}
              selected={option === view}
              onClick={() => {
                setPrefs({ fileBrowserView: option });
                setAnchor(null);
              }}
            >
              <ListItemIcon>
                <Icon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{FILE_BROWSER_VIEW_LABELS[option]}</ListItemText>
              {option === view ? <CheckRoundedIcon sx={{ fontSize: 16, ml: 2, color: 'primary.main' }} /> : null}
            </MenuItem>
          );
        })}
        <Divider />
        <ListSubheader sx={{ lineHeight: '28px', bgcolor: 'transparent' }}>Sort by</ListSubheader>
        {SORT_LABELS.map(([key, label]) => (
          <MenuItem
            key={key}
            role="menuitemradio"
            aria-checked={sort.key === key}
            // The sorted column reverses, as its header does.
            onClick={() => onSortChange(nextSftpSort(sort, key))}
          >
            <ListItemIcon>
              {sort.key === key ? <SortArrow fontSize="small" sx={{ color: 'primary.main' }} /> : null}
            </ListItemIcon>
            <ListItemText>{label}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
