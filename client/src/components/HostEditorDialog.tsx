import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import Dialog from '@mui/material/Dialog';
import AltRouteIcon from '@mui/icons-material/AltRoute';
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import HighlightOutlinedIcon from '@mui/icons-material/HighlightOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import LoginOutlinedIcon from '@mui/icons-material/LoginOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import SwapHorizOutlinedIcon from '@mui/icons-material/SwapHorizOutlined';
import { useQueryClient } from '@tanstack/react-query';
import type { HostUpsertRequest, OpenSshMetadataPatch, SavedHostProfile } from '@muxus/shared';
import {
  useSavedHostProfiles,
  useSessionLoggingPolicy,
  useSshConfig,
  useSshKeys,
} from '../api/queries.js';
import { saveSessionLoggingPolicy, useSaveSessionLoggingPolicy } from '../api/session-history.js';
import {
  patchHostProfileMetadata,
  saveHostProfile,
  useDeleteHostProfile,
  useSaveHostProfile,
  useUpdateHostProfileMetadata,
} from '../api/profiles.js';
import { useSharedHostCaption } from '../api/shared-sessions.js';
import {
  createHosts,
  fetchHostPreview,
  patchSshMetadata,
  useDeleteHost,
  useUpdateSshMetadata,
  useUpsertHost,
} from '../api/ssh-config.js';
import { antiIdleFromDraft } from '../anti-idle.js';
import { confirmDeleteHost, shortenSshPath } from '../host-actions.js';
import { loginSequenceFromDraft } from '../login-sequence.js';
import { connectSavedHost, connectTarget } from '../session-actions.js';
import {
  hostSessionLoggingDraft,
  sessionLoggingPolicyInput,
} from '../session-logging-policy.js';
import { confirmAction } from '../state/dialogs.js';
import { usePrefsStore } from '../state/prefs.js';
import { showToast } from '../state/toast.js';
import { useUiStore, type HostEditorState } from '../state/ui.js';
import { customTerminalInputModes, terminalInputModesPatch } from '../terminal/input-modes.js';
import { pastePromptWaitFromDraft } from '../terminal/paste-prompt.js';
import { AdvancedSection } from './host-editor/AdvancedSection.js';
import { AuthSection } from './host-editor/AuthSection.js';
import {
  blankDraft,
  draftFromEntry,
  draftFromSavedSshProfile,
  draftProblem,
  draftToRequest,
  draftJumpFallbacks,
  draftToSavedSshInput,
  identityAgentForDetection,
  environmentDiscoveryFromDraft,
  type HostDraft,
} from './host-editor/draft.js';
import { draftChanged, hostDraftChanged } from './host-editor/draft-changes.js';
import { EditorShell, type EditorSectionDef } from './host-editor/EditorShell.js';
import { ForwardsSection } from './host-editor/ForwardsSection.js';
import { GeneralSection } from './host-editor/GeneralSection.js';
import { HighlightingSection } from './host-editor/HighlightingSection.js';
import { LoggingSection } from './host-editor/LoggingSection.js';
import { LoginSequenceSection } from './host-editor/LoginSequenceSection.js';
import { TerminalAppearanceSection } from './host-editor/TerminalAppearanceSection.js';
import {
  blankNativeDraft,
  nativeDraftFromProfile,
  type NativeHostDraft,
} from './host-editor/native-draft.js';
import {
  describeDraftRange,
  expandDraftRange,
  rangeExample,
  type DraftRange,
} from './host-editor/name-range.js';
import { saveHostRange, summarizeRangeSave, type RangeSaveSteps } from './host-editor/range-save.js';
import { RouteSection } from './host-editor/RouteSection.js';
import {
  blankDesktopDraft,
  desktopDraftFromProfile,
  type DesktopHostDraft,
} from './host-editor/desktop-draft.js';
import type { ConnectionKind } from './host-editor/EditorShell.js';
import { NativeHostEditorContent } from './NativeHostEditorContent.js';
import { RemoteDesktopHostEditorContent } from './RemoteDesktopHostEditorContent.js';
import { ManagementHostEditorContent } from './ManagementHostEditorContent.js';
import { RexHostEditorContent } from './RexHostEditorContent.js';
import { WebHostEditorContent } from './WebHostEditorContent.js';
import { blankWebDraft, webDraftFromProfile, type WebHostDraft } from './host-editor/web-draft.js';
import {
  blankManagementDraft,
  managementDraftFromProfile,
  type ManagementHostDraft,
} from './host-editor/management-draft.js';

