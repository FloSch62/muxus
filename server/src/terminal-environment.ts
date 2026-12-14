/** The native tmux control client also receives kitty graphics and OSC 8 links. */
export const PI_DEFAULTS = {
  PI_IMAGE_PROTOCOL: 'kitty',
  PI_HYPERLINKS: '1',
} as const;

/** Some programs look for "kitty" in the terminal name to enable inline images.
 * Keep TERM separate so hosts can continue to use their xterm-256color entry.
 * Rex and tmux provide their own terminal identities. */
export const TERMINAL_DEFAULTS = {
  COLORTERM: 'truecolor',
  TERM_PROGRAM: 'muxus-kitty',
  ...PI_DEFAULTS,
} as const;
