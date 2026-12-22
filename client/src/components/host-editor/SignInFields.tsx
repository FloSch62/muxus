import { useEffect, useRef } from 'react';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import type { SshKeysResponse } from '@muxus/shared';
import { HostPasswordEntry, KeyFilesField } from './AuthSection.js';
import { signInChoice, signInHelp, signInWay, type HostDraft, type SignInWay } from './draft.js';

/** How to sign in, as one choice. The Authentication page holds the same fields in detail. */
export function SignInFields({
  draft,
  set,
  keys,
}: {
  draft: HostDraft;
  set: (patch: Partial<HostDraft>) => void;
  keys: SshKeysResponse | undefined;
}) {
  const way = signInWay(draft);
  // What the choice asks for next appears below it, which in a small window
  // is below what can be seen.
  const next = useRef<HTMLDivElement>(null);
  const chosen = useRef(false);
  useEffect(() => {
    if (chosen.current) next.current?.scrollIntoView({ block: 'nearest' });
    chosen.current = false;
  }, [way]);

  return (
    <Stack spacing={1.5}>
      <TextField
        select
        label="Sign in with"
        value={way}
        onChange={(event) => {
          chosen.current = true;
          set(signInChoice(event.target.value as SignInWay));
        }}
        helperText={signInHelp(way, draft)}
        fullWidth
      >
        <MenuItem value="default">Agent and default keys</MenuItem>
        <MenuItem value="key">A key file…</MenuItem>
        <MenuItem value="password">Password</MenuItem>
        <MenuItem value="entry">An entry of a password manager…</MenuItem>
      </TextField>
      {/* Certificates belong to the keys, and only Authentication shows both. */}
      {way === 'key' && (draft.identityFiles.length === 0 || draft.certificateFiles.length === 0) ? (
        <Stack ref={next} spacing={1}>
          <KeyFilesField draft={draft} set={set} keys={keys} />
        </Stack>
      ) : null}
      {way === 'entry' ? (
        <div ref={next}>
          <HostPasswordEntry draft={draft} set={set} />
        </div>
      ) : null}
    </Stack>
  );
}
