import { useEffect, useRef, useState } from 'react';
import { type PaneTool, type SessionProfile, type SessionServer, sessionServer } from '@muxus/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import TerminalIcon from '@mui/icons-material/Terminal';
import CloseIcon from '@mui/icons-material/Close';
import { useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { environmentHostForManaged } from '../environments.js';
import { HOST_KIND_LABELS, managedHostKind } from '../hosts-table.js';
import {
  groupManagedHosts,
  managedHostAddress,
  managedHostDisplayName,
  managedHostKey,
  type ManagedHost,
} from '../managed-hosts.js';
import { connectManagedHost, connectTarget, isQuickConnectTarget, openLocalTerminal } from '../session-actions.js';
import { usePrefsStore } from '../state/prefs.js';
import { newKeptSession, openRexSession, serverName, sessionServersOf } from '../rex-sessions.js';
import { rexRecordHost, useRexHostsStore } from '../state/rex-hosts.js';
import { useTabsStore, type PaneDirection, type TerminalTab } from '../state/tabs.js';
import { useUiStore } from '../state/ui.js';
import {
  canReopen,
  connectionProtocol,
  groupName,
  hostProfile,
  memberName,
  choosePane,
  openTool,
  splitSession,
  targetName,
  toolName,
  usePaneRequest,
} from '../pane-actions.js';
import { composeGroups, groupOf, keptSession, previewSplit, targetKey } from '../state/tab-groups.js';
import { hostKindIcon, sessionPaneIcon } from './host-kind-icon.js';
import { managedHostIcon } from './host-icon.js';
import { managedHostSupportsSftp } from './sidebar/host-sftp-action.js';
import { EnvironmentLogo } from './environments/environment-icons.js';
import { LayoutDiagram, toolIcons } from './GroupControls.js';

type Choice = PaneTool | 'session';
type SessionKind = SessionProfile['kind'] | 'web';

const sessionActions: Record<SessionKind, string> = {
  local: 'Terminal',
  ssh: 'Terminal',
  rdp: 'Open RDP desktop',
  vnc: 'Open VNC desktop',
  gnmi: 'Open gNMI workbench',
  netconf: 'Open NETCONF workbench',
  telnet: 'Open Telnet console',
  serial: 'Open serial console',
  web: 'Open web page',
};

const details: Record<Choice, string> = {
  session: 'Start a shell',
  files: 'Browse and transfer files',
  ports: 'Manage forwards on this connection',
  git: 'Review changes and commits',
  workloads: 'Inspect containers and services',
  stats: 'View host statistics',
};

function choices(profile: SessionProfile, noFiles = false): Choice[] {
  if (profile.kind !== 'ssh' && profile.kind !== 'local') return ['session'];
  const list: Choice[] = ['session'];
  if (!noFiles) list.push('files');
  if (profile.kind === 'ssh') list.push('ports');
  if (!noFiles) list.push('git', 'workloads', 'stats');
  return list;
}

function ActionList({
  options,
  kind,
  run,
  primary,
  hint,
}: {
  options: Choice[];
  kind: SessionKind;
  run: (choice: Choice) => void;
  primary?: string;
  hint?: string;
}) {
  const label = primary ?? sessionActions[kind];
  const SessionIcon = sessionPaneIcon(kind);
  return (
    <Stack spacing={0.25}>
      {options.map((key) => {
        const Icon = key === 'session' ? SessionIcon : toolIcons[key];
        return (
          <ButtonBase
            key={key}
            onClick={() => run(key)}
            sx={{
              gap: 1.5,
              justifyContent: 'flex-start',
              borderRadius: 1,
              p: 1.1,
              textAlign: 'left',
              bgcolor: key === 'session' ? 'action.selected' : undefined,
              '&:hover, &:focus-visible': {
                bgcolor: 'action.hover',
                outline: '1px solid',
                outlineColor: 'primary.main',
              },
            }}
          >
            <Icon sx={{ color: key === 'files' ? 'warning.main' : 'primary.main', fontSize: 20 }} />
            <Box sx={{ overflowWrap: 'anywhere' }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {key === 'session' ? label : toolName(key, kind === 'local')}
              </Typography>
              <Typography variant="caption" color="textSecondary">
                {key === 'session' && hint ? hint : details[key]}
              </Typography>
            </Box>
          </ButtonBase>
        );
      })}
    </Stack>
  );
}

function Placement({
  source,
  direction,
  setDirection,
  whole,
}: {
  source: TerminalTab;
  direction: PaneDirection;
  setDirection: (d: PaneDirection) => void;
  whole: boolean;
}) {
  const groups = useTabsStore((s) => s.groups);
  const stage = useTabsStore((s) => s.stage);
  const title = useTabsStore((s) => memberName(source, s.tabs));
  const group = groups && groupOf(groups, source.paneId);
  if (!groups || !group || !stage) return null;
  const extra = { id: 'preview', type: 'pane' as const, activeTabId: null };
  const root = whole
    ? composeGroups(
        [...groups, { key: extra.id, root: extra, tabsOnly: false, focused: '' }],
        previewSplit(stage, group.key, direction, extra),
      )
    : composeGroups(
        groups.map((item) =>
          item === group
            ? { ...item, tabsOnly: false, root: previewSplit(item.root, source.paneId, direction, extra) }
            : item,
        ),
        stage,
      );
  return (
    <Stack direction="row" sx={{ gap: 2, alignItems: 'center', flexWrap: 'wrap', color: 'primary.main' }}>
      <LayoutDiagram root={root} active="preview" width={68} />
      <Box>
        <Typography variant="body2" color="textPrimary" sx={{ mb: 0.5 }}>
          Split {whole ? groupName(source) : title}
        </Typography>
        <Stack direction="row" spacing={0.5}>
          {(['left', 'right', 'up', 'down'] as const).map((d, index) => (
            <Button
              size="small"
              key={d}
              variant={direction === d ? 'contained' : 'text'}
              aria-pressed={direction === d}
              onClick={() => setDirection(d)}
              sx={{ minWidth: 0, px: 1 }}
            >
              {['← Left', '→ Right', '↑ Above', '↓ Below'][index]}
            </Button>
          ))}
        </Stack>
      </Box>
    </Stack>
  );
}

interface Destination {
  key: string;
  label: string;
  hint: string;
  host?: ManagedHost;
  profile?: SessionProfile;
  resume?: () => void;
  server?: 'tmux' | 'rex';
}

function Start({
  onAddHost,
  replaceTabId,
  source,
  direction = 'right',
  done,
}: {
  onAddHost: () => void;
  replaceTabId?: string;
  source?: TerminalTab;
  direction?: PaneDirection;
  done: () => void;
}) {
  const config = useSshConfig().data;
  const profiles = useSavedHostProfiles().data;
  const records = useRexHostsStore((s) => s.hosts);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    searchInput.current?.focus();
  }, []);
  const groups = useTabsStore((s) => s.groups);
  const tabs = useTabsStore((s) => s.tabs);
  const preferred = usePrefsStore((s) => s.newTerminals);
  const [mode, setMode] = useState<SessionServer | 'plain'>();
  const [query, setQuery] = useState('');
  const [selection, select] = useState('');
  const search = query.trim().toLowerCase();
  const hosts = groupManagedHosts(
    config?.hosts ?? [],
    profiles?.profiles ?? [],
    config?.files ?? [],
    config?.path,
    query,
  );
  const targets: Destination[] = [];
  if ('local terminal'.includes(search))
    targets.push({ key: 'local', label: 'Local terminal', hint: 'This computer', profile: { kind: 'local' } });
  for (const host of hosts.flatMap((item) => item.hosts)) {
    const ssh = environmentHostForManaged(host);
    const profile =
      ssh?.profile ??
      (host.kind === 'profile' && host.entry.profile.kind !== 'web'
        ? { ...host.entry.profile, profileId: host.entry.id }
        : undefined);
    targets.push({
      key: managedHostKey(host),
      label: managedHostDisplayName(host),
      host,
      profile,
      hint: HOST_KIND_LABELS[managedHostKind(host)],
    });
  }
  const known = new Set(targets.map((target) => target.profile && targetKey(target.profile)));
  for (const tab of tabs) {
    if (!tab.profile || tab.profile.kind === 'local') continue;
    const profile = hostProfile(tab.profile);
    const key = targetKey(profile);
    const label = targetName(tab);
    const protocol = connectionProtocol(profile) ?? 'SSH';
    if (known.has(key) || !`${label} ${protocol}`.toLowerCase().includes(search)) continue;
    known.add(key);
    targets.push({ key, profile, label, hint: 'Open · ' + protocol });
  }
  for (const record of Object.values(records)) {
    if (record.hidden) continue;
    for (const session of record.sessions) {
      const server = sessionServer(session);
      if (![session.label, record.label, server].join(' ').toLowerCase().includes(search)) continue;
      targets.push({
        key: JSON.stringify([record.key, server, session.id]),
        label: session.label,
        server,
        hint: record.label + ' · ' + serverName(server),
        resume: () => openRexSession(rexRecordHost(record), session),
      });
    }
  }
  if (search && isQuickConnectTarget(query) && !targets.some((item) => item.label === query)) {
    targets.push({
      key: 'quick',
      label: query.trim(),
      hint: 'SSH',
      profile: { kind: 'ssh', target: query.trim() },
    });
  }
  const from = source?.profile && !keptSession(source.profile) ? targetKey(source.profile) : undefined;
  const destinations = source
    ? targets.filter((item) => item.resume || (item.profile && targetKey(item.profile) !== from))
    : targets;
  const selected = destinations.find((item) => item.key === selection) ?? destinations[0];
  const profile = selected?.profile;
  const existing = profile && groups?.find((group) => group.key === targetKey(profile));
  const busyPort = profile?.kind === 'serial' && tabs.find((tab) =>
    tab.profile?.kind === 'serial' && tab.profile.path === profile.path && tab.status !== 'closed',
  );
  const openId = busyPort ? busyPort.id : existing?.focused;
  const showOpen = () => {
    if (!openId) return;
    done();
    const store = useTabsStore.getState();
    if (replaceTabId) store.close(replaceTabId);
    if (source) store.showBeside(openId, direction, source.id);
    else store.activate(openId);
  };
  const servers = selected && (profile?.kind === 'local' || profile?.kind === 'ssh')
    ? sessionServersOf(records[selected.key])
    : [];
  const preference = mode ?? preferred;
  const server = servers.find((kind) => kind === preference);
  const split = source ? { source: source.id, direction } : undefined;
  const run = (choice: Choice) => {
    if (!selected) return;
    if (busyPort) return showOpen();
    done();
    const store = useTabsStore.getState();
    const { host, profile, label, resume } = selected;
    if (resume) {
      if (replaceTabId) store.close(replaceTabId);
      resume();
      const id = useTabsStore.getState().activeId;
      if (source && id) store.showBeside(id, direction, source.id, store.stage);
    } else if (choice !== 'session' && profile) {
      openTool(profile, choice, label, host?.entry.metadata?.color, split, replaceTabId);
    } else if (server && (profile?.kind === 'local' || profile?.kind === 'ssh')) {
      store.openPane(
        {
          profile: { ...profile, environment: newKeptSession(server) },
          title: label,
          color: host?.entry.metadata?.color,
        },
        undefined,
        split,
        replaceTabId,
      );
    } else if (split && profile?.kind === 'local') {
      const id = openLocalTerminal(undefined, { plain: true });
      store.showBeside(id, direction, source?.id, store.stage);
    } else if (split && profile) {
      store.openPane({ profile, title: label, color: host?.entry.metadata?.color }, undefined, split);
    } else if (host) connectManagedHost(host, replaceTabId, { plain: true });
    else if (profile?.kind === 'local') openLocalTerminal(replaceTabId, { plain: true });
    else if (profile?.kind === 'ssh' && selected.key === 'quick')
      connectTarget(profile.target, label, replaceTabId, { plain: true });
    else if (profile) store.openPane({ profile, title: label }, undefined, undefined, replaceTabId);
  };
  const remote = profile?.kind === 'ssh';
  const unavailable = selected?.host && remote && !managedHostSupportsSftp(selected.host);
  const noTools = selected?.host?.entry.metadata?.systemOpenSsh;
  const available: Choice[] = profile && !noTools ? choices(profile, unavailable) : ['session'];
  function sessionHint(target: Destination) {
    if (target.server) return target.hint;
    if (server) return 'Keep running after disconnect';
    if (source) return 'Open alongside ' + groupName(source);
    if (target.host && (!profile || connectionProtocol(profile))) return managedHostAddress(target.host);
    return existing ? 'New session in this group' : target.hint;
  }

  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', minWidth: 0, gap: 2 }}>
      <Stack sx={{ flex: '1 1 235px', minWidth: 0, gap: 0.75 }}>
        <TextField
          inputRef={searchInput}
          size="small"
          placeholder="Search or user@host:port"
          value={query}
          slotProps={{ htmlInput: { 'aria-label': 'Search hosts and sessions' } }}
          onChange={(e) => {
            setQuery(e.target.value);
            select('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              run('session');
            }
            if (selected && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              const next =
                (destinations.indexOf(selected) + (e.key === 'ArrowDown' ? 1 : -1) + destinations.length) %
                destinations.length;
              select(destinations[next]?.key ?? '');
              e.currentTarget.parentElement
                ?.querySelectorAll('[data-destination]')
                [next]?.scrollIntoView({ block: 'nearest' });
            }
          }}
        />
        <Stack sx={{ maxHeight: 'min(340px, 40vh)', overflow: 'auto' }}>
          {destinations.map((item) => {
            const Icon = item.host ? managedHostIcon(item.host) :
              item.profile && item.profile.kind !== 'local' ? hostKindIcon(item.profile.kind) : TerminalIcon;
            return (
              <ButtonBase
                data-destination
                aria-pressed={item === selected}
                key={item.key}
                onClick={() => select(item.key)}
                sx={{
                  flexShrink: 0,
                  px: 1,
                  gap: 1,
                  py: 0.9,
                  borderRadius: 1,
                  justifyContent: 'flex-start',
                  bgcolor: item === selected ? 'action.selected' : undefined,
                  '&:hover, &:focus-visible': { bgcolor: 'action.hover' },
                }}
              >
                {item.server ? (
                  <EnvironmentLogo kind={item.server} />
                ) : (
                  <Icon sx={{ fontSize: 16, color: item.host?.entry.metadata?.color }} />
                )}
                <Typography variant="body2" noWrap sx={{ flex: 1, textAlign: 'left' }}>
                  {item.label}
                </Typography>
                <Typography variant="caption" color="textSecondary" noWrap sx={{ maxWidth: '40%' }}>
                  {item.hint}
                </Typography>
              </ButtonBase>
            );
          })}
        </Stack>
        <Button
          startIcon={<AddIcon />}
          onClick={() => {
            done();
            onAddHost();
          }}
          sx={{ alignSelf: 'flex-start' }}
        >
          Add host…
        </Button>
      </Stack>
      <Stack sx={{ flex: '1.35 1 270px', minWidth: 0, gap: 1 }}>
        {selected ? (
          <>
            <Typography variant="subtitle2" noWrap>
              {selected.label} · {selected.hint}
            </Typography>
            {openId && (
              <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={showOpen}>
                {source ? 'Show open panes alongside' : 'Show open panes'}
              </Button>
            )}
            {servers.length > 0 && (
              <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5 }}>
                <Typography variant="caption" color="textSecondary">
                  Shell
                </Typography>
                <Button size="small" variant={!server ? 'outlined' : 'text'} onClick={() => setMode('plain')}>
                  Standard
                </Button>
                {servers.map((kind) => (
                  <Button
                    key={kind}
                    size="small"
                    variant={server === kind ? 'outlined' : 'text'}
                    onClick={() => setMode(kind)}
                  >
                    {serverName(kind)}
                  </Button>
                ))}
              </Stack>
            )}
            {busyPort ? (
              <Typography variant="body2" color="textSecondary">This serial port is already open.</Typography>
            ) : (
              <ActionList
                options={available}
                run={run}
                kind={profile?.kind ?? (selected.host ? 'web' : 'ssh')}
                primary={selected.server ? 'Resume session' : server ? 'New ' + serverName(server) + ' session' : undefined}
                hint={sessionHint(selected)}
              />
            )}
          </>
        ) : (
          <Typography color="textSecondary">No matching hosts or sessions</Typography>
        )}
      </Stack>
    </Box>
  );
}

