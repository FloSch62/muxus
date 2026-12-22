import { useCallback, useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import FormControl from '@mui/material/FormControl';
import IconButton from '@mui/material/IconButton';
import ListSubheader from '@mui/material/ListSubheader';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha, type Theme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined';
import ContentPasteOutlinedIcon from '@mui/icons-material/ContentPasteOutlined';
import HighlightOutlinedIcon from '@mui/icons-material/HighlightOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import LanOutlinedIcon from '@mui/icons-material/LanOutlined';
import LayersOutlinedIcon from '@mui/icons-material/LayersOutlined';
import BackupOutlinedIcon from '@mui/icons-material/BackupOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import PasswordOutlinedIcon from '@mui/icons-material/PasswordOutlined';
import TabOutlinedIcon from '@mui/icons-material/TabOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import ViewSidebarOutlinedIcon from '@mui/icons-material/ViewSidebarOutlined';
import type { SettingsSearchEntry } from '../settings-search.js';
import { IS_MAC } from '../platform.js';
import { confirmAction } from '../state/dialogs.js';
import { useUiStore, type SettingsSection, type SettingsTarget } from '../state/ui.js';
import { statusTextColor } from '../theme.js';
import { AboutSection } from './AboutSection.js';
import { HighlightProfilesSection } from './HighlightProfilesSection.js';
import { LocalShellProfilesSection } from './LocalShellProfilesSection.js';
import { SettingsFocusContext, type SettingsFocusTarget } from './SettingsLayout.js';
import { SettingsSearch, type SettingsSectionInfo } from './SettingsSearch.js';
import { DataTransferSection } from './DataTransferSection.js';
import { MobaXtermImportDialog } from './MobaXtermImportDialog.js';
import { PasswordVaultSection } from './PasswordVaultSection.js';
import { SecureCrtImportDialog } from './SecureCrtImportDialog.js';
import { AppearanceSection } from './AppearanceSection.js';
import { TabsSection } from './TabsSection.js';
import { SidebarSection } from './SidebarSection.js';
import { TerminalSection } from './TerminalSection.js';
import { TerminalInputSection } from './TerminalInputSection.js';
import { SshSection } from './SshSection.js';
import { RexSection } from './RexSection.js';
import { KeyboardSection } from './KeyboardSection.js';
import { SessionLoggingSection } from './SessionLoggingSection.js';

/** The section list, under headings by what a setting is about. */
const SECTION_GROUPS: ReadonlyArray<{ heading?: string; sections: SettingsSectionInfo[] }> = [
  {
    heading: 'Interface',
    sections: [
      { id: 'appearance', label: 'Appearance', icon: PaletteOutlinedIcon },
      { id: 'tabs', label: 'Tabs & panes', icon: TabOutlinedIcon },
      { id: 'sidebar', label: 'Sidebar & files', icon: ViewSidebarOutlinedIcon },
      { id: 'keyboard', label: 'Keyboard', icon: KeyboardOutlinedIcon },
    ],
  },
  {
    heading: 'Terminal',
    sections: [
      { id: 'terminal', label: 'Display', icon: TerminalIcon },
      { id: 'input', label: 'Input & clipboard', icon: ContentPasteOutlinedIcon },
      { id: 'highlighting', label: 'Highlighting', icon: HighlightOutlinedIcon },
      { id: 'local-shells', label: 'Local shells', icon: CodeOutlinedIcon },
    ],
  },
  {
    heading: 'Connections',
    sections: [
      { id: 'ssh', label: 'SSH', icon: LanOutlinedIcon },
      { id: 'rex', label: 'Rex & tmux', icon: LayersOutlinedIcon },
      { id: 'passwords', label: 'Passwords', icon: PasswordOutlinedIcon },
    ],
  },
  {
    heading: 'Data',
    sections: [
      { id: 'logging', label: 'History & logging', icon: HistoryOutlinedIcon },
      { id: 'data', label: 'Backup & import', icon: BackupOutlinedIcon },
    ],
  },
  { sections: [{ id: 'about', label: 'About', icon: InfoOutlinedIcon }] },
];

const SECTIONS: SettingsSectionInfo[] = SECTION_GROUPS.flatMap((group) => group.sections);
/** The selected section: a primary tint and primary text. No indicator bar, no weight jump. */
const NAV_TAB_SX = {
  minHeight: 32,
  py: 0.625,
  px: 1.25,
  mx: 1,
  my: 0.125,
  borderRadius: 1.5,
  justifyContent: 'flex-start',
  textAlign: 'left',
  fontSize: 13,
  fontWeight: 500,
  gap: 1.25,
  color: 'text.secondary',
  '& .MuiTab-icon': { fontSize: 18, m: 0, color: 'text.secondary' },
  '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
  '&.Mui-selected': {
    color: statusTextColor('primary'),
    bgcolor: (theme: Theme) =>
      alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.16 : 0.09),
    '& .MuiTab-icon': { color: 'primary.main' },
  },
} as const;

