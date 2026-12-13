import type * as Monaco from 'monaco-editor/editor/editor.api';

/**
 * Highlighting for Nokia SR OS (MD-CLI braces, flat paths, classic CLI) and
 * SR Linux (braces and `set /` lines) that works before and without the
 * language server: comments, strings, addresses, ports and the first word
 * of a line. srpls adds what only the YANG model knows (container, list,
 * leaf, key) as semantic tokens on top.
 */

const ADDRESS_RULES: Monaco.languages.IMonarchLanguageRule[] = [
  [/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/, 'number'],
  [/\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7}(?:\/\d{1,3})?(?![\w:])/i, 'number'],
  [/\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/i, 'number'],
];

/** Port, connector, MDA and SAP ids (1/1/c1/1:100, esat-1/1/1) and SR Linux interfaces (ethernet-1/1.0, lag1). */
const ID_RULES: Monaco.languages.IMonarchLanguageRule[] = [
  [/\b(?:esat-|pxc-)?\d+\/\d+(?:\/c?\d+){0,3}(?::[\w.*-]+)?(?=[\s{}"]|$)/, 'type'],
  [/\b(?:ethernet|lag|mgmt|irb|lo|system|vhn|enp\w*)-?\d+(?:\/\d+){0,3}(?:\.\d+)?\b/, 'type'],
  [/\blag-\d+(?::[\w.*-]+)?\b/, 'type'],
];

const VALUE_RULES: Monaco.languages.IMonarchLanguageRule[] = [
  [/\b(?:enable|disable|true|false|up|down)\b/, 'keyword'],
  [/\b\d+(?:\.\d+)?\b/, 'number'],
];

const STRING_STATE: Monaco.languages.IMonarchLanguageRule[] = [
  [/[^\\"]+/, 'string'],
  [/\\./, 'string.escape'],
  [/"/, 'string', '@pop'],
];

export const SROS_GRAMMAR: Monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  ignoreCase: false,
  tokenizer: {
    root: [
      [/^\s*#.*$/, 'comment'],
      // The indices the router keeps for itself: not for editing, so kept quiet.
      [/^(\s*)(persistent-indices)(\s*)(\{)/, ['', 'comment', '', { token: 'comment', next: '@quiet' }]],
      [/^(\s*)(\/?configure)\b/, ['', 'keyword']],
      [/^(\s*)(exit)(\s+all)?(\s*)$/, ['', 'keyword', 'keyword', '']],
      [/^(\s*)((?:no\s+)?shutdown)(\s*)$/, ['', 'keyword', '']],
      [/^(\s*)(\/)(\S+)/, ['', 'delimiter', 'keyword']],
      [/^(\s*)([a-z][\w-]*)/, ['', 'attribute.name']],
      { include: '@values' },
    ],
    values: [
      [/"/, 'string', '@string'],
      [/[{}]/, '@brackets'],
      [/#.*$/, 'comment'],
      ...ADDRESS_RULES,
      ...ID_RULES,
      ...VALUE_RULES,
      [/[a-zA-Z_][\w.-]*/, ''],
    ],
    string: STRING_STATE,
    quiet: [
      [/\{/, 'comment', '@quiet'],
      [/\}/, 'comment', '@pop'],
      [/[^{}]+/, 'comment'],
    ],
  },
};

export const SRLINUX_GRAMMAR: Monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  ignoreCase: false,
  tokenizer: {
    root: [
      [/^\s*(?:#|\/\/|!).*$/, 'comment'],
      [/^(\s*)(set|delete|insert|replace)(\s+)(\/)/, ['', 'keyword', '', 'delimiter']],
      [/^(\s*)(info|enter|commit|diff|discard)\b/, ['', 'keyword']],
      [/^(\s*)([a-z][\w-]*)/, ['', 'attribute.name']],
      { include: '@values' },
    ],
    values: [
      [/"/, 'string', '@string'],
      [/[{}[\]]/, '@brackets'],
      ...ADDRESS_RULES,
      ...ID_RULES,
      ...VALUE_RULES,
      [/[a-zA-Z_][\w.-]*/, ''],
    ],
    string: STRING_STATE,
  },
};

/** Words run over dashes, slashes and colons: admin-state, ethernet-1/1, 1/1/c1:100. */
const WORD_PATTERN = /[A-Za-z0-9_][A-Za-z0-9_./:@*-]*/;

function configuration(lineComment: string): Monaco.languages.LanguageConfiguration {
  return {
    comments: { lineComment },
    brackets: [
      ['{', '}'],
      ['[', ']'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '"', close: '"', notIn: ['string', 'comment'] },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '"', close: '"' },
    ],
    folding: { markers: { start: /\{\s*$/, end: /^\s*\}/ } },
    indentationRules: {
      increaseIndentPattern: /\{\s*$/,
      decreaseIndentPattern: /^\s*\}/,
    },
    wordPattern: WORD_PATTERN,
  };
}

export function registerSrLanguages(monaco: typeof Monaco): void {
  const known = new Set(monaco.languages.getLanguages().map((language) => language.id));
  if (!known.has('sros')) {
    monaco.languages.register({ id: 'sros', aliases: ['Nokia SR OS', 'sros'], extensions: ['.sros.cfg'] });
  }
  if (!known.has('srlinux')) {
    monaco.languages.register({ id: 'srlinux', aliases: ['Nokia SR Linux', 'srlinux'], extensions: ['.srl.cfg'] });
  }
  monaco.languages.setMonarchTokensProvider('sros', SROS_GRAMMAR);
  monaco.languages.setMonarchTokensProvider('srlinux', SRLINUX_GRAMMAR);
  monaco.languages.setLanguageConfiguration('sros', configuration('#'));
  monaco.languages.setLanguageConfiguration('srlinux', configuration('#'));
}