export function PaneDialogs() {
  const request = usePaneRequest((s) => s.request);
  const source = useTabsStore((s) => s.tabs.find((tab) => tab.id === request?.source));
  if (!request) return null;
  return <Chooser source={source} initialDirection={request.direction} other={request.other} />;
}

function Chooser({
  source,
  initialDirection,
  other,
}: {
  source?: TerminalTab;
  initialDirection?: PaneDirection;
  other?: boolean;
}) {
  const [direction, setDirection] = useState<PaneDirection>(initialDirection ?? 'right');
  const canSplitHere = !!source?.profile && canReopen(source.profile);
  const [browse, setBrowse] = useState(!!other || !canSplitHere);
  const close = () => choosePane(null);
  const kept = keptSession(source?.profile ?? null);
  const local = source?.profile?.kind === 'local';
  const split = source && { source: source.id, direction };
  const run = (choice: Choice) => {
    if (!source?.profile) return;
    close();
    if (choice === 'session') void splitSession(source, direction);
    else openTool(source.profile, choice, targetName(source), source.color, split);
  };
  return (
    <Dialog open onClose={close} maxWidth={false} slotProps={{ paper: { sx: { width: browse ? 760 : 475 } } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2.5 }}>
        <Box sx={{ flex: 1 }}>{source ? 'Add pane' : 'Start a session'}</Box>
        <IconButton edge="end" aria-label="Close" onClick={close}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <Stack sx={{ px: 2.5, pb: 2.5, gap: 1.5, overflow: 'auto' }}>
        {source?.profile && (
          <>
            <Stack direction="row" spacing={1}>
              <Button
                disabled={!canSplitHere}
                variant={!browse ? 'contained' : 'text'}
                onClick={() => setBrowse(false)}
              >
                {groupName(source)}
              </Button>
              <Button variant={browse ? 'contained' : 'text'} onClick={() => setBrowse(true)}>
                Another host
              </Button>
            </Stack>
            <Placement source={source} direction={direction} setDirection={setDirection} whole={browse} />
          </>
        )}
        {browse ? (
          <Start
            source={source}
            direction={direction}
            done={close}
            onAddHost={() => useUiStore.getState().setHostEditor({ mode: 'new' })}
          />
        ) : (
          source?.profile && (
            <>
              <ActionList
                options={
                  kept || source.systemOpenSsh
                    ? ['session']
                    : choices(source.profile, source.sftpAvailable === false).filter(
                        (key) => key !== source.tool || key === 'files',
                      )
                }
                kind={source.profile.kind}
                run={run}
                hint={kept ? 'New terminal in ' + groupName(source) : targetName(source)}
              />
              {kept && !source.systemOpenSsh && (
                <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                  <Typography variant="caption">Open on {targetName(source)}</Typography>
                  {source.sftpAvailable !== false && (
                    <Button onClick={() => run('files')}>{local ? 'Files' : 'SFTP'}</Button>
                  )}
                  {!local && <Button onClick={() => run('ports')}>Port forwarding</Button>}
                </Stack>
              )}
            </>
          )
        )}
      </Stack>
    </Dialog>
  );
}

export function EmptyPane({ onAddHost, replaceTabId }: { onAddHost: () => void; replaceTabId?: string }) {
  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 2 }}>
      <Stack spacing={2} sx={{ maxWidth: 720, mx: 'auto', pt: 2 }}>
        <Typography variant="h6">Start a session</Typography>
        <Start onAddHost={onAddHost} replaceTabId={replaceTabId} done={() => undefined} />
      </Stack>
    </Box>
  );
}