/** Where the settings stand: the open section, the entry they were opened
 * for, and whether the logging section holds unsaved edits. */
export interface SettingsNavigation {
  section: SettingsSection;
  /** The entry settings were opened for, highlighted until another section is picked. */
  focusItem?: string;
  /** The setting picked in search, scrolled to and outlined in its section. */
  focusSetting?: SettingsFocusTarget;
  loggingDirty: boolean;
  setLoggingDirty: (dirty: boolean) => void;
  /** Run `action` unless that would silently drop unsaved logging edits. */
  leaveSection: (action: () => void) => void;
  pick: (section: SettingsSection) => void;
  /** Bring a section, and optionally one entry in it, into view. */
  show: (target: SettingsTarget) => void;
  /** Open the section of a search result and bring the setting into view. */
  reveal: (entry: SettingsSearchEntry) => void;
}

/**
 * All preferences apply live — including in already-open terminals. The one
 * exception is session logging, whose policies are server-side and commit on
 * an explicit Save; that section reports back when it holds unsaved edits so
 * leaving it cannot throw them away silently.
 */
export function useSettingsNavigation(initial?: SettingsTarget | null): SettingsNavigation {
  const [section, setSection] = useState<SettingsSection>(initial?.section ?? 'appearance');
  const [focusItem, setFocusItem] = useState(initial?.item);
  const focusCount = useRef(0);
  const [focusSetting, setFocusSetting] = useState(() => groupTarget(initial?.item, 0));
  const [loggingDirty, setLoggingDirty] = useState(false);

  /** Nothing leaves the logging section behind without the user's say-so. */
  const leaveSection = useCallback(
    (run: () => void) => {
      if (!loggingDirty || section !== 'logging') {
        run();
        return;
      }
      void confirmAction({
        title: 'Discard unsaved logging settings?',
        description:
          'Session logging changes are not applied until you save them. Leaving now loses your edits.',
        confirmLabel: 'Discard changes',
        destructive: true,
      }).then((confirmed) => {
        if (!confirmed) return;
        setLoggingDirty(false);
        run();
      });
    },
    [loggingDirty, section],
  );
  const open = useCallback(
    (target: SettingsTarget, setting?: SettingsFocusTarget) => {
      const apply = () => {
        setFocusItem(target.item);
        setFocusSetting(setting);
      };
      if (target.section === section) {
        apply();
        return;
      }
      leaveSection(() => {
        setSection(target.section);
        apply();
      });
    },
    [leaveSection, section],
  );
  const show = useCallback(
    (target: SettingsTarget) => open(target, groupTarget(target.item, ++focusCount.current)),
    [open],
  );
  const reveal = useCallback(
    (entry: SettingsSearchEntry) =>
      open(
        { section: entry.section },
        {
          label: entry.row ?? entry.label,
          kind: entry.kind ?? 'row',
          group: entry.group,
          nonce: ++focusCount.current,
        },
      ),
    [open],
  );
  const pick = useCallback(
    (next: SettingsSection) => {
      if (next !== section) show({ section: next });
    },
    [section, show],
  );
  return {
    section,
    focusItem,
    focusSetting,
    loggingDirty,
    setLoggingDirty,
    leaveSection,
    pick,
    show,
    reveal,
  };
}

