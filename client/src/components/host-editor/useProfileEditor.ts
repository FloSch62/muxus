import type { Dispatch, SetStateAction } from 'react';
import type { OpenSshMetadataPatch, SavedHostProfile, SavedHostProfileInput } from '@muxus/shared';
import { useDeleteHostProfile, useSaveHostProfile, useUpdateHostProfileMetadata } from '../../api/profiles.js';
import { useSharedHostCaption } from '../../api/shared-sessions.js';
import { confirmDeleteHost } from '../../host-actions.js';
import { connectSavedHost } from '../../session-actions.js';
import { useUiStore, type HostEditorState } from '../../state/ui.js';
import type { ConnectionKind } from './EditorShell.js';

export interface ProfileEditorProps<Draft> {
  state: Exclude<HostEditorState, false>;
  draft: Draft;
  setDraft: Dispatch<SetStateAction<Draft>>;
  /** Close without saving, asking first when something was changed. */
  onCancel: () => void;
}

interface ProfileEditorOptions<Draft> extends ProfileEditorProps<Draft> {
  kind: SavedHostProfile['kind'];
  problem: string | null | undefined;
  toInput: (id?: string) => SavedHostProfileInput;
  metadata: (draft: Draft) => OpenSshMetadataPatch;
  savePolicy?: (id: string) => Promise<unknown>;
  savingPolicy?: boolean;
}

/** Keep profile, metadata and optional logging writes in order before connecting. */
export function useProfileEditor<Draft>({
  state, kind, draft, setDraft, onCancel, problem, toInput, metadata, savePolicy, savingPolicy,
}: ProfileEditorOptions<Draft>) {
  const setState = useUiStore((s) => s.setHostEditor);
  const close = () => setState(false);
  const editing = state.mode === 'edit-profile' ? state.entry : undefined;
  const existing = state.mode === 'duplicate-profile' ? state.entry : editing;
  const sharedCaption = useSharedHostCaption(editing);
  const saveProfile = useSaveHostProfile();
  const updateMetadata = useUpdateHostProfileMetadata();
  const deleteProfile = useDeleteHostProfile(close);

  const save = async (connect: boolean) => {
    if (problem) return;
    const input = toInput(editing?.id);
    const patch = metadata(draft);
    let profile: SavedHostProfile;
    try {
      const { id } = await saveProfile.mutateAsync(input);
      profile = await updateMetadata.mutateAsync({ id, patch });
      if (savePolicy) await savePolicy(id);
    } catch {
      // The mutation hooks report the error. Leave the editor open for correction.
      return;
    }
    close();
    if (connect) connectSavedHost(profile);
  };

  const remove = async () => {
    if (editing && await confirmDeleteHost({ name: editing.name })) deleteProfile.mutate(editing.id);
  };

  return {
    existing,
    set: (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch })),
    shell: {
      title: existing ? `${editing ? 'Edit' : 'Duplicate'} ${existing.name ?? (kind === 'web' ? 'page' : 'host')}` : 'Add host',
      storage: sharedCaption ?? 'Saved in Muxus app data',
      typeKind: state.mode === 'new' ? kind : undefined,
      onTypeChange: state.mode === 'new' ? (next: ConnectionKind) => setState({ ...state, kind: next }) : undefined,
      problem,
      busy: saveProfile.isPending || updateMetadata.isPending || !!savingPolicy,
      onDelete: editing ? () => void remove() : undefined,
      deletePending: deleteProfile.isPending,
      onClose: onCancel,
      onSave: (connect: boolean) => void save(connect),
    },
  };
}
