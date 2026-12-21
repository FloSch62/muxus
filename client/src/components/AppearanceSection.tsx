import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import VerticalAlignBottomIcon from '@mui/icons-material/VerticalAlignBottom';
import VerticalAlignTopIcon from '@mui/icons-material/VerticalAlignTop';
import ViewSidebarOutlinedIcon from '@mui/icons-material/ViewSidebarOutlined';
import { STATUS_BAR_ITEM_LABELS, STATUS_BAR_ITEMS, withStatusBarItem } from '../host-stats.js';
import { INTERFACE_ZOOM_STEPS, clampInterfaceZoom, interfaceZoomLabel } from '../interface-zoom.js';
import { useChordLabel } from '../keymap/hints.js';
import { usePrefsStore, type CommandBarPosition, type SidebarPosition, type ThemeMode } from '../state/prefs.js';
import { LayoutPreview } from './LayoutPreview.js';
import { RowSelect, SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { ThemePicker } from './ThemePicker.js';
import { PreferenceSwitch } from './SettingsControls.js';

export function AppearanceSection() {
  const prefs = usePrefsStore();
  const zoomInChord = useChordLabel('terminal.zoom-in');
  const zoomOutChord = useChordLabel('terminal.zoom-out');

  return (
    <SettingsPage
      title="Appearance"
      description="Choose your themes, interface scale and window layout."
    >
      <SettingsGroup title="Window">
        <SettingRow
          label="Theme"
          description={prefs.themeMode === 'os'
            ? 'Choose one light and one dark theme. System switches between them automatically.'
            : 'Pick a theme, or use System to follow your device.'}
          control={
            <ToggleButtonGroup
              exclusive
              size="small"
              aria-label="Theme"
              value={prefs.themeMode}
              onChange={(_e, v: ThemeMode | null) => {
                if (v) prefs.set({ themeMode: v });
              }}
            >
              <ToggleButton value="light" sx={{ px: 1.75 }}>
                Light
              </ToggleButton>
              <ToggleButton value="os" sx={{ px: 1.75 }}>
                System
              </ToggleButton>
              <ToggleButton value="dark" sx={{ px: 1.75 }}>
                Dark
              </ToggleButton>
            </ToggleButtonGroup>
          }
        >
          <ThemePicker prefs={prefs} />
        </SettingRow>
        <SettingRow
          label="Interface scale"
          description={`Scales the whole window. Terminal text has its own zoom${
            zoomInChord && zoomOutChord ? ` (${zoomInChord} / ${zoomOutChord} or Ctrl+scroll)` : ' (Ctrl+scroll)'
          }, which this does not touch.`}
          control={
            <RowSelect
              id="settings-interface-zoom"
              label="Interface scale"
              width={150}
              value={String(clampInterfaceZoom(prefs.interfaceZoom))}
              onChange={(value) => prefs.set({ interfaceZoom: Number(value) })}
              options={INTERFACE_ZOOM_STEPS.map(
                (step) =>
                  [String(step), `${interfaceZoomLabel(step)}${step === 1 ? ' (default)' : ''}`] as const,
              )}
            />
          }
        />
      </SettingsGroup>

      <LayoutSettings />

      <SettingsGroup title="Status bar">
        <SettingRow
          label="Show status bar"
          labelFor="settings-status-bar"
          description="The active session's host along the bottom of the window. SSH hosts are read every few seconds with a short command over the open connection; nothing is installed on them."
          control={<PreferenceSwitch id="settings-status-bar" prefs={prefs} name="showStatusBar" />}
        />
        <SettingRow
          label="Items"
          description="Right-click the bar to change these without opening Settings."
          disabled={!prefs.showStatusBar}
        >
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
              columnGap: 2,
              mt: 1,
            }}
          >
            {STATUS_BAR_ITEMS.map((item) => (
              <FormControlLabel
                key={item}
                sx={{ m: 0 }}
                disabled={!prefs.showStatusBar}
                control={
                  <Checkbox
                    size="small"
                    checked={prefs.statusBarItems.includes(item)}
                    onChange={(event) =>
                      prefs.set({
                        statusBarItems: withStatusBarItem(
                          prefs.statusBarItems,
                          item,
                          event.target.checked,
                        ),
                      })
                    }
                  />
                }
                label={<Typography variant="body2">{STATUS_BAR_ITEM_LABELS[item]}</Typography>}
              />
            ))}
          </Box>
        </SettingRow>
      </SettingsGroup>
    </SettingsPage>
  );
}

