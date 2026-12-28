import Switch from '@mui/material/Switch';
import { IS_MAC } from '../platform.js';
import { usePrefsStore, type MacOptionAsMeta } from '../state/prefs.js';
import { RowSelect, SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { SHORTCUTS_DESCRIPTION, ShortcutSettings } from './ShortcutEditor.js';

/** Every shortcut, editable in place, and on a Mac what the Option and Command keys send. */
export function KeyboardSection() {
  const macOptionAsMeta = usePrefsStore((s) => s.macOptionAsMeta);
  const rdpMacCommandShortcuts = usePrefsStore((s) => s.rdpMacCommandShortcuts);
  const set = usePrefsStore((s) => s.set);

  return (
    <SettingsPage
      title="Keyboard"
      description={SHORTCUTS_DESCRIPTION}
    >
      {IS_MAC && (
        <SettingsGroup title="Terminal input">
          <SettingRow
            label="Option key"
            description="Meta is the shell's Alt key: Meta+B and Meta+F move by word, Meta+. inserts the last argument. An Option key that sends Meta no longer types the characters your keyboard layout puts on it, such as # or {."
            control={
              <RowSelect<MacOptionAsMeta>
                id="settings-option-key"
                label="Option key"
                width={220}
                value={macOptionAsMeta}
                onChange={(value) => set({ macOptionAsMeta: value })}
                options={[
                  ['off', 'Types characters'],
                  ['left', 'Left Option is Meta'],
                  ['right', 'Right Option is Meta'],
                  ['both', 'Both are Meta'],
                ]}
              />
            }
          />
        </SettingsGroup>
      )}
      {IS_MAC && (
        <SettingsGroup title="Remote desktop">
          <SettingRow
            label="Command shortcuts in RDP sessions"
            labelFor="settings-rdp-command-shortcuts"
            description="⌘C, ⌘X, ⌘V, ⌘A, ⌘Z and ⌘F reach the remote computer as Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A, Ctrl+Z and Ctrl+F, so copy, cut, paste, select all, undo and find work as they do on the Mac. With any other key, Command is the Windows key. When this is off, it is the Windows key with these six too, for Win+V and Win+X."
            control={
              <Switch
                id="settings-rdp-command-shortcuts"
                size="small"
                checked={rdpMacCommandShortcuts}
                onChange={(event) => set({ rdpMacCommandShortcuts: event.target.checked })}
              />
            }
          />
        </SettingsGroup>
      )}
      <ShortcutSettings />
    </SettingsPage>
  );
}
