import { useState } from 'react';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import type { SshKeysResponse } from '@muxus/shared';
import { HostPasswordEntry, KeyFilesField } from './AuthSection.js';
import {
  severalKeyFiles,
  signInChoice,
  signInHelp,
  signInWay,
  type HostDraft,
  type SignInWay,
} from './draft.js';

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
  // Until an entry is chosen, the draft cannot tell this way from a plain password.
  const [entryWanted, setEntryWanted] = useState(() => signInWay(draft) === 'entry');
  const way = entryWanted && draft.authMode === 'password' ? 'entry' : signInWay(draft);

  return (
    <Stack spacing={1.5}>
      <TextField
        select
        label="Sign in with"
        value={way}
        onChange={(event) => {
          const next = event.target.value as SignInWay;
          setEntryWanted(next === 'entry');
          set(signInChoice(next));
        }}
        helperText={signInHelp(way, draft)}
        fullWidth
      >
        <MenuItem value="default">Agent and default keys</MenuItem>
        <MenuItem value="key">A key file…</MenuItem>
        <MenuItem value="password">Password</MenuItem>
        <MenuItem value="entry">An entry of a password manager…</MenuItem>
      </TextField>
      {way === 'key' && (draft.identityFiles.length === 0 || !severalKeyFiles(draft)) ? (
        <KeyFilesField draft={draft} set={set} keys={keys} />
      ) : null}
      {way === 'entry' ? <HostPasswordEntry draft={draft} set={set} /> : null}
    </Stack>
  );
}