/** Settings can be opened for a group of a section, by the group's title. */
function groupTarget(title: string | undefined, nonce: number): SettingsFocusTarget | undefined {
  return title ? { label: title, kind: 'group', nonce } : undefined;
}

export type SessionImportSource = 'mobaxterm' | 'securecrt';

/** Bring sessions over from another client, in a dialog of its own. */
export function ClientSessionImportDialog({
  source,
  onClose,
}: {
  source: SessionImportSource;
  onClose: () => void;
}) {
  return source === 'mobaxterm' ? (
    <MobaXtermImportDialog onClose={onClose} />
  ) : (
    <SecureCrtImportDialog onClose={onClose} />
  );
}

/** The section list beside the open section; fills the dialog or window holding it. */
export function SettingsBody({
  navigation,
  onImport,
}: {
  navigation: SettingsNavigation;
  onImport: (source: SessionImportSource) => void;
}) {
  // One search field shows at a time: atop the section list, or above the
  // section picker in a narrow window.
  const searchInputs = useRef<Array<HTMLInputElement | null>>([]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey) return;
      if (!(IS_MAC ? event.metaKey : event.ctrlKey) || event.key.toLowerCase() !== 'f') return;
      const input = searchInputs.current.find((candidate) => candidate?.offsetParent);
      if (!input) return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <Box sx={{ display: 'flex', flex: 1, minHeight: 0 }}>
      <Box
        sx={{
          width: 196,
          flexShrink: 0,
          minHeight: 0,
          borderRight: 1,
          borderColor: 'divider',
          bgcolor: (theme) =>
            theme.palette.mode === 'dark'
              ? alpha('#000', 0.12)
              : alpha(theme.palette.text.primary, 0.02),
          display: { xs: 'none', sm: 'flex' },
          flexDirection: 'column',
        }}
      >
        <Box sx={{ px: 1, pt: 1.5, pb: 0.75 }}>
          <SettingsSearch
            sections={SECTIONS}
            onPick={navigation.reveal}
            inputRef={(input) => {
              searchInputs.current[0] = input;
            }}
          />
        </Box>
        <Box
          component="nav"
          aria-label="Settings sections"
          sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pb: 1 }}
        >
          {SECTION_GROUPS.map(({ heading, sections }) => (
            <Box key={heading ?? sections[0]!.id} sx={{ mt: heading ? 0.75 : 1 }}>
              {heading ? (
                <Typography
                  component="h3"
                  sx={{
                    px: 2.25,
                    pt: 0.25,
                    pb: 0.25,
                    fontSize: 10.5,
                    fontWeight: 600,
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    color: 'text.disabled',
                  }}
                >
                  {heading}
                </Typography>
              ) : null}
              <Tabs
                orientation="vertical"
                // Each heading holds its own tab list; only the open section's is selected.
                value={sections.some((s) => s.id === navigation.section) ? navigation.section : false}
                onChange={(_event, next: SettingsSection) => navigation.pick(next)}
                aria-label={heading ?? 'More settings'}
                slotProps={{ indicator: { sx: { display: 'none' } } }}
                sx={{ minHeight: 0 }}
              >
                {sections.map(({ id, label, icon: Icon }) => (
                  <Tab
                    key={id}
                    value={id}
                    icon={<Icon />}
                    iconPosition="start"
                    sx={NAV_TAB_SX}
                    label={
                      id === 'logging' && navigation.loggingDirty ? (
                        <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1, width: '100%' }}>
                          {label}
                          <Tooltip title="Unsaved changes">
                            <Box
                              component="span"
                              aria-label="Unsaved changes"
                              sx={{ ml: 'auto', width: 7, height: 7, borderRadius: '50%', bgcolor: 'warning.main' }}
                            />
                          </Tooltip>
                        </Box>
                      ) : (
                        label
                      )
                    }
                  />
                ))}
              </Tabs>
            </Box>
          ))}
        </Box>
      </Box>
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          overflowY: 'auto',
          px: { xs: 2, sm: 3.5 },
          py: 3,
          bgcolor: 'background.default',
        }}
      >
        {/* Narrow windows: the section list becomes a picker above the page. */}
        <Box sx={{ display: { xs: 'block', sm: 'none' }, mb: 1.5 }}>
          <SettingsSearch
            sections={SECTIONS}
            onPick={navigation.reveal}
            inputRef={(input) => {
              searchInputs.current[1] = input;
            }}
          />
        </Box>
        <FormControl size="small" fullWidth sx={{ display: { xs: 'flex', sm: 'none' }, mb: 2.5 }}>
          <Select
            value={navigation.section}
            inputProps={{ 'aria-label': 'Settings section' }}
            onChange={(event) => navigation.pick(event.target.value as SettingsSection)}
          >
            {SECTION_GROUPS.flatMap(({ heading, sections }) => [
              ...(heading ? [<ListSubheader key={heading}>{heading}</ListSubheader>] : []),
              ...sections.map((s) => (
                <MenuItem key={s.id} value={s.id}>
                  {s.label}
                </MenuItem>
              )),
            ])}
          </Select>
        </FormControl>
        <SettingsFocusContext.Provider value={navigation.focusSetting}>
          <Box sx={{ maxWidth: 760 }}>
            {navigation.section === 'appearance' && <AppearanceSection />}
            {navigation.section === 'tabs' && <TabsSection />}
            {navigation.section === 'sidebar' && <SidebarSection />}
            {navigation.section === 'keyboard' && <KeyboardSection />}
            {navigation.section === 'terminal' && <TerminalSection />}
            {navigation.section === 'input' && <TerminalInputSection />}
            {navigation.section === 'highlighting' && <HighlightProfilesSection />}
            {navigation.section === 'local-shells' && (
              <LocalShellProfilesSection focusItem={navigation.focusItem} />
            )}
            {navigation.section === 'ssh' && <SshSection />}
            {navigation.section === 'rex' && <RexSection />}
            {navigation.section === 'passwords' && <PasswordVaultSection />}
            {navigation.section === 'logging' && (
              <SessionLoggingSection onDirtyChange={navigation.setLoggingDirty} />
            )}
            {navigation.section === 'data' && (
              <DataTransferSection
                onImportMobaXterm={() => onImport('mobaxterm')}
                onImportSecureCrt={() => onImport('securecrt')}
              />
            )}
            {navigation.section === 'about' && <AboutSection />}
          </Box>
        </SettingsFocusContext.Provider>
      </Box>
    </Box>
  );
}