type Section =
  | 'general'
  | 'appearance'
  | 'auth'
  | 'route'
  | 'forwards'
  | 'login'
  | 'logging'
  | 'highlighting'
  | 'advanced';
type OpenState = Exclude<HostEditorState, false>;
type SshEditorState = Extract<
  OpenState,
  { mode: 'new' | 'duplicate' | 'edit' | 'duplicate-profile' | 'edit-profile' }
>;

/** Set while a range save runs, so nothing can close its dialog midway. */
const rangeSaveRunning = { current: false };

export function HostEditorDialog() {
  const state = useUiStore((s) => s.hostEditor);
  const setState = useUiStore((s) => s.setHostEditor);
  const unsaved = useRef(false);
  if (!state) return null;

  const cancel = async () => {
    // A range save keeps running after its dialog is gone; keep it open.
    if (rangeSaveRunning.current) return;
    if (
      unsaved.current &&
      !(await confirmAction({
        title: 'Discard changes?',
        description: 'The host has unsaved changes.',
        confirmLabel: 'Discard',
        destructive: true,
      }))
    ) {
      return;
    }
    // A save that was under way may have closed this editor behind the question.
    if (useUiStore.getState().hostEditor === state) setState(false);
  };

  return (
    <Dialog
      open
      onClose={() => void cancel()}
      maxWidth="md"
      fullWidth
      slotProps={{
        paper: {
          sx: {
            height: 650,
          },
        },
      }}
    >
      <HostEditorBody state={state} unsaved={unsaved} onCancel={() => void cancel()} />
    </Dialog>
  );
}

/**
 * Owns the drafts for both editors so switching the connection type while
 * creating a host swaps the form but never loses what was already typed.
 */
