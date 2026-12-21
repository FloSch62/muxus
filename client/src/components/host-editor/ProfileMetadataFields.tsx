import type { SavedHostProfile } from '@muxus/shared';
import { FolderPathField } from '../FolderPathField.js';
import { HostColorPicker } from '../HostColorPicker.js';
import { HostIconPicker } from '../HostIconPicker.js';

interface Metadata {
  group: string;
  color?: string;
  icon?: string;
}

export function ProfileMetadataFields({
  draft,
  set,
  kind,
  example,
}: {
  draft: Metadata;
  set: (patch: Partial<Metadata>) => void;
  kind: SavedHostProfile['kind'];
  example: string;
}) {
  return (
    <>
      <FolderPathField
        value={draft.group}
        onChange={(group) => set({ group })}
        helperText={`Optional — use / to nest, e.g. ${example}.`}
      />
      <HostColorPicker value={draft.color} onChange={(color) => set({ color })} />
      <HostIconPicker value={draft.icon} onChange={(icon) => set({ icon })} kind={kind} color={draft.color} />
    </>
  );
}
