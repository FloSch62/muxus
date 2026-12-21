import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { antiIdleDraft } from '../../anti-idle.js';
import type { BulkHostValues } from '../../host-bulk-edit.js';
import { newLoginStep } from '../../login-sequence.js';
import { useCustomTerminalSchemes, usePrefsStore } from '../../state/prefs.js';
import { BACKSPACE_KEY_OPTIONS, ENTER_KEY_OPTIONS } from '../../terminal/input-modes.js';
import { isTerminalSchemeId } from '../../terminal/palette.js';
import { pastePromptWaitDraft } from '../../terminal/paste-prompt.js';
import { AntiIdleFields, AntiIdleIntro } from './AntiIdleFields.js';
import { LoggingSection } from './LoggingSection.js';
import { PasteDelayField } from './PasteDelayField.js';
import { PastePromptFields } from './PastePromptFields.js';
import { LoginSequenceEditor } from '../LoginSequenceEditor.js';
import {
  ColorOverride,
  commandButtonGroupOptions,
  useTerminalColorDefaults,
} from './TerminalAppearanceSection.js';
import { TerminalSchemeSelect } from '../TerminalSchemeSelect.js';
import {
  SectionIntro,
  type BulkField,
  type BulkFieldState,
  BulkSelect,
  FieldStatus,
  BulkCheckbox,
  applicableCount,
  describe,
} from './BulkFields.js';

