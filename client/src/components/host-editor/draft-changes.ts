import { sameAntiIdleDraft, type AntiIdleDraft } from '../../anti-idle.js';
import { forwardTyped, type ForwardDraft } from '../../forward-rule.js';
import { sameLoginSequenceDraft, type LoginSequenceDraft } from '../../login-sequence.js';
import { sameSessionLoggingDraft, type HostSessionLoggingDraft } from '../../session-logging-policy.js';
import { samePastePromptWaitDraft, type PastePromptWaitDraft } from '../../terminal/paste-prompt.js';
import type { HostDraft } from './draft.js';

/** Whether a host editor's draft differs from what the editor opened with. */
export function draftChanged<Draft extends object>(draft: Draft, opened: Draft): boolean {
  if (draft === opened) return false;
  const fields = Object.keys({ ...opened, ...draft }) as Array<keyof Draft & string>;
  return fields.some((field) => !sameField(field, draft[field], opened[field]));
}

/**
 * The same for an SSH host. `rootConfig` is the config file an empty `file`
 * stands for, so picking another file and going back changes nothing.
 */
export function hostDraftChanged(draft: HostDraft, opened: HostDraft, rootConfig?: string): boolean {
  const comparable = (host: HostDraft): HostDraft => ({
    ...host,
    file: host.file || (rootConfig ?? ''),
    // Every choice of a sign-in sets it, but it says something only about key files.
    identitiesOnly: host.authMode === 'key' ? host.identitiesOnly : undefined,
  });
  return draft !== opened && draftChanged(comparable(draft), comparable(opened));
}

/** Settings that keep what was typed while switched off are the same when they would save the same. */
function sameField(field: string, a: unknown, b: unknown): boolean {
  switch (field) {
    case 'sessionLogging':
      return sameSessionLoggingDraft(a as HostSessionLoggingDraft, b as HostSessionLoggingDraft);
    case 'loginSequence':
      return sameLoginSequenceDraft(a as LoginSequenceDraft, b as LoginSequenceDraft);
    case 'pastePromptWait':
      return samePastePromptWaitDraft(a as PastePromptWaitDraft, b as PastePromptWaitDraft);
    case 'antiIdle':
      return sameAntiIdleDraft(a as AntiIdleDraft, b as AntiIdleDraft);
    case 'pendingForward':
      return !forwardTyped(a as ForwardDraft) && !forwardTyped(b as ForwardDraft);
    default:
      return a === b || JSON.stringify(a) === JSON.stringify(b);
  }
}
