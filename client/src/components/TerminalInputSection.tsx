import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import { parsePasteDelay, PASTE_DELAY_MAX } from '../terminal/paste-pacing.js';
import { IS_LINUX, IS_MAC } from '../platform.js';
import {
  usePrefsStore,
  type MiddleClickAction,
  type RightClickAction,
  type TerminalFileLinkActivation,
} from '../state/prefs.js';
import {
  terminalFileLinkActivationForPlatform,
  terminalFileLinkActivationOptions,
} from '../terminal/file-link-activation.js';
import { RowSelect, SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { PreferenceSwitch } from './SettingsControls.js';

const TERMINAL_FILE_LINK_ACTIVATION_OPTIONS = terminalFileLinkActivationOptions(IS_MAC);
export function TerminalInputSection() {
  const prefs = usePrefsStore();

  return (
    <SettingsPage
      title="Input & clipboard"
      description="What clicks, selections and pastes do in a terminal. Changes apply to open terminals too."
    >
      <SettingsGroup title="Clipboard & mouse">
        <SettingRow
          label="Right-click"
          description="What a right-click in a terminal does."
          control={
            <RowSelect<RightClickAction>
              id="settings-right-click"
              label="Right-click"
              width={280}
              value={prefs.rightClickAction}
              onChange={(rightClickAction) => prefs.set({ rightClickAction })}
              options={[
                ['copy-paste', 'Copy selection, otherwise paste'],
                ['paste', 'Always paste'],
                ['menu', 'Show context menu'],
              ]}
            />
          }
        />
        <SettingRow
          label="Middle-click"
          description={
            IS_LINUX
              ? 'What a middle-click in a terminal does. Linux pastes the text you selected last, not the clipboard.'
              : 'What a middle-click in a terminal does.'
          }
          control={
            <RowSelect<MiddleClickAction>
              id="settings-middle-click"
              label="Middle-click"
              width={280}
              value={prefs.middleClickAction}
              onChange={(middleClickAction) => prefs.set({ middleClickAction })}
              options={[
                ['paste', IS_LINUX ? 'Paste the selection' : 'Paste'],
                ['none', 'Do nothing'],
              ]}
            />
          }
        />
        <SettingRow
          label="Open terminal links"
          description="The click that opens file paths and web addresses. A modifier leaves plain clicks free for selecting text."
          control={
            <RowSelect<TerminalFileLinkActivation>
              id="settings-terminal-links"
              label="Open terminal links"
              width={280}
              value={terminalFileLinkActivationForPlatform(prefs.terminalFileLinkActivation, IS_MAC)}
              onChange={(terminalFileLinkActivation) => prefs.set({ terminalFileLinkActivation })}
              options={TERMINAL_FILE_LINK_ACTIVATION_OPTIONS.map(
                (option) => [option.value, option.label] as const,
              )}
            />
          }
        />
        <SettingRow
          label="Copy on select"
          labelFor="settings-copy-on-select"
          description="Copy selected terminal text to the clipboard automatically."
          control={<PreferenceSwitch id="settings-copy-on-select" prefs={prefs} name="copyOnSelect" />}
        />
        <SettingRow
          label="Allow terminal clipboard writes (OSC 52)"
          labelFor="settings-osc52"
          description="Lets terminal programs such as tmux and Zellij replace the system clipboard. Clipboard reads remain blocked."
          control={<PreferenceSwitch id="settings-osc52" prefs={prefs} name="allowOsc52ClipboardWrite" />}
        />
        <SettingRow
          label="Confirm multiline pastes"
          labelFor="settings-paste-warn"
          description="Preview before pasted text can run several shell commands."
          control={<PreferenceSwitch id="settings-paste-warn" prefs={prefs} name="pasteWarnMultiline" />}
        />
        <SettingRow
          label="Confirm pastes with look-alike characters"
          labelFor="settings-paste-warn-lookalikes"
          description="Preview a paste, even a single line, that contains no-break spaces, zero-width characters, smart quotes, dashes or letters that look like Latin ones."
          control={<PreferenceSwitch id="settings-paste-warn-lookalikes" prefs={prefs} name="pasteWarnLookalikes" />}
        />
      </SettingsGroup>

      <SettingsGroup title="Paste pacing">
        <SettingRow
          label="Delay after each line"
          labelFor="settings-paste-line-delay"
          description="Type pastes in a line at a time, for consoles and network devices that drop input sent all at once. 0 sends pastes at once. Hosts can set their own under Terminal appearance."
          control={
            <TextField
              id="settings-paste-line-delay"
              type="number"
              value={prefs.pasteLineDelayMs}
              onChange={(e) =>
                prefs.set({ pasteLineDelayMs: parsePasteDelay(e.target.value, 'line') ?? 0 })
              }
              slotProps={{
                input: { endAdornment: <InputAdornment position="end">ms</InputAdornment> },
                htmlInput: { min: 0, max: PASTE_DELAY_MAX.line, step: 50 },
              }}
              sx={{ width: 140 }}
            />
          }
        />
        <SettingRow
          label="Delay after each character"
          labelFor="settings-paste-char-delay"
          description="Also wait after every character, for devices that cannot keep up within a line."
          control={
            <TextField
              id="settings-paste-char-delay"
              type="number"
              value={prefs.pasteCharDelayMs}
              onChange={(e) =>
                prefs.set({ pasteCharDelayMs: parsePasteDelay(e.target.value, 'char') ?? 0 })
              }
              slotProps={{
                input: { endAdornment: <InputAdornment position="end">ms</InputAdornment> },
                htmlInput: { min: 0, max: PASTE_DELAY_MAX.char },
              }}
              sx={{ width: 140 }}
            />
          }
        />
      </SettingsGroup>
    </SettingsPage>
  );
}