function HostEditorBody({
  state,
  unsaved,
  onCancel,
}: {
  state: OpenState;
  /** Kept up to date with whether closing now would lose something. */
  unsaved: RefObject<boolean>;
  onCancel: () => void;
}) {
  const [opened, setOpened] = useState(() => initialDrafts(state));
  const [sshDraft, setSshDraft] = useState<HostDraft>(opened.ssh);
  const [nativeDraft, setNativeDraft] = useState<NativeHostDraft>(opened.native);
  const [desktopDraft, setDesktopDraft] = useState<DesktopHostDraft>(opened.desktop);
  const [managementDraft, setManagementDraft] = useState<ManagementHostDraft>(opened.management);
  const [webDraft, setWebDraft] = useState<WebHostDraft>(opened.web);
  const [rexHost, setRexHost] = useState(opened.rex);
  const lastIdentity = useRef(stateIdentity(state));

  // Re-seed only when the edited entry itself changes — a connection-type
  // switch keeps the same identity, so both drafts survive it.
  useEffect(() => {
    const identity = stateIdentity(state);
    if (identity === lastIdentity.current) return;
    lastIdentity.current = identity;
    const next = initialDrafts(state);
    setOpened(next);
    setSshDraft(next.ssh);
    setNativeDraft(next.native);
    setDesktopDraft(next.desktop);
    setManagementDraft(next.management);
    setWebDraft(next.web);
    setRexHost(next.rex);
  }, [state]);

  // What the server adds after opening is not a change of the user's.
  const fillSshDraft = useCallback((fill: (draft: HostDraft) => HostDraft) => {
    setOpened((current) => ({ ...current, ssh: fill(current.ssh) }));
    setSshDraft(fill);
  }, []);
  const fillNativeDraft = useCallback((fill: (draft: NativeHostDraft) => NativeHostDraft) => {
    setOpened((current) => ({ ...current, native: fill(current.native) }));
    setNativeDraft(fill);
  }, []);

  const { data: config } = useSshConfig();
  unsaved.current =
    hostDraftChanged(sshDraft, opened.ssh, config?.path) ||
    draftChanged(nativeDraft, opened.native) ||
    draftChanged(desktopDraft, opened.desktop) ||
    draftChanged(managementDraft, opened.management) ||
    draftChanged(webDraft, opened.web) ||
    rexHost !== opened.rex;

  const kind = editorKind(state);
  if (kind === 'ssh') {
    return (
      <SshHostEditorContent
        state={state as SshEditorState}
        draft={sshDraft}
        setDraft={setSshDraft}
        fillDraft={fillSshDraft}
        onCancel={onCancel}
      />
    );
  }
  if (kind === 'web') {
    return <WebHostEditorContent state={state} draft={webDraft} setDraft={setWebDraft} onCancel={onCancel} />;
  }
  if (kind === 'rex') {
    return <RexHostEditorContent state={state} typed={rexHost} setTyped={setRexHost} onCancel={onCancel} />;
  }
  if (kind === 'gnmi' || kind === 'netconf') {
    return (
      <ManagementHostEditorContent
        state={state}
        kind={kind}
        draft={managementDraft}
        setDraft={setManagementDraft}
        onCancel={onCancel}
      />
    );
  }
  if (kind === 'rdp' || kind === 'vnc') {
    return (
      <RemoteDesktopHostEditorContent
        state={state}
        kind={kind}
        draft={desktopDraft}
        setDraft={setDesktopDraft}
        onCancel={onCancel}
      />
    );
  }
  return (
    <NativeHostEditorContent
      state={state}
      kind={kind}
      draft={nativeDraft}
      setDraft={setNativeDraft}
      fillDraft={fillNativeDraft}
      onCancel={onCancel}
    />
  );
}

function editorKind(state: OpenState): ConnectionKind {
  if (state.mode === 'new') return state.kind ?? 'ssh';
  if (state.mode === 'edit-profile' || state.mode === 'duplicate-profile') {
    return state.entry.kind;
  }
  return 'ssh';
}

function stateIdentity(state: OpenState): string {
  if (state.mode === 'new') {
    return `new:${state.prefillTarget ?? ''}:${state.group ?? ''}:${state.draft?.aliasText ?? ''}`;
  }
  if (state.mode === 'edit-profile' || state.mode === 'duplicate-profile') {
    return `${state.mode}:${state.entry.id}`;
  }
  return `${state.mode}:${state.entry.file}:${state.entry.alias}`;
}

function initialDrafts(state: OpenState) {
  return {
    ssh: initialSshDraft(state),
    native: initialNativeDraft(state),
    desktop: initialDesktopDraft(state),
    management: initialManagementDraft(state),
    web: initialWebDraft(state),
    rex: initialRexHost(state),
  };
}

function initialSshDraft(state: OpenState): HostDraft {
  if (state.mode === 'new') {
    if (state.draft) return state.draft;
    return blankDraft(
      state.prefillTarget,
      state.group,
      usePrefsStore.getState().newSshHostStorage,
    );
  }
  if (state.mode === 'edit' || state.mode === 'duplicate') {
    return draftFromEntry(state.entry, state.mode === 'duplicate');
  }
  if (
    (state.mode === 'edit-profile' || state.mode === 'duplicate-profile') &&
    state.entry.profile.kind === 'ssh'
  ) {
    return draftFromSavedSshProfile(
      state.entry,
      state.mode === 'duplicate-profile',
    );
  }
  return blankDraft();
}

