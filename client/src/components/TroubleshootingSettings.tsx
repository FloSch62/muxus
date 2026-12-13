import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import { fetchAppLogs, formatLogEntry } from '../api/logs.js';
import { exportFilename, saveTextFile } from '../save-file.js';
import { usePrefsStore } from '../state/prefs.js';
import { showErrorToast } from '../state/toast.js';
import { useUiStore } from '../state/ui.js';
import { SettingRow, SettingsGroup } from './SettingsLayout.js';

/** Settings → About: verbose logging and the app's own log, for a bug report. */
export function TroubleshootingSettings() {
  const debugMode = usePrefsStore((s) => s.debugMode);
  const set = usePrefsStore((s) => s.set);
  const setLogViewerOpen = useUiStore((s) => s.setLogViewerOpen);

  const exportLogs = () => {
    fetchAppLogs()
      .then((logs) => {
        saveTextFile(
          exportFilename('debug log', 'log'),
          [
            `# Muxus diagnostic log — exported ${new Date().toISOString()}`,
            `# ${logs.entries.length} entries, debug logging ${logs.debugEnabled ? 'on' : 'off'}`,
            ...logs.entries.map(formatLogEntry),
          ].join('\n'),
        );
      })
      .catch(showErrorToast);
  };

  return (
    <SettingsGroup
      title="Troubleshooting"
      description="Muxus keeps its own log in memory on this machine. It never leaves it unless you export it, for example to attach to a bug report."
    >
      <SettingRow
        label="Capture verbose diagnostic logs"
        labelFor="settings-debug-mode"
        description="Records connection-level detail: every dial, authentication step, SSH agent wait and the raw error behind a failure. Warnings and errors are always captured, even while this is off."
        control={
          <Switch
            id="settings-debug-mode"
            size="small"
            checked={debugMode}
            onChange={(e) => set({ debugMode: e.target.checked })}
          />
        }
      />
      <SettingRow
        label="Application log"
        description="App startup and every connection attempt since launch. If the desktop app fails to start at all, its shell also writes logs/main.log in the app data directory."
        control={
          <>
            <Button
              variant="outlined"
              size="small"
              startIcon={<ArticleOutlinedIcon />}
              onClick={() => setLogViewerOpen(true)}
            >
              View logs
            </Button>
            <Button
              variant="outlined"
              size="small"
              startIcon={<DownloadOutlinedIcon />}
              onClick={exportLogs}
            >
              Export logs
            </Button>
          </>
        }
      />
    </SettingsGroup>
  );
}
