import { useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import HighlightOutlinedIcon from '@mui/icons-material/HighlightOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import LoginOutlinedIcon from '@mui/icons-material/LoginOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import { useApplyBulkHostEdit } from '../api/host-bulk-edit.js';
import { useSessionLoggingPolicies, useSessionLoggingPolicy } from '../api/queries.js';
import {
  bulkChangesProblem,
  bulkEditPlan,
  hostLoggingKey,
  isTerminalHost,
  sameBulkValue,
  summarizeBulkValues,
  type BulkFieldSummary,
  type BulkHostChanges,
  type BulkHostField,
  type BulkHostValues,
} from '../host-bulk-edit.js';
import { managedHostDisplayName, managedHostKey } from '../managed-hosts.js';
import { hostSessionLoggingDraft } from '../session-logging-policy.js';
import { confirmAction } from '../state/dialogs.js';
import { useUiStore } from '../state/ui.js';
import { FolderPathField } from './FolderPathField.js';
import { HostColorPicker } from './HostColorPicker.js';
import { HostIconPicker } from './HostIconPicker.js';
import { EditorShell, type EditorSectionDef } from './host-editor/EditorShell.js';
import { useAllManagedHosts } from './sidebar/useAllManagedHosts.js';
import {
  MULTIPLE_VALUES,
  SectionIntro,
  type BulkField,
  BulkSelect,
  FieldStatus,
  BulkCheckbox,
  applicableCount,
  describe,
} from './host-editor/BulkFields.js';
import {
  BulkAppearanceSection,
  BulkHighlightingSection,
  BulkLoggingSection,
  BulkLoginSequenceSection,
} from './host-editor/BulkTerminalSections.js';

type Section = 'organize' | 'connection' | 'appearance' | 'highlighting' | 'logging' | 'login';

const SECTIONS: ReadonlyArray<{
  value: Section;
  label: string;
  icon: ReactElement;
  fields: readonly BulkHostField[];
}> = [
  { value: 'organize', label: 'Folder, color & icon', icon: <FolderOutlinedIcon fontSize="small" />, fields: ['group', 'color', 'icon'] },
  {
    value: 'connection',
    label: 'SSH connection',
    icon: <DnsOutlinedIcon fontSize="small" />,
    fields: [
      'user',
      'port',
      'strictHostKeyChecking',
      'forwardAgent',
      'forwardX11',
      'consoleCompatibility',
      'systemOpenSsh',
      'disableSftp',
    ],
  },
  {
    value: 'appearance',
    label: 'Terminal appearance',
    icon: <PaletteOutlinedIcon fontSize="small" />,
    fields: [
      'terminalScheme',
      'terminalFontColor',
      'terminalBackgroundColor',
      'commandButtonGroup',
      'pasteLineDelayMs',
      'pasteCharDelayMs',
      'pastePromptWait',
      'antiIdle',
      'backspaceKey',
      'enterKey',
      'implicitCr',
      'localEcho',
    ],
  },
  {
    value: 'highlighting',
    label: 'Highlighting',
    icon: <HighlightOutlinedIcon fontSize="small" />,
    fields: ['highlightProfileId', 'highlightInheritGlobal'],
  },
  { value: 'logging', label: 'Session logging', icon: <HistoryOutlinedIcon fontSize="small" />, fields: ['sessionLogging'] },
  { value: 'login', label: 'Login sequence', icon: <LoginOutlinedIcon fontSize="small" />, fields: ['loginSequence'] },
];
/**
 * Change settings on many hosts at once. Each field starts from what the
 * hosts share, or reads "Multiple values" where they differ, and only the
 * fields the user touches are written — every other setting on every host
 * stays exactly as it was.
 */
export function HostBulkEditDialog() {
  const hostKeys = useUiStore((state) => state.hostBulkEditor);
  const setHostBulkEditor = useUiStore((state) => state.setHostBulkEditor);
  const unsaved = useRef(false);
  if (!hostKeys) return null;
  const close = () => setHostBulkEditor(false);
  const cancel = async () => {
    if (
      unsaved.current &&
      !(await confirmAction({
        title: 'Discard changes?',
        description: 'The changes are not applied to the hosts yet.',
        confirmLabel: 'Discard',
        destructive: true,
      }))
    ) {
      return;
    }
    // Applying may have closed this editor behind the question.
    if (useUiStore.getState().hostBulkEditor === hostKeys) close();
  };

  return (
    <Dialog
      open
      onClose={() => void cancel()}
      maxWidth="md"
      fullWidth
      slotProps={{ paper: { sx: { height: 650 } } }}
    >
      <BulkEditBody hostKeys={hostKeys} unsaved={unsaved} onClose={close} onCancel={() => void cancel()} />
    </Dialog>
  );
}

function BulkEditBody({
  hostKeys,
  unsaved,
  onClose,
  onCancel,
}: {
  hostKeys: readonly string[];
  /** Kept up to date with whether closing now would lose something. */
  unsaved: RefObject<boolean>;
  onClose: () => void;
  onCancel: () => void;
}) {
  const allHosts = useAllManagedHosts();
  // Resolved live, so a host deleted meanwhile simply drops out of the edit.
  const hosts = useMemo(() => {
    const byKey = new Map(allHosts.map((host) => [managedHostKey(host), host]));
    return hostKeys.flatMap((key) => {
      const host = byKey.get(key);
      return host ? [host] : [];
    });
  }, [allHosts, hostKeys]);
  const loggingKeys = useMemo(
    () => hosts.filter(isTerminalHost).map(hostLoggingKey),
    [hosts],
  );
  const policies = useSessionLoggingPolicies(loggingKeys);
  const { data: defaultPolicy } = useSessionLoggingPolicy('*', loggingKeys.length > 0);
  const summary = useMemo(() => summarizeBulkValues(hosts, policies), [hosts, policies]);

  const [changes, setChanges] = useState<BulkHostChanges>({});
  const [chosenSection, setSection] = useState<Section>('organize');
  const plan = useMemo(() => bulkEditPlan(hosts, changes, policies), [hosts, changes, policies]);
  unsaved.current = plan.hosts.length > 0;
  // A partial failure keeps the dialog open: once the hosts refetch, the plan
  // only holds what is still missing, and Apply retries exactly that.
  const apply = useApplyBulkHostEdit((result) => {
    if (result.failed === 0) onClose();
  });

  if (hosts.length === 0) {
    return (
      <>
        <DialogTitle>Edit hosts</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="textSecondary">
            The selected hosts no longer exist.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      </>
    );
  }

  const field: BulkField = <F extends BulkHostField>(name: F) => {
    const fieldSummary = summary[name] as BulkFieldSummary<BulkHostValues[F]>;
    const changed = name in changes;
    return {
      value: changed
        ? (changes[name] as BulkHostValues[F])
        : fieldSummary.state === 'same'
          ? fieldSummary.value
          : undefined,
      mixed: !changed && fieldSummary.state === 'mixed',
      changed,
      count: plan.fieldCounts[name] ?? 0,
      summary: fieldSummary,
      set: (value: BulkHostValues[F]) =>
        setChanges((current) => {
          // Choosing what every host already has is no change at all.
          if (fieldSummary.state === 'same' && sameBulkValue(name, fieldSummary.value, value)) {
            return withoutField(current, name);
          }
          return { ...current, [name]: value };
        }),
      reset: () => setChanges((current) => withoutField(current, name)),
    };
  };

  const visibleSections = SECTIONS.filter((def) =>
    def.fields.some((name) => summary[name].state !== 'none'),
  );
  const section = visibleSections.some((def) => def.value === chosenSection)
    ? chosenSection
    : 'organize';
  const sections: EditorSectionDef<Section>[] = visibleSections.map((def) => ({
    value: def.value,
    label: def.label,
    icon: def.icon,
    count: def.fields.filter((name) => name in changes).length || undefined,
  }));

  const changedFields = Object.keys(changes).length;
  const problem = bulkChangesProblem(changes);
  const idle =
    changedFields === 0
      ? 'Change a setting to apply it to every selected host.'
      : plan.hosts.length === 0
        ? 'The selected hosts already have these settings.'
        : null;
  const names = hosts.slice(0, 3).map(managedHostDisplayName).join(', ');

  return (
    <EditorShell
      title={`Edit ${hosts.length} host${hosts.length === 1 ? '' : 's'}`}
      storage={hosts.length > 3 ? `${names} and ${hosts.length - 3} more` : names}
      sections={sections}
      section={section}
      onSection={setSection}
      problem={problem}
      loading={idle}
      busy={apply.isPending}
      onClose={onCancel}
      onSave={() => apply.mutate(plan)}
      saveLabel={
        plan.hosts.length > 0
          ? `Apply to ${plan.hosts.length} host${plan.hosts.length === 1 ? '' : 's'}`
          : 'Apply'
      }
      connectAction={false}
    >
      {section === 'organize' && (
        <OrganizeSection field={field} />
      )}
      {section === 'connection' && (
        <ConnectionSection
          total={hosts.length}
          openSshCount={hosts.filter((host) => host.kind === 'ssh').length}
          field={field}
        />
      )}
      {section === 'appearance' && (
        <BulkAppearanceSection total={hosts.length} field={field} />
      )}
      {section === 'highlighting' && (
        <BulkHighlightingSection total={hosts.length} field={field} />
      )}
      {section === 'logging' && (
        <BulkLoggingSection
          total={hosts.length}
          logging={field('sessionLogging')}
          startingPoint={defaultPolicy ? hostSessionLoggingDraft(defaultPolicy, true) : undefined}
        />
      )}
      {section === 'login' && (
        <BulkLoginSequenceSection total={hosts.length} sequence={field('loginSequence')} />
      )}
    </EditorShell>
  );
}

function withoutField(changes: BulkHostChanges, name: BulkHostField): BulkHostChanges {
  const next = { ...changes };
  delete next[name];
  return next;
}
function OrganizeSection({ field }: { field: BulkField }) {
  const group = field('group');
  const color = field('color');
  const icon = field('icon');
  return (
    <Stack spacing={2.5}>
      <SectionIntro
        title="Folder, color & icon"
        description="Folder, color and icon are local to Muxus — they never touch your ssh config."
      />
      <Box>
        <FolderPathField
          value={group.value ?? ''}
          onChange={group.set}
          placeholder={group.mixed ? MULTIPLE_VALUES : undefined}
          helperText="Use / to nest; leave empty for no folder."
        />
        <FieldStatus state={group} inset />
      </Box>
      <Box>
        <HostColorPicker value={color.value} mixed={color.mixed} onChange={color.set} />
        <FieldStatus state={color} />
      </Box>
      <Box>
        <HostIconPicker
          value={icon.value}
          mixed={icon.mixed}
          onChange={icon.set}
          color={color.mixed ? undefined : color.value}
        />
        <FieldStatus state={icon} />
      </Box>
    </Stack>
  );
}

function ConnectionSection({
  total,
  openSshCount,
  field,
}: {
  total: number;
  openSshCount: number;
  field: BulkField;
}) {
  const user = field('user');
  const port = field('port');
  const strictHostKeyChecking = field('strictHostKeyChecking');
  const forwardAgent = field('forwardAgent');
  const forwardX11 = field('forwardX11');
  const consoleCompatibility = field('consoleCompatibility');
  const systemOpenSsh = field('systemOpenSsh');
  const disableSftp = field('disableSftp');
  const sshCount = applicableCount(user.summary);
  const muxusCount = sshCount - openSshCount;
  const storage = [
    openSshCount > 0 ? `${openSshCount} in ssh_config` : '',
    muxusCount > 0 ? `${muxusCount} in Muxus app data` : '',
  ]
    .filter(Boolean)
    .join(' and ');

  return (
    <Stack spacing={2.5}>
      <SectionIntro
        title="SSH connection"
        description={describe(
          sshCount,
          total,
          'SSH host',
          `Each host keeps its storage (${storage}), and only the changed options are rewritten.`,
        )}
      />
      <Stack direction="row" spacing={1.5}>
        <Box sx={{ flex: 1 }}>
          <TextField
            label="User"
            value={user.value ?? ''}
            onChange={(event) => user.set(event.target.value)}
            placeholder={user.mixed ? MULTIPLE_VALUES : 'Not set'}
            slotProps={{ inputLabel: { shrink: true } }}
            fullWidth
          />
          <FieldStatus state={user} inset empty="Removes the user, so each host falls back to its defaults." />
        </Box>
        <Box sx={{ width: 200 }}>
          <TextField
            label="Port"
            value={port.value ?? ''}
            onChange={(event) => port.set(event.target.value.replace(/[^\d]/g, ''))}
            placeholder={port.mixed ? MULTIPLE_VALUES : '22'}
            slotProps={{ inputLabel: { shrink: true } }}
            fullWidth
          />
          <FieldStatus state={port} inset empty="Removes the port." />
        </Box>
      </Stack>
      <Box>
        <BulkSelect
          label="Host verification"
          state={strictHostKeyChecking}
          options={[
            { value: 'inherit', label: 'Use the default' },
            { value: 'ask', label: 'Ask before trusting a new host' },
            { value: 'accept-new', label: 'Trust new hosts automatically' },
            { value: 'yes', label: 'Require a saved host key' },
            { value: 'no', label: 'Disable strict checking (no)' },
          ]}
        />
        <FieldStatus state={strictHostKeyChecking} />
      </Box>
      <Box>
        <BulkSelect
          label="Agent forwarding"
          state={forwardAgent}
          options={[
            { value: 'inherit', label: 'Use the default' },
            { value: 'yes', label: 'Forward agent' },
            { value: 'no', label: 'Do not forward agent' },
          ]}
        />
        <FieldStatus state={forwardAgent} />
      </Box>
      <Box>
        <BulkSelect
          label="X11 forwarding"
          state={forwardX11}
          options={[
            { value: 'inherit', label: 'Use the default' },
            { value: 'yes', label: 'Forward X11' },
            { value: 'no', label: 'Do not forward X11' },
          ]}
        />
        <FieldStatus state={forwardX11} />
      </Box>
      <Divider />
      <Box>
        <BulkCheckbox
          state={systemOpenSsh}
          label="Use system OpenSSH"
          description="Connects with this computer's ssh program, for authentication such as Kerberos (GSSAPI). Windows gets the terminal only; elsewhere the file browser, statistics and container listing work too."
        />
        <FieldStatus state={systemOpenSsh} />
      </Box>
      <Box>
        <BulkCheckbox
          state={consoleCompatibility}
          label="Enable console compatibility mode"
          description="Skips SFTP, shell integration, and SendEnv/SetEnv requests. TTY settings still apply."
        />
        <FieldStatus state={consoleCompatibility} />
      </Box>
      <Box>
        <BulkCheckbox
          state={disableSftp}
          label="Disable SFTP and shell integration only"
          description="Keeps SendEnv/SetEnv and normal TTY behavior."
        />
        <FieldStatus state={disableSftp} />
      </Box>
    </Stack>
  );
}
