import { useEffect, useMemo, useState } from 'react';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { useTheme } from '@mui/material/styles';
import { terminalSchemeIdForMode, useCustomTerminalSchemes, usePrefsStore } from '../state/prefs.js';
import { terminalScheme } from '../terminal/palette.js';
import { themeForMode, type AppTheme } from '../appearance.js';
import {
  readInstalledTerminalFontFamilies,
  terminalFontFamilies,
  terminalFontIsAvailable,
} from '../terminal/font-catalog.js';
import { CustomTerminalSchemeSettings } from './CustomTerminalSchemeSettings.js';
import { SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { TerminalSchemeSelect } from './TerminalSchemeSelect.js';
import { ColorWell, RowSlider, PreferenceSwitch } from './SettingsControls.js';

function terminalThemeDescription(theme: AppTheme) {
  const scheme = terminalScheme(theme.terminalScheme);
  if (theme.id === theme.mode) return `Uses ${scheme.name} by default.`;
  return scheme.name === theme.name
    ? `Follows the ${theme.name} window theme by default.`
    : `${theme.name} uses ${scheme.name} by default.`;
}

export function TerminalSection() {
  const prefs = usePrefsStore();
  const effectiveThemeMode = useTheme().palette.mode;
  const lightTheme = themeForMode(prefs, 'light');
  const darkTheme = themeForMode(prefs, 'dark');
  const [installedFontFamilies, setInstalledFontFamilies] = useState<readonly string[]>();
  const [fontCatalogLoading, setFontCatalogLoading] = useState(
    () => window.muxusDesktop?.listLocalFontFamilies !== undefined,
  );
  useEffect(() => {
    let active = true;
    void readInstalledTerminalFontFamilies()
      .then((families) => {
        if (active) setInstalledFontFamilies(families);
      })
      .finally(() => {
        if (active) setFontCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const fontFamilies = useMemo(
    () => terminalFontFamilies(installedFontFamilies),
    [installedFontFamilies],
  );
  const selectedFontAvailable = terminalFontIsAvailable(
    prefs.fontFamily,
    installedFontFamilies,
  );
  const customSchemes = useCustomTerminalSchemes();
  const schemeTheme = terminalScheme(
    terminalSchemeIdForMode(prefs, effectiveThemeMode),
    customSchemes,
  ).theme;
  const schemeForeground = schemeTheme.foreground ?? '#cccccc';
  const schemeBackground = schemeTheme.background ?? '#1e1e1e';

  return (
    <SettingsPage
      title="Terminal display"
      description="How terminals look. Changes apply to open terminals right away."
    >
      <SettingsGroup title="Terminal colors">
        <SettingRow
          label="Light terminal theme"
          description={terminalThemeDescription(lightTheme)}
          control={
            <Box sx={{ width: 280, maxWidth: '100%' }}>
              <TerminalSchemeSelect
                id="light-terminal-theme"
                label="Light terminal theme"
                hideLabel
                matchTheme={lightTheme}
                value={prefs.lightTerminalScheme}
                onChange={(lightTerminalScheme) => prefs.set({ lightTerminalScheme })}
              />
            </Box>
          }
        />
        <SettingRow
          label="Dark terminal theme"
          description={terminalThemeDescription(darkTheme)}
          control={
            <Box sx={{ width: 280, maxWidth: '100%' }}>
              <TerminalSchemeSelect
                id="dark-terminal-theme"
                label="Dark terminal theme"
                hideLabel
                firstMode="dark"
                matchTheme={darkTheme}
                value={prefs.darkTerminalScheme}
                onChange={(darkTerminalScheme) => prefs.set({ darkTerminalScheme })}
              />
            </Box>
          }
        />
        <SettingRow
          label="Text color"
          description={
            prefs.fontColor
              ? "Replaces the scheme's default text color. Output that picks its own ANSI colors keeps the scheme palette."
              : 'Following the color scheme.'
          }
          control={
            <>
              {prefs.fontColor ? (
                <Button size="small" onClick={() => prefs.set({ fontColor: '' })}>
                  Use scheme color
                </Button>
              ) : null}
              <ColorWell
                label="Text color"
                value={prefs.fontColor || schemeForeground}
                onChange={(fontColor) => prefs.set({ fontColor })}
              />
            </>
          }
        />
        <SettingRow
          label="Background color"
          description={
            prefs.backgroundColor
              ? "Replaces the scheme's background in every terminal."
              : 'Following the color scheme.'
          }
          control={
            <>
              {prefs.backgroundColor ? (
                <Button size="small" onClick={() => prefs.set({ backgroundColor: '' })}>
                  Use scheme color
                </Button>
              ) : null}
              <ColorWell
                label="Background color"
                value={prefs.backgroundColor || schemeBackground}
                onChange={(backgroundColor) => prefs.set({ backgroundColor })}
              />
            </>
          }
        />
      </SettingsGroup>

      <CustomTerminalSchemeSettings />

      <SettingsGroup title="Terminal font">
        <SettingRow
          label="Font family"
          labelFor="settings-font-family"
          description={
            fontCatalogLoading ? (
              'Reading installed fonts…'
            ) : selectedFontAvailable === false ? (
              <Box component="span" sx={{ color: 'error.main' }}>
                {prefs.fontFamily.trim() || 'This font'} is not installed; JetBrains Mono is used instead.
              </Box>
            ) : installedFontFamilies ? (
              'JetBrains Mono is bundled; the other choices are installed on this machine.'
            ) : (
              'JetBrains Mono is bundled; other font names use the system installation when available.'
            )
          }
          control={
            <Autocomplete
              id="settings-font-family"
              freeSolo
              loading={fontCatalogLoading}
              options={fontFamilies}
              inputValue={prefs.fontFamily}
              onInputChange={(_e, value) => prefs.set({ fontFamily: value })}
              sx={{ width: 280 }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  error={!fontCatalogLoading && selectedFontAvailable === false}
                />
              )}
            />
          }
        />
        <SettingRow
          label="Font size"
          control={
            <RowSlider
              label="Font size"
              min={8}
              max={24}
              value={prefs.monoFontSize}
              display={`${prefs.monoFontSize}px`}
              onChange={(monoFontSize) => prefs.set({ monoFontSize })}
            />
          }
        />
        <SettingRow
          label="Line height"
          control={
            <RowSlider
              label="Line height"
              min={1}
              max={1.6}
              step={0.05}
              value={prefs.lineHeight}
              display={prefs.lineHeight.toFixed(2)}
              onChange={(lineHeight) => prefs.set({ lineHeight })}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup title="Cursor">
        <SettingRow
          label="Cursor style"
          control={
            <ToggleButtonGroup
              exclusive
              size="small"
              aria-label="Cursor style"
              value={prefs.cursorStyle}
              onChange={(_e, v: 'block' | 'underline' | 'bar' | null) => {
                if (v) prefs.set({ cursorStyle: v });
              }}
            >
              <ToggleButton value="block" sx={{ px: 1.5, fontFamily: 'monospace' }}>
                ▉ Block
              </ToggleButton>
              <ToggleButton value="underline" sx={{ px: 1.5, fontFamily: 'monospace' }}>
                ▁ Underline
              </ToggleButton>
              <ToggleButton value="bar" sx={{ px: 1.5, fontFamily: 'monospace' }}>
                ▏ Bar
              </ToggleButton>
            </ToggleButtonGroup>
          }
        />
        <SettingRow
          label="Blinking cursor"
          labelFor="settings-cursor-blink"
          control={<PreferenceSwitch id="settings-cursor-blink" prefs={prefs} name="cursorBlink" />}
        />
      </SettingsGroup>

      <SettingsGroup title="Buffer & rendering">
        <SettingRow
          label="Scrollback lines"
          labelFor="settings-scrollback"
          description="How much output each terminal keeps above the screen."
          control={
            <TextField
              id="settings-scrollback"
              type="number"
              value={prefs.scrollback}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isInteger(v) && v >= 0 && v <= 1_000_000) prefs.set({ scrollback: v });
              }}
              slotProps={{ htmlInput: { min: 0, max: 1_000_000 } }}
              sx={{ width: 140 }}
            />
          }
        />
        <SettingRow
          label="GPU renderer (WebGL)"
          labelFor="settings-webgl"
          description="Paints terminals on the GPU instead of the DOM: smoother under heavy output, slightly more CPU while idle. Where WebGL is unavailable, terminals keep the standard renderer."
          control={<PreferenceSwitch id="settings-webgl" prefs={prefs} name="webglRenderer" />}
        />
      </SettingsGroup>
    </SettingsPage>
  );
}