/** The host a new Rex entry starts with: what was typed into the search box, if anything. */
function initialRexHost(state: OpenState): string {
  return state.mode === 'new' ? (state.prefillTarget ?? '') : '';
}

function initialNativeDraft(state: OpenState): NativeHostDraft {
  if (
    (state.mode === 'edit-profile' || state.mode === 'duplicate-profile') &&
    (state.entry.profile.kind === 'telnet' || state.entry.profile.kind === 'serial')
  ) {
    return nativeDraftFromProfile(
      state.entry,
      state.mode === 'duplicate-profile',
    );
  }
  return blankNativeDraft(
    state.mode === 'new' ? state.prefillTarget : undefined,
    state.mode === 'new' ? state.group : undefined,
  );
}

function initialDesktopDraft(state: OpenState): DesktopHostDraft {
  if (
    (state.mode === 'edit-profile' || state.mode === 'duplicate-profile') &&
    (state.entry.profile.kind === 'rdp' || state.entry.profile.kind === 'vnc')
  ) {
    return desktopDraftFromProfile(state.entry, state.mode === 'duplicate-profile');
  }
  return blankDesktopDraft(
    state.mode === 'new' ? state.prefillTarget : undefined,
    state.mode === 'new' ? state.group : undefined,
  );
}

function initialWebDraft(state: OpenState): WebHostDraft {
  if (
    (state.mode === 'edit-profile' || state.mode === 'duplicate-profile') &&
    state.entry.profile.kind === 'web'
  ) {
    return webDraftFromProfile(state.entry, state.mode === 'duplicate-profile');
  }
  return blankWebDraft(
    state.mode === 'new' ? state.prefillTarget : undefined,
    state.mode === 'new' ? state.group : undefined,
    state.mode === 'new' ? state.prefillGateway : undefined,
  );
}

function initialManagementDraft(state: OpenState): ManagementHostDraft {
  if (
    (state.mode === 'edit-profile' || state.mode === 'duplicate-profile') &&
    (state.entry.profile.kind === 'gnmi' || state.entry.profile.kind === 'netconf')
  ) {
    return managementDraftFromProfile(state.entry, state.mode === 'duplicate-profile');
  }
  const draft = blankManagementDraft(
    state.mode === 'new' ? state.prefillTarget : undefined,
    state.mode === 'new' ? state.group : undefined,
    state.mode === 'new' ? state.prefillGateway : undefined,
  );
  return state.mode === 'new' && state.prefillName ? { ...draft, name: state.prefillName } : draft;
}

/**
 * The SSH editor persists either a standard OpenSSH Host block or a
 * self-contained Muxus database profile. Both paths share the same explicit
 * addressing, authentication, routing, forwarding, logging, and presentation
 * controls; only OpenSSH storage exposes raw ssh_config options.
 */