/** The layout toggles share one width so the groups line up; "Terminal" is the longest label. */
const layoutToggleSx = { px: 1.5, gap: 0.75, minWidth: 102 } as const;

/** Where the sidebar and the command bar dock, beside a live miniature. */
function LayoutSettings() {
  const sidebarPosition = usePrefsStore((s) => s.sidebarPosition);
  const commandBarPosition = usePrefsStore((s) => s.commandBarPosition);
  const showCommandBar = usePrefsStore((s) => s.showCommandBar);
  // The same rule as the bar itself: it shows once there is a button or a group.
  const hasCommandButtons = usePrefsStore(
    (s) => s.commandButtons.length > 0 || s.commandButtonGroups.length > 1,
  );
  const set = usePrefsStore((s) => s.set);
  const commandBarNote = !showCommandBar
    ? 'Turned off. Switch it back on from the saved command buttons control in the top bar.'
    : !hasCommandButtons
      ? 'Appears once a command button has been saved.'
      : 'Holds your saved command buttons.';

  return (
    <Box>
      <SettingsGroup title="Layout" flush>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center' }}>
          <Box sx={{ p: 2, pr: { xs: 2, sm: 0.5 } }}>
            <LayoutPreview
              sidebarPosition={sidebarPosition}
              commandBarPosition={commandBarPosition}
            />
          </Box>
          <Box sx={{ flex: '1 1 300px', minWidth: 0 }}>
            <SettingRow
              label="Sidebar"
              description="The rail and its panels: hosts, files, containers and tunnels."
              control={
                <ToggleButtonGroup
                  exclusive
                  size="small"
                  aria-label="Sidebar"
                  value={sidebarPosition}
                  onChange={(_e, value: SidebarPosition | null) => {
                    if (value) set({ sidebarPosition: value });
                  }}
                >
                  <ToggleButton value="left" sx={layoutToggleSx}>
                    {/* The glyph draws its panel on the right; mirrored, it shows the left. */}
                    <ViewSidebarOutlinedIcon fontSize="small" sx={{ transform: 'scaleX(-1)' }} />
                    Left
                  </ToggleButton>
                  <ToggleButton value="right" sx={layoutToggleSx}>
                    <ViewSidebarOutlinedIcon fontSize="small" />
                    Right
                  </ToggleButton>
                </ToggleButtonGroup>
              }
            />
            <SettingRow
              label="Command bar"
              description={commandBarNote}
              control={
                <ToggleButtonGroup
                  exclusive
                  size="small"
                  aria-label="Command bar"
                  value={commandBarPosition}
                  onChange={(_e, value: CommandBarPosition | null) => {
                    if (value) set({ commandBarPosition: value });
                  }}
                >
                  <ToggleButton value="top" sx={layoutToggleSx}>
                    <VerticalAlignTopIcon fontSize="small" />
                    Top
                  </ToggleButton>
                  <ToggleButton value="bottom" sx={layoutToggleSx}>
                    <VerticalAlignBottomIcon fontSize="small" />
                    Bottom
                  </ToggleButton>
                </ToggleButtonGroup>
              }
            />
          </Box>
        </Box>
      </SettingsGroup>
      <Typography variant="caption" color="textSecondary" component="p" sx={{ mt: 1, mb: 0 }}>
        Right-click empty space in the sidebar, or the command bar itself, to move either one
        without opening Settings.
      </Typography>
    </Box>
  );
}
