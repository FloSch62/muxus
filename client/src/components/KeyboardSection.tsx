import { IS_MAC } from '../platform.js';
import { usePrefsStore, type MacOptionAsMeta } from '../state/prefs.js';
import { RowSelect, SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { ShortcutSettings } from './ShortcutEditor.js';

/** Every shortcut, editable in place, and on a Mac what the Option key sends. */
export function KeyboardSection() {
  const macOptionAsMeta = usePrefsStore((s) => s.macOptionAsMeta);
  const set = usePrefsStore((s) => s.set);

  return (
    <SettingsPage
      title="Keyboard"
      description="Every shortcut, by what it acts on. Click a chord to record another, + adds a second one, and the arrow restores the default."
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
      <ShortcutSettings />
    </SettingsPage>
  );
}
