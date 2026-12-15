/** The first theme in each mode is its default. Each has a companion terminal
 * scheme, used unless the user pinned a scheme for that mode or host. */
export const APP_THEMES = {
  light: [
    {
      id: 'light',
      name: 'Light',
      mode: 'light',
      terminalScheme: 'vscode-light',
      sidebar: '#f1f1f3',
      sidebarEdge: '#dbdbe0',
      sidebarInk: '#3f3f49',
      sheet: '#ffffff',
      paper: '#ffffff',
      text: '#1c1c21',
      muted: '#666670',
      primary: '#3b66f5',
      secondary: '#0d9488',
      success: '#16a34a',
      warning: '#b07a10',
      error: '#dc2626',
      info: '#2563eb',
    },
    {
      id: 'cloud',
      name: 'Cloud',
      mode: 'light',
      terminalScheme: 'vscode-light',
      sidebar: '#edf1f7',
      sidebarEdge: '#d3dae6',
      sidebarInk: '#354258',
      sheet: '#ffffff',
      paper: '#ffffff',
      text: '#182337',
      muted: '#56657b',
      primary: '#2355c7',
      secondary: '#08756e',
      success: '#0d7649',
      warning: '#895808',
      error: '#c43345',
      info: '#2167b1',
    },
    {
      id: 'linen',
      name: 'Linen',
      mode: 'light',
      terminalScheme: 'paper',
      sidebar: '#eee8dd',
      sidebarEdge: '#d9cfbf',
      sidebarInk: '#514638',
      sheet: '#fcf9f2',
      paper: '#fffcf6',
      text: '#332c26',
      muted: '#6c6053',
      primary: '#a34320',
      secondary: '#356d65',
      success: '#426c37',
      warning: '#855504',
      error: '#bb3444',
      info: '#356789',
    },
    {
      id: 'latte',
      name: 'Latte',
      mode: 'light',
      terminalScheme: 'catppuccin-latte',
      sidebar: '#e6e9ef',
      sidebarEdge: '#ccd0da',
      sidebarInk: '#4c4f69',
      sheet: '#eff1f5',
      paper: '#fafbfe',
      text: '#373a54',
      muted: '#5c5f77',
      primary: '#762fd3',
      secondary: '#0b6b70',
      success: '#2b731e',
      warning: '#965800',
      error: '#b80b31',
      info: '#1856ce',
      syntax: { keyword: 'primary', number: 'warning', string: 'success' },
    },
  ],
  dark: [
    {
      id: 'dark',
      name: 'Dark',
      mode: 'dark',
      terminalScheme: 'vscode-dark',
      sidebar: '#1d1d22',
      sidebarEdge: '#393941',
      sidebarInk: '#ececf0',
      sheet: '#26262c',
      paper: '#2e2e35',
      text: '#ececf0',
      muted: '#b0b0bb',
      primary: '#7b95fc',
      secondary: '#2dd4bf',
      success: '#4ade80',
      warning: '#e7b341',
      error: '#f87171',
      info: '#60a5fa',
    },
    {
      id: 'fjord',
      name: 'Fjord',
      mode: 'dark',
      terminalScheme: 'nord',
      sidebar: '#192433',
      sidebarEdge: '#3d526a',
      sidebarInk: '#d5e5ee',
      sheet: '#243245',
      paper: '#2c3d52',
      text: '#e5f1f8',
      muted: '#aec4d5',
      primary: '#66dfce',
      secondary: '#a3baff',
      success: '#93dba2',
      warning: '#f3c779',
      error: '#ff9391',
      info: '#86c9ff',
    },
    {
      id: 'dracula',
      name: 'Dracula',
      mode: 'dark',
      terminalScheme: 'dracula',
      sidebar: '#21222c',
      sidebarEdge: '#44475a',
      sidebarInk: '#f8f8f2',
      sheet: '#282a36',
      paper: '#323443',
      text: '#f8f8f2',
      muted: '#a4aed5',
      primary: '#bd93f9',
      secondary: '#ff79c6',
      success: '#50fa7b',
      warning: '#f1fa8c',
      error: '#ff7474',
      info: '#8be9fd',
      syntax: { keyword: 'secondary', number: 'primary', string: 'warning' },
    },
    {
      id: 'nord',
      name: 'Nord',
      mode: 'dark',
      terminalScheme: 'nord',
      sidebar: '#252a34',
      sidebarEdge: '#4c566a',
      sidebarInk: '#d8dee9',
      sheet: '#2e3440',
      paper: '#3b4252',
      text: '#eceff4',
      muted: '#b7c3d6',
      primary: '#88c0d0',
      secondary: '#d2accc',
      success: '#a3be8c',
      warning: '#ebcb8b',
      error: '#f69aa1',
      info: '#9fbede',
      syntax: { keyword: 'info', number: 'secondary', string: 'success' },
    },
  ],
} as const;

export const ALL_APP_THEMES = [...APP_THEMES.light, ...APP_THEMES.dark] as const;

type ThemeMode = keyof typeof APP_THEMES;
export type AppTheme = (typeof APP_THEMES)[ThemeMode][number];
type ThemeId<M extends ThemeMode> = (typeof APP_THEMES)[M][number]['id'];

export interface ThemePreferences {
  lightTheme: ThemeId<'light'>;
  darkTheme: ThemeId<'dark'>;
}

/** Choosing a theme remembers it without changing the other mode's choice. */
export function themePreference(theme: AppTheme): Partial<ThemePreferences> {
  return theme.mode === 'light' ? { lightTheme: theme.id } : { darkTheme: theme.id };
}

export function themeLabel(theme: AppTheme): string {
  return theme.id === theme.mode ? `${theme.name} theme` : `${theme.name} ${theme.mode} theme`;
}

/** Keep earlier dark selections working in saved preferences and backups. */
export function savedThemeId<M extends ThemeMode>(mode: M, value: unknown): ThemeId<M> | undefined {
  const id = value === 'classic' || value === 'graphite' ? 'dark' : value;
  const themes: readonly { id: ThemeId<M> }[] = APP_THEMES[mode];
  return themes.find((theme) => theme.id === id)?.id;
}

export function themeForMode(prefs: Partial<ThemePreferences>, mode: ThemeMode): AppTheme {
  const themes = APP_THEMES[mode];
  const id = mode === 'light' ? prefs.lightTheme : prefs.darkTheme;
  return themes.find((theme) => theme.id === id) ?? themes[0];
}