function SshHostEditorContent({
  state,
  draft,
  setDraft,
  fillDraft,
  onCancel,
}: {
  state: SshEditorState;
  draft: HostDraft;
  setDraft: Dispatch<SetStateAction<HostDraft>>;
  /** Completes the draft with what arrives after the editor opened. */
  fillDraft: (fill: (draft: HostDraft) => HostDraft) => void;
  onCancel: () => void;
}) {
  const setState = useUiStore((s) => s.setHostEditor);
  const { data: config } = useSshConfig();
  const { data: savedData } = useSavedHostProfiles();
  const editingProfile =
    (state.mode === 'edit-profile' || state.mode === 'duplicate-profile') &&
    state.entry.profile.kind === 'ssh'
      ? state.entry
      : undefined;
  const sharedCaption = useSharedHostCaption(state.mode === 'edit-profile' ? editingProfile : undefined);
  const inheritedIdentityAgent =
    state.mode === 'edit' && state.entry.options.identityAgent === undefined
      ? state.entry.resolved.identityAgent
      : undefined;
  const detectedIdentityAgent = identityAgentForDetection(draft, inheritedIdentityAgent);
  const { data: keys } = useSshKeys(true, detectedIdentityAgent);
  const loggingPolicyKey =
    state.mode === 'edit'
      ? `ssh:${state.entry.alias}`
      : state.mode === 'edit-profile'
        ? `profile:${state.entry.id}`
        : '*';
  const { data: loggingPolicy } = useSessionLoggingPolicy(loggingPolicyKey);

  const [section, setSection] = useState<Section>('general');
  const [preview, setPreview] = useState('');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const connectAfter = useRef(false);
  const savedAlias = useRef('');
  const savedProfile = useRef<SavedHostProfile | undefined>(undefined);

  const editing = state.mode === 'edit' ? state.entry : undefined;
  const previousAlias = editing?.alias;

  const close = () => setState(false);
  const finish = () => {
    close();
    if (!connectAfter.current) return;
    if (draft.storage === 'muxus') {
      if (savedProfile.current) connectSavedHost(savedProfile.current);
      return;
    }
    const alias = draft.aliasText.trim().split(/\s+/)[0];
    if (alias) connectTarget(alias);
  };
  const saveLoggingPolicy = useSaveSessionLoggingPolicy(finish);
  const updateMetadata = useUpdateSshMetadata(() => {
    saveLoggingPolicy.mutate({
      profileKey: `ssh:${savedAlias.current}`,
      policy: draft.sessionLogging.inherit
        ? null
        : sessionLoggingPolicyInput(draft.sessionLogging),
    });
  });
  const updateProfileMetadata = useUpdateHostProfileMetadata((profile) => {
    savedProfile.current = profile;
    saveLoggingPolicy.mutate({
      profileKey: `profile:${profile.id}`,
      policy: draft.sessionLogging.inherit
        ? null
        : sessionLoggingPolicyInput(draft.sessionLogging),
    });
  });
  const upsert = useUpsertHost((req) => {
    savedAlias.current = req.aliases[0] ?? '';
    updateMetadata.mutate({ alias: req.aliases[0] ?? '', patch: metadataPatch(draft) });
  });
  const saveProfile = useSaveHostProfile((profile) => {
    savedProfile.current = profile;
    updateProfileMetadata.mutate({ id: profile.id, patch: metadataPatch(draft) });
  });
  const deleteHost = useDeleteHost(close);
  const deleteProfile = useDeleteHostProfile(close);

  // New and duplicated hosts may name a range, e.g. app[2-10], to create one
  // host per number in a single save.
  const creating = state.mode === 'new' || state.mode === 'duplicate' || state.mode === 'duplicate-profile';
  const sourceName =
    state.mode === 'duplicate'
      ? state.entry.alias
      : state.mode === 'duplicate-profile'
        ? state.entry.name
        : undefined;
  const existingNames = useMemo(
    () =>
      new Set(
        (draft.storage === 'openssh'
          ? (config?.hosts ?? []).flatMap((host) => host.aliases)
          : (savedData?.profiles ?? []).map((profile) => profile.name)
        ).map((name) => name.toLowerCase()),
      ),
    [draft.storage, config, savedData],
  );
  const range = useMemo(
    () => (creating ? expandDraftRange(draft, sourceName, existingNames) : undefined),
    [creating, draft, sourceName, existingNames],
  );
  const [rangeProgress, setRangeProgress] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const loading = draft.sessionLogging.loaded ? null : 'Loading session logging settings…';
  const problem = loading ? null : range ? rangeProblem(range) : draftProblem(draft);
  const previewDraft = range?.drafts[0] ?? draft;

  useEffect(() => {
    if (!loggingPolicy || draft.sessionLogging.loaded) return;
    fillDraft((current) => {
      if (current.sessionLogging.loaded) return current;
      return {
        ...current,
        sessionLogging: hostSessionLoggingDraft(
          loggingPolicy,
          (state.mode !== 'edit' && state.mode !== 'edit-profile') ||
            !loggingPolicy.overridden,
        ),
      };
    });
  }, [draft.sessionLogging.loaded, fillDraft, loggingPolicy, state.mode]);

  // Live preview of the exact block text, rendered by the server (debounced).
  useEffect(() => {
    if (problem || previewDraft.storage !== 'openssh') return;
    const timer = setTimeout(() => {
      fetchHostPreview(draftToRequest(previewDraft, previousAlias))
        .then((text) => {
          setPreview(text);
          setPreviewError(null);
        })
        .catch((err: unknown) => setPreviewError(err instanceof Error ? err.message : String(err)));
    }, 350);
    return () => clearTimeout(timer);
  }, [previewDraft, problem, previousAlias]);

  const set = (patch: Partial<HostDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const saveRange = async (drafts: HostDraft[], connect: boolean) => {
    rangeSaveRunning.current = true;
    let report;
    try {
      report = await saveHostRange(drafts, rangeSaveSteps, setRangeProgress);
    } finally {
      rangeSaveRunning.current = false;
      setRangeProgress(null);
      void queryClient.invalidateQueries({ queryKey: ['ssh-config'] });
      void queryClient.invalidateQueries({ queryKey: ['saved-host-profiles'] });
      void queryClient.invalidateQueries({ queryKey: ['session-logging-policy'] });
    }
    const summary = summarizeRangeSave(report);
    if (report.created.length === 0) {
      // Nothing changed: keep the dialog so the range can be fixed.
      showToast('error', summary.message, summary.detail);
      return;
    }
    // Close this editor only; the dialog could not be closed meanwhile.
    if (useUiStore.getState().hostEditor === state) close();
    showToast(summary.severity, summary.message, summary.detail);
    if (!connect || summary.severity !== 'success') return;
    if (report.firstProfile) connectSavedHost(report.firstProfile);
    else if (drafts[0]) connectTarget(drafts[0].aliasText);
  };

  const save = (connect: boolean) => {
    if (range) {
      void saveRange(range.drafts, connect);
      return;
    }
    connectAfter.current = connect;
    if (draft.storage === 'muxus') {
      saveProfile.mutate(
        draftToSavedSshInput(
          draft,
          state.mode === 'edit-profile'
            ? editingProfile?.id
            : savedProfile.current?.id,
        ),
      );
      return;
    }
    upsert.mutate(draftToRequest(draft, previousAlias));
  };

  const title =
    state.mode === 'edit'
      ? `Edit ${state.entry.alias}`
      : state.mode === 'duplicate'
        ? `Duplicate ${state.entry.alias}`
        : state.mode === 'edit-profile'
          ? `Edit ${state.entry.name}`
          : state.mode === 'duplicate-profile'
            ? `Duplicate ${state.entry.name}`
            : 'Add host';

  const sections: EditorSectionDef<Section>[] = [
    { value: 'general', label: 'General', icon: <DnsOutlinedIcon fontSize="small" /> },
    {
      value: 'appearance',
      label: 'Terminal appearance',
      icon: <PaletteOutlinedIcon fontSize="small" />,
      count: [
        draft.terminalScheme,
        draft.terminalFontColor,
        draft.terminalBackgroundColor,
        draft.commandButtonGroup,
        draft.pasteLineDelayMs !== undefined || draft.pasteCharDelayMs !== undefined,
        draft.pastePromptWait.enabled,
        draft.antiIdle.enabled,
        customTerminalInputModes(draft.inputModes),
      ].filter(Boolean).length || undefined,
    },
    { value: 'auth', label: 'Authentication', icon: <KeyOutlinedIcon fontSize="small" /> },
    {
      value: 'route',
      label: 'Connection route',
      icon: <AltRouteIcon fontSize="small" />,
      count:
        draft.routeMode === 'jump'
          ? draft.proxyJump.length
          : draft.routeMode === 'command'
            ? 1
            : undefined,
    },
    { value: 'forwards', label: 'Forwarding', icon: <SwapHorizOutlinedIcon fontSize="small" />, count: draft.forwards.length },
    {
      value: 'login',
      label: 'Login sequence',
      icon: <LoginOutlinedIcon fontSize="small" />,
      count: draft.loginSequence.mode === 'custom' ? draft.loginSequence.steps.length : undefined,
    },
    { value: 'logging', label: 'Session logging', icon: <HistoryOutlinedIcon fontSize="small" /> },
    {
      value: 'highlighting',
      label: 'Highlighting',
      icon: <HighlightOutlinedIcon fontSize="small" />,
      count:
        draft.keywordHighlights.rules.length +
        (draft.keywordHighlights.profileId ? 1 : 0),
    },
    {
      value: 'advanced',
      label: 'Advanced',
      icon: <CodeOutlinedIcon fontSize="small" />,
      count:
        draft.extras.length +
        (draft.disableSftp ? 1 : 0) +
        (draft.consoleCompatibility ? 1 : 0) +
        (draft.systemOpenSsh ? 1 : 0) +
        (draft.discoverEnvironments === 'default' ? 0 : 1) +
        (draft.sourceControl === 'default' ? 0 : 1),
    },
  ];

  return (
    <EditorShell
      title={title}
      storage={
        sharedCaption ??
        (draft.storage === 'muxus'
          ? 'Saved in Muxus app data — ssh_config is unchanged'
          : `Saved to ${shortenSshPath(draft.file || config?.path || '~/.ssh/config')}`)
      }
      typeKind={state.mode === 'new' ? 'ssh' : undefined}
      onTypeChange={
        state.mode === 'new'
          ? (kind) => setState({ ...state, kind })
          : undefined
      }
      sections={sections}
      section={section}
      onSection={setSection}
      problem={problem}
      loading={loading}
      busy={
        upsert.isPending ||
        updateMetadata.isPending ||
        saveProfile.isPending ||
        updateProfileMetadata.isPending ||
        saveLoggingPolicy.isPending ||
        rangeProgress !== null
      }
      onDelete={
        state.mode === 'edit'
          ? () => {
              const { alias, file } = state.entry;
              void confirmDeleteHost({ name: alias, sshFile: file }).then((confirmed) => {
                if (confirmed) deleteHost.mutate(alias);
              });
            }
          : state.mode === 'edit-profile' && editingProfile
            ? () => {
                void confirmDeleteHost({ name: editingProfile.name }).then(
                  (confirmed) => {
                    if (confirmed) deleteProfile.mutate(editingProfile.id);
                  },
                );
              }
            : undefined
      }
      deletePending={deleteHost.isPending || deleteProfile.isPending}
      onClose={onCancel}
      onSave={save}
    >
      {section === 'general' && (
        <GeneralSection
          draft={draft}
          set={set}
          config={config}
          keys={keys}
          isNew={state.mode === 'new'}
          nameHelper={
            rangeProgress ??
            (range && !range.problem
              ? describeDraftRange(range.drafts)
              : state.mode === 'duplicate' || state.mode === 'duplicate-profile'
                ? `Tip: ${rangeExample(sourceName)} creates one copy per number`
                : undefined)
          }
        />
      )}
      {section === 'auth' && <AuthSection draft={draft} set={set} keys={keys} passwordEntry />}
      {section === 'appearance' && (
        <TerminalAppearanceSection value={draft} onChange={set} />
      )}
      {section === 'route' && (
        <RouteSection
          draft={draft}
          set={set}
          config={config}
          savedHosts={savedData?.profiles}
          selfProfileId={
            state.mode === 'edit-profile' ? editingProfile?.id : savedProfile.current?.id
          }
        />
      )}
      {section === 'forwards' && <ForwardsSection draft={draft} set={set} />}
      {section === 'login' && (
        <LoginSequenceSection
          value={draft.loginSequence}
          onChange={(loginSequence) => set({ loginSequence })}
          group={draft.group}
        />
      )}
      {section === 'logging' && (
        <LoggingSection
          value={draft.sessionLogging}
          onChange={(sessionLogging) =>
            set({
              sessionLogging: { ...draft.sessionLogging, ...sessionLogging },
            })
          }
        />
      )}
      {section === 'highlighting' && (
        <HighlightingSection
          config={draft.keywordHighlights}
          onChange={(keywordHighlights) => set({ keywordHighlights })}
        />
      )}
      {section === 'advanced' && (
        <AdvancedSection
          draft={draft}
          set={set}
          preview={preview}
          previewError={previewError}
          configBacked={draft.storage === 'openssh'}
        />
      )}
    </EditorShell>
  );
}

/** The Muxus-owned metadata both storages save next to the connection. */
function metadataPatch(draft: HostDraft): OpenSshMetadataPatch {
  const highlights = draft.keywordHighlights;
  return {
    displayName: draft.displayName.trim() || null,
    group: draft.group.trim() || null,
    color: draft.color ?? null,
    icon: draft.icon ?? null,
    terminalScheme: draft.terminalScheme ?? null,
    terminalFontColor: draft.terminalFontColor ?? null,
    terminalBackgroundColor: draft.terminalBackgroundColor ?? null,
    commandButtonGroup: draft.commandButtonGroup ?? null,
    pasteLineDelayMs: draft.pasteLineDelayMs ?? null,
    pasteCharDelayMs: draft.pasteCharDelayMs ?? null,
    pastePromptWait: pastePromptWaitFromDraft(draft.pastePromptWait),
    antiIdle: antiIdleFromDraft(draft.antiIdle),
    ...terminalInputModesPatch(draft.inputModes),
    disableSftp: draft.disableSftp,
    consoleCompatibility: draft.consoleCompatibility,
    systemOpenSsh: draft.systemOpenSsh,
    discoverEnvironments: environmentDiscoveryFromDraft(draft.discoverEnvironments),
    sourceControl: environmentDiscoveryFromDraft(draft.sourceControl),
    keywordHighlights:
      highlights.inheritGlobal && !highlights.profileId && highlights.rules.length === 0
        ? null
        : highlights,
    loginSequence: loginSequenceFromDraft(draft.loginSequence),
    passwordRef: draft.passwordRef ?? null,
    // ssh_config cannot hold fallback routes, so Muxus keeps them for the
    // alias; a Muxus host has them in its profile instead.
    ...(draft.storage === 'openssh' ? { proxyJumpFallbacks: draftJumpFallbacks(draft) ?? null } : {}),
  };
}

/**
 * What stops a range from being saved: the range itself, or any one of its
 * hosts (a later name can be longer than the first, say).
 */
function rangeProblem(range: DraftRange): string | null {
  if (range.problem) return range.problem;
  for (const draft of range.drafts) {
    const problem = draftProblem(draft);
    if (problem) return range.drafts.length > 1 ? `${draft.aliasText}: ${problem}` : problem;
  }
  return null;
}

/** A range save makes the same requests, in the same order, as a single save. */
const rangeSaveSteps: RangeSaveSteps = {
  createConfigHosts: (requests: HostUpsertRequest[]) => createHosts(requests),
  saveProfile: saveHostProfile,
  saveSettings: async (draft, profile) => {
    const alias = draft.aliasText;
    if (profile) await patchHostProfileMetadata(profile.id, metadataPatch(draft));
    else await patchSshMetadata(alias, metadataPatch(draft));
    await saveSessionLoggingPolicy({
      profileKey: profile ? `profile:${profile.id}` : `ssh:${alias}`,
      policy: draft.sessionLogging.inherit ? null : sessionLoggingPolicyInput(draft.sessionLogging),
    });
  },
};
