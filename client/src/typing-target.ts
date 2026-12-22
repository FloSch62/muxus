/**
 * Text entry always wins: bindings never fire inside inputs or any editable
 * element. The terminal is the exception — its helper textarea is where
 * terminal chords are supposed to work — and Monaco only passes the commands
 * marked `inEditor`. A search field marked `data-app-shortcuts` keeps only the
 * chords that edit its text: the keyboard comes there by itself, in a new tab
 * or with a tab that comes back to the front, and no shortcut would work until
 * it is clicked away.
 */
export function typingTarget(target: EventTarget | null): 'text' | 'search' | 'editor' | undefined {
  if (!(target instanceof Element)) return undefined;
  if (target.closest('.xterm')) return undefined;
  if (target.closest('.monaco-editor')) return 'editor';
  if (target.closest('[data-app-shortcuts]')) return 'search';
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
    ? 'text'
    : undefined;
}