/** Settings as a dialog over the window, as a regular browser shows them. */
export function SettingsDialog() {
  const open = useUiStore((s) => s.settingsOpen);
  const setOpen = useUiStore((s) => s.setSettingsOpen);
  const [target] = useState(() => useUiStore.getState().settingsTarget);
  const navigation = useSettingsNavigation(target);
  const [sessionImport, setSessionImport] = useState<SessionImportSource | null>(null);
  const close = () => navigation.leaveSection(() => setOpen(false));

  if (sessionImport) {
    return (
      <ClientSessionImportDialog source={sessionImport} onClose={() => setSessionImport(null)} />
    );
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      maxWidth={false}
      aria-labelledby="settings-dialog-title"
      // One size for every section, so switching never makes the dialog jump.
      slotProps={{
        paper: {
          sx: {
            width: 'min(1000px, calc(100% - 64px))',
            height: 'min(720px, calc(100% - 64px))',
            overflow: 'hidden',
          },
        },
      }}
    >
      <DialogTitle
        id="settings-dialog-title"
        sx={{
          display: 'flex',
          alignItems: 'center',
          py: 1.25,
          pl: 2.5,
          pr: 1.25,
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <Box component="span" sx={{ flex: 1, fontSize: 16, fontWeight: 650 }}>
          Settings
        </Box>
        <Tooltip title="Close (Esc)">
          <IconButton aria-label="Close" size="small" onClick={close}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </DialogTitle>
      <SettingsBody navigation={navigation} onImport={setSessionImport} />
    </Dialog>
  );
}