export function BulkAppearanceSection({ field, total }: { field: BulkField; total: number }) {
  const scheme = field('terminalScheme');
  const fontColor = field('terminalFontColor');
  const backgroundColor = field('terminalBackgroundColor');
  const commandButtonGroup = field('commandButtonGroup');
  const pasteLineDelayMs = field('pasteLineDelayMs');
  const pasteCharDelayMs = field('pasteCharDelayMs');
  const pastePromptWait = field('pastePromptWait');
  const antiIdle = field('antiIdle');
  const backspaceKey = field('backspaceKey');
  const enterKey = field('enterKey');
  const implicitCr = field('implicitCr');
  const localEcho = field('localEcho');
  const customSchemes = useCustomTerminalSchemes();
  const commandGroups = usePrefsStore((state) => state.commandButtonGroups);
  const defaultLineDelay = usePrefsStore((state) => state.pasteLineDelayMs);
  const defaultCharDelay = usePrefsStore((state) => state.pasteCharDelayMs);
  // With mixed schemes the color pickers start from the application's own.
  const defaults = useTerminalColorDefaults(scheme.mixed ? undefined : scheme.value);

  return (
    <Stack spacing={2.5}>
      <SectionIntro
        title="Terminal appearance"
        description={describe(
          applicableCount(scheme.summary),
          total,
          'terminal host',
          'Unset values follow the application settings.',
        )}
      />
      <Box>
        <TerminalSchemeSelect
          id="bulk-terminal-scheme"
          label="Color scheme"
          value={isTerminalSchemeId(scheme.value, customSchemes) ? (scheme.value ?? '') : ''}
          mixed={scheme.mixed}
          inheritLabel="Use application default"
          onChange={(value) => scheme.set(value || undefined)}
        />
        <FieldStatus state={scheme} />
      </Box>
      <Box>
        <ColorOverride
          label="Text color"
          value={fontColor.value}
          mixed={fontColor.mixed}
          defaultValue={defaults.fontColor}
          onChange={fontColor.set}
        />
        <FieldStatus state={fontColor} />
      </Box>
      <Box>
        <ColorOverride
          label="Background color"
          value={backgroundColor.value}
          mixed={backgroundColor.mixed}
          defaultValue={defaults.backgroundColor}
          onChange={backgroundColor.set}
        />
        <FieldStatus state={backgroundColor} />
      </Box>
      <Box>
        <BulkSelect
          label="Command button group"
          state={{
            mixed: commandButtonGroup.mixed,
            value: commandButtonGroup.value ?? '',
            set: (value: string) => commandButtonGroup.set(value || undefined),
          }}
          options={commandButtonGroupOptions(commandGroups, commandButtonGroup.value)}
        />
        <FieldStatus state={commandButtonGroup} inset />
      </Box>
      <Stack direction="row" spacing={1.5}>
        <Box sx={{ flex: 1 }}>
          <PasteDelayField
            kind="line"
            value={pasteLineDelayMs.value}
            mixed={pasteLineDelayMs.mixed}
            defaultValue={defaultLineDelay}
            onChange={pasteLineDelayMs.set}
          />
          <FieldStatus state={pasteLineDelayMs} inset />
        </Box>
        <Box sx={{ flex: 1 }}>
          <PasteDelayField
            kind="char"
            value={pasteCharDelayMs.value}
            mixed={pasteCharDelayMs.mixed}
            defaultValue={defaultCharDelay}
            onChange={pasteCharDelayMs.set}
          />
          <FieldStatus state={pasteCharDelayMs} inset />
        </Box>
      </Stack>
      <Box>
        {pastePromptWait.value ? (
          <PastePromptFields value={pastePromptWait.value} onChange={pastePromptWait.set} />
        ) : (
          <Alert
            severity="info"
            variant="outlined"
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => pastePromptWait.set(pastePromptWaitDraft(undefined))}
                sx={{ whiteSpace: 'nowrap' }}
              >
                Set one for all
              </Button>
            }
          >
            These hosts wait for the prompt differently when pasting. Each keeps its own setting
            until you set one for all of them.
          </Alert>
        )}
        <FieldStatus state={pastePromptWait} />
      </Box>

      <Box>
        <AntiIdleIntro sx={{ mb: 1 }} />
        {antiIdle.value ? (
          <AntiIdleFields value={antiIdle.value} onChange={antiIdle.set} />
        ) : (
          <Alert
            severity="info"
            variant="outlined"
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => antiIdle.set(antiIdleDraft(undefined))}
                sx={{ whiteSpace: 'nowrap' }}
              >
                Set one for all
              </Button>
            }
          >
            These hosts handle idle sessions differently. Each keeps its own setting until you set
            one for all of them.
          </Alert>
        )}
        <FieldStatus state={antiIdle} />
      </Box>
      <Stack direction="row" spacing={1.5}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <BulkSelect label="Backspace sends" state={backspaceKey} options={BACKSPACE_KEY_OPTIONS} />
          <FieldStatus state={backspaceKey} inset />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <BulkSelect label="Enter sends" state={enterKey} options={ENTER_KEY_OPTIONS} />
          <FieldStatus state={enterKey} inset />
        </Box>
      </Stack>
      <Box>
        <BulkCheckbox
          state={implicitCr}
          label="Implicit CR in every received LF"
          description="For devices that end output lines with LF alone."
        />
        <FieldStatus state={implicitCr} />
      </Box>
      <Box>
        <BulkCheckbox
          state={localEcho}
          label="Local echo"
          description="Shows what is typed, pasted or sent with a button, for devices that do not echo it."
        />
        <FieldStatus state={localEcho} />
      </Box>
    </Stack>
  );
}

