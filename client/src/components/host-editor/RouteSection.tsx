import { useState } from 'react';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ComputerOutlinedIcon from '@mui/icons-material/ComputerOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import {
  savedHostHop,
  savedHostHopId,
  type SavedHostProfile,
  type SshConfigResponse,
} from '@muxus/shared';
import { jumpHopLabel, savedHostDisplayName } from '../../saved-hosts.js';
import type { HostDraft } from './draft.js';
import { MAX_JUMP_FALLBACKS } from '@muxus/shared';
import { draftAliases, typedHops } from './draft.js';

/**
 * Select direct, ProxyJump, or ProxyCommand routing. The jump route includes a
 * visual path and ordered editable hop list. A host stored in Muxus may also
 * jump through other saved Muxus SSH hosts; ssh_config has no way to name one.
 */
export function RouteSection({
  draft,
  set,
  config,
  savedHosts,
  selfProfileId,
  tunnel = false,
}: {
  draft: HostDraft;
  set: (patch: Partial<HostDraft>) => void;
  config: SshConfigResponse | undefined;
  savedHosts?: readonly SavedHostProfile[];
  /** The saved host being edited, which cannot be its own jump host. */
  selfProfileId?: string;
  /** For a persistent tunnel, which stores jump hosts only: no proxy command and no fallback routes. */
  tunnel?: boolean;
}) {
  const pending = draft.pendingJump;
  const self = new Set(draftAliases(draft));
  const aliasOptions = (config?.hosts ?? []).map((h) => h.alias).filter((a) => !self.has(a) && !draft.proxyJump.includes(a));
  const savedOptions =
    draft.storage === 'muxus'
      ? (savedHosts ?? [])
          .filter((host) => host.profile.kind === 'ssh' && host.id !== selfProfileId)
          .sort((a, b) => savedHostDisplayName(a).localeCompare(savedHostDisplayName(b)))
          .map((host) => savedHostHop(host.id))
          .filter((hop) => !draft.proxyJump.includes(hop))
      : [];
  const hopName = (hop: string) => jumpHopLabel(hop, savedHosts);
  const isSavedHop = (hop: string) => savedHostHopId(hop) !== undefined;
  // The ssh program only knows its own config; the built-in client cannot log in
  // to a hop that was set up for the ssh program.
  const hopUnavailable = (hop: string) => {
    const savedId = savedHostHopId(hop);
    if (draft.systemOpenSsh) return savedId !== undefined;
    if (savedId !== undefined) {
      return savedHosts?.find((host) => host.id === savedId)?.metadata.systemOpenSsh === true;
    }
    return (config?.hosts ?? []).some(
      (host) => host.aliases.includes(hop) && host.metadata?.systemOpenSsh === true,
    );
  };
  const target = draftAliases(draft)[0] || draft.hostname || 'target';

  const move = (i: number, dir: -1 | 1) => {
    const hops = [...draft.proxyJump];
    const j = i + dir;
    if (j < 0 || j >= hops.length) return;
    [hops[i], hops[j]] = [hops[j]!, hops[i]!];
    set({ proxyJump: hops });
  };

  // Why the text in the field was not added, until it changes.
  const [refused, setRefused] = useState<{ text: string; reason: string }>();
  const add = (value: string) => {
    const hops = typedHops(value);
    if (hops.length === 0) return;
    const reason = hops.some((hop) => /\s/.test(hop))
      ? 'A jump host has no spaces in it.'
      : new Set([...draft.proxyJump, ...hops]).size < draft.proxyJump.length + hops.length
        ? 'Already one of the jump hosts.'
        : undefined;
    if (reason) setRefused({ text: value, reason });
    else set({ proxyJump: [...draft.proxyJump, ...hops], pendingJump: '' });
  };
  const refusal = refused?.text === pending ? refused.reason : undefined;

  const knownAlias = (hop: string) => (config?.hosts ?? []).some((h) => h.aliases.includes(hop));

  return (
    <Stack spacing={2.5}>
      <RadioGroup
        value={draft.routeMode}
        onChange={(e) => set({ routeMode: e.target.value as HostDraft['routeMode'] })}
      >
        <FormControlLabel
          value="direct"
          control={<Radio size="small" />}
          label={<Labeled title="Direct connection" sub="Connect to the target without a proxy" />}
        />
        <FormControlLabel
          value="jump"
          control={<Radio size="small" />}
          label={
            <Labeled
              title="Jump hosts"
              sub={
                draft.storage === 'openssh' && !tunnel
                  ? 'Writes ProxyJump — connect through one or more SSH bastions'
                  : 'Connect through one or more SSH bastions'
              }
            />
          }
        />
        {tunnel ? null : (
          <FormControlLabel
            value="command"
            control={<Radio size="small" />}
            label={
              <Labeled
                title="Proxy command"
                sub={
                  draft.storage === 'openssh'
                    ? "Writes ProxyCommand — use a command's stdin/stdout as the transport"
                    : "Use a command's stdin/stdout as the transport"
                }
              />
            }
          />
        )}
      </RadioGroup>

      {/* Visual path */}
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
        <Chip size="small" icon={<ComputerOutlinedIcon />} label="This computer" variant="outlined" />
        <ArrowForwardIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
        {draft.routeMode === 'jump'
          ? draft.proxyJump.map((hop) => (
              <Stack key={hop} direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <Tooltip
                  title={
                    isSavedHop(hop)
                      ? 'Jump host saved in Muxus'
                      : knownAlias(hop)
                        ? 'Jump host from your config'
                        : 'Ad-hoc jump host'
                  }
                >
                  <Chip size="small" icon={<DnsOutlinedIcon />} label={hopName(hop)} color="primary" variant="outlined" />
                </Tooltip>
                <ArrowForwardIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
              </Stack>
            ))
          : null}
        {draft.routeMode === 'command' ? (
          <>
            <Chip size="small" icon={<TerminalOutlinedIcon />} label="ProxyCommand" color="primary" variant="outlined" />
            <ArrowForwardIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
          </>
        ) : null}
        <Chip size="small" icon={<DnsOutlinedIcon />} label={target} />
      </Stack>

      {draft.routeMode === 'direct' ? (
        <Typography variant="body2" color="textSecondary">
          Muxus opens the TCP connection to {target} itself.
        </Typography>
      ) : null}

      {/* Editable hop list */}
      {draft.routeMode === 'jump' ? (
        <Stack spacing={0.5}>
          {draft.proxyJump.map((hop, i) => (
            <Stack key={`${hop}-${i}`} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Typography sx={{ width: 20, textAlign: 'right', fontSize: 12, color: 'text.disabled' }}>{i + 1}.</Typography>
              <Typography
                sx={{
                  flex: 1,
                  fontSize: 13,
                  ...(isSavedHop(hop) ? {} : { fontFamily: '"JetBrains Mono", monospace' }),
                }}
              >
                {hopName(hop)}
              </Typography>
              <IconButton size="small" aria-label={`Move ${hopName(hop)} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUpwardIcon sx={{ fontSize: 16 }} />
              </IconButton>
              <IconButton size="small" aria-label={`Move ${hopName(hop)} later`} disabled={i === draft.proxyJump.length - 1} onClick={() => move(i, 1)}>
                <ArrowDownwardIcon sx={{ fontSize: 16 }} />
              </IconButton>
              <IconButton size="small" aria-label={`Remove ${hopName(hop)}`} onClick={() => set({ proxyJump: draft.proxyJump.filter((_, j) => j !== i) })}>
                <DeleteOutlineIcon fontSize="small" />
              </IconButton>
            </Stack>
          ))}
          <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', pt: 1 }}>
            <Autocomplete
              freeSolo
              fullWidth
              // Stays empty after a pick, so the input never refills with the
              // picked host's name and a second Enter can't add it as ad-hoc.
              value={null}
              options={[...aliasOptions, ...savedOptions]}
              getOptionLabel={hopName}
              getOptionDisabled={hopUnavailable}
              groupBy={
                savedOptions.length
                  ? (hop) => (isSavedHop(hop) ? 'Saved in Muxus' : 'From your SSH config')
                  : undefined
              }
              inputValue={pending}
              onInputChange={(_e, pendingJump) => set({ pendingJump })}
              onChange={(_e, v) => {
                if (typeof v === 'string') add(v);
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Add jump host"
                  error={!!refusal}
                  helperText={refusal}
                  placeholder={
                    draft.storage === 'muxus'
                      ? 'Muxus host, alias from config, or user@host:port'
                      : 'alias from config, or user@host:port'
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && pending.trim()) {
                      e.preventDefault();
                      add(pending);
                    }
                  }}
                />
              )}
            />
            <Box sx={{ pt: 0.5 }}>
              <IconButton aria-label="Add jump host" onClick={() => add(pending)} disabled={!pending.trim()}>
                <AddIcon />
              </IconButton>
            </Box>
          </Stack>
          <Typography variant="caption" color="textSecondary">
            {draft.storage === 'muxus'
              ? 'Each hop is authenticated and host-key verified with its own settings: a Muxus host with what it saved, any other hop through your SSH config.'
              : 'Each hop is authenticated and host-key verified using its own SSH config.'}
          </Typography>
        </Stack>
      ) : null}

      {!tunnel && draft.routeMode === 'jump' && (draft.proxyJump.length > 0 || draft.proxyJumpFallbacks.length > 0) ? (
        <FallbackRoutes
          draft={draft}
          set={set}
          options={[
            ...(config?.hosts ?? []).map((h) => h.alias).filter((a) => !self.has(a)),
            ...(draft.storage === 'muxus'
              ? (savedHosts ?? [])
                  .filter((host) => host.profile.kind === 'ssh' && host.id !== selfProfileId)
                  .map((host) => savedHostHop(host.id))
              : []),
          ]}
          hopName={hopName}
        />
      ) : null}

      {draft.routeMode === 'command' ? (
        <TextField
          label="ProxyCommand"
          value={draft.proxyCommand}
          onChange={(e) => set({ proxyCommand: e.target.value })}
          placeholder="cloudflared access ssh --hostname %h"
          helperText="Supports OpenSSH tokens %% (percent), %h (host), %n (alias), %p (port), and %r (user)."
          fullWidth
        />
      ) : null}
    </Stack>
  );
}

/**
 * Other jump routes to try, in order, when the one above fails before the
 * target answers. Each is a whole chain: one host, or several joined by
 * commas. ssh_config cannot say this, so Muxus keeps them either way. Most
 * hosts have none, so this stays one quiet button until it is asked for.
 */
function FallbackRoutes({
  draft,
  set,
  options,
  hopName,
}: {
  draft: HostDraft;
  set: (patch: Partial<HostDraft>) => void;
  options: readonly string[];
  hopName: (hop: string) => string;
}) {
  const pending = draft.pendingFallback;
  const [adding, setAdding] = useState(!!pending);
  const routes = draft.proxyJumpFallbacks;
  const key = (route: readonly string[]) => route.join(',');
  const taken = new Set([key(draft.proxyJump), ...routes.map(key)]);

  const add = (value: string): boolean => {
    const route = typedHops(value);
    if (route.length === 0 || route.some((hop) => /\s/.test(hop)) || taken.has(key(route))) return false;
    if (routes.length >= MAX_JUMP_FALLBACKS) return false;
    set({ proxyJumpFallbacks: [...routes, route], pendingFallback: '' });
    return true;
  };
  const stopAdding = () => {
    setAdding(false);
    set({ pendingFallback: '' });
  };
  const move = (i: number, dir: -1 | 1) => {
    const next = [...routes];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    set({ proxyJumpFallbacks: next });
  };
  const label = (route: readonly string[]) => route.map(hopName).join(' → ');

  return (
    <Stack spacing={0.5}>
      {routes.map((route, i) => (
        <Stack key={`${key(route)}-${i}`} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography sx={{ width: 20, textAlign: 'right', fontSize: 12, color: 'text.disabled' }}>or</Typography>
          <Typography
            sx={{
              flex: 1,
              fontSize: 13,
              ...(draft.systemOpenSsh ? { color: 'text.disabled' } : {}),
              ...(route.some((hop) => savedHostHopId(hop) !== undefined)
                ? {}
                : { fontFamily: '"JetBrains Mono", monospace' }),
            }}
          >
            {label(route)}
          </Typography>
          <IconButton size="small" aria-label={`Try ${label(route)} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>
            <ArrowUpwardIcon sx={{ fontSize: 16 }} />
          </IconButton>
          <IconButton size="small" aria-label={`Try ${label(route)} later`} disabled={i === routes.length - 1} onClick={() => move(i, 1)}>
            <ArrowDownwardIcon sx={{ fontSize: 16 }} />
          </IconButton>
          <IconButton
            size="small"
            aria-label={`Remove ${label(route)}`}
            onClick={() => set({ proxyJumpFallbacks: routes.filter((_, j) => j !== i) })}
          >
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>
        </Stack>
      ))}
      {draft.systemOpenSsh ? (
        // The ssh program dials only the route above; keep any saved
        // fallbacks for when the option is turned off.
        <Typography variant="caption" color="textSecondary">
          Fallback routes are not available with system OpenSSH.
          {routes.length > 0 ? ' They are kept for when the option is turned off.' : ''}
        </Typography>
      ) : routes.length > 0 ? (
        <Typography variant="caption" color="textSecondary">
          Tried in order if the route above fails.
          {draft.storage === 'openssh' ? ' Saved in Muxus, not ssh_config.' : ''}
        </Typography>
      ) : null}
      {routes.length >= MAX_JUMP_FALLBACKS || draft.systemOpenSsh ? null : !adding ? (
        <Stack direction="row">
          <Button size="small" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
            Add fallback route
          </Button>
        </Stack>
      ) : (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', pt: 1 }}>
          <Autocomplete
            freeSolo
            fullWidth
            value={null}
            options={options.filter((hop) => !taken.has(hop))}
            getOptionLabel={hopName}
            inputValue={pending}
            onInputChange={(_e, pendingFallback) => set({ pendingFallback })}
            onChange={(_e, v) => {
              if (typeof v === 'string') add(v);
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                // oxlint-disable-next-line jsx-a11y/no-autofocus -- Appears empty only because Add fallback route was just clicked.
                autoFocus={!pending}
                label="Fallback route"
                placeholder="Host, or several separated by commas"
                onBlur={() => {
                  if (!pending.trim()) stopAdding();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && pending.trim()) {
                    e.preventDefault();
                    add(pending);
                  } else if (e.key === 'Escape') {
                    // Leaves this field, not the whole editor.
                    e.stopPropagation();
                    stopAdding();
                  }
                }}
              />
            )}
          />
          <Box sx={{ pt: 0.5 }}>
            <IconButton
              aria-label="Add fallback route"
              disabled={!pending.trim()}
              onClick={() => {
                if (add(pending)) setAdding(false);
              }}
            >
              <AddIcon />
            </IconButton>
          </Box>
        </Stack>
      )}
    </Stack>
  );
}

function Labeled({ title, sub }: { title: string; sub: string }) {
  return (
    <Box sx={{ py: 0.25 }}>
      <Typography variant="body2">{title}</Typography>
      <Typography variant="caption" color="textSecondary">
        {sub}
      </Typography>
    </Box>
  );
}