export function BulkHighlightingSection({ field, total }: { field: BulkField; total: number }) {
  const profile = field('highlightProfileId');
  const inheritGlobal = field('highlightInheritGlobal');
  const profiles = usePrefsStore((state) => state.keywordHighlightProfiles);
  const missing =
    profile.value && !profiles.some((candidate) => candidate.id === profile.value)
      ? profile.value
      : undefined;
  return (
    <Stack spacing={2.5}>
      <SectionIntro
        title="Keyword highlighting"
        description={describe(
          applicableCount(profile.summary),
          total,
          'terminal host',
          'Each host keeps its own keyword rules; only the profile and the global rules switch change.',
        )}
      />
      <Box>
        <BulkSelect
          label="Highlighting profile"
          state={{
            mixed: profile.mixed,
            value: profile.value ?? '',
            set: (value: string) => profile.set(value || undefined),
          }}
          options={[
            { value: '', label: 'No reusable profile' },
            ...(missing ? [{ value: missing, label: `Missing profile (${missing})` }] : []),
            ...profiles.map((candidate) => ({ value: candidate.id, label: candidate.name })),
          ]}
        />
        <FieldStatus state={profile} />
      </Box>
      <Box>
        <BulkCheckbox
          state={inheritGlobal}
          label="Include global highlighting rules"
          description="Turn this off when these hosts should use only their profile and host rules."
        />
        <FieldStatus state={inheritGlobal} />
      </Box>
    </Stack>
  );
}

export function BulkLoggingSection({
  total,
  logging,
  startingPoint,
}: {
  total: number;
  logging: BulkFieldState<BulkHostValues['sessionLogging']>;
  /** Where "one policy for all" starts: the application default, inherited. */
  startingPoint: BulkHostValues['sessionLogging'] | undefined;
}) {
  const description = describe(
    applicableCount(logging.summary),
    total,
    'terminal host',
    'New sessions use the chosen policy; existing logs are kept.',
  );
  const intro = <SectionIntro title="Session logging" description={description} />;

  if (logging.summary.state === 'loading' && !logging.changed) {
    return (
      <Stack spacing={2}>
        {intro}
        <Typography variant="body2" color="textSecondary">
          Loading session logging settings…
        </Typography>
      </Stack>
    );
  }
  if (!logging.value) {
    return (
      <Stack spacing={2}>
        {intro}
        <Alert
          severity="info"
          variant="outlined"
          action={
            <Button
              color="inherit"
              size="small"
              disabled={!startingPoint}
              onClick={() => startingPoint && logging.set(startingPoint)}
            >
              Set one policy
            </Button>
          }
        >
          These hosts log sessions differently. Each keeps its own policy until you set one
          for all of them.
        </Alert>
      </Stack>
    );
  }

  const value = logging.value;
  return (
    <Stack spacing={2}>
      <LoggingSection
        value={value}
        onChange={(patch) => logging.set({ ...value, ...patch })}
        description={description}
      />
      <FieldStatus state={logging} />
    </Stack>
  );
}

export function BulkLoginSequenceSection({
  total,
  sequence,
}: {
  total: number;
  sequence: BulkFieldState<BulkHostValues['loginSequence']>;
}) {
  const intro = (
    <SectionIntro
      title="Login sequence"
      description={describe(
        applicableCount(sequence.summary),
        total,
        'terminal host',
        'Steps each session runs after it connects. Hosts that use their folder’s sequence follow the folder they are in.',
      )}
    />
  );

  if (!sequence.value) {
    return (
      <Stack spacing={2}>
        {intro}
        <Alert
          severity="info"
          variant="outlined"
          action={
            <Stack direction="row" spacing={0.5} sx={{ whiteSpace: 'nowrap' }}>
              <Button color="inherit" size="small" onClick={() => sequence.set({ mode: 'inherit', steps: [] })}>
                Use folders
              </Button>
              <Button
                color="inherit"
                size="small"
                onClick={() => sequence.set({ mode: 'custom', steps: [newLoginStep('wait')] })}
              >
                Set one sequence
              </Button>
            </Stack>
          }
        >
          These hosts log in differently. Each keeps its own login sequence until you set one for
          all of them.
        </Alert>
      </Stack>
    );
  }

  return (
    <Stack spacing={2}>
      {intro}
      <LoginSequenceEditor
        value={sequence.value}
        onChange={sequence.set}
        inheritLabel="Use the folder's login sequence"
        inheritEmptyText="Each host runs the sequence of the folder it is in, if that folder sets one."
      />
      <FieldStatus state={sequence} />
    </Stack>
  );
}
