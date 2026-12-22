import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { type PaneTool, type SessionProfile, type SessionServer, sessionServer } from '@muxus/shared';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { alpha, type Theme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import ComputerOutlinedIcon from '@mui/icons-material/ComputerOutlined';
import KeyboardReturnIcon from '@mui/icons-material/KeyboardReturn';
import SearchIcon from '@mui/icons-material/Search';
import TerminalIcon from '@mui/icons-material/Terminal';
import { useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { environmentHostForManaged, environmentHostForProfile } from '../environments.js';
import { HOST_KIND_LABELS, managedHostKind } from '../hosts-table.js';
import { groupManagedHosts, managedHostDisplayName, managedHostKey, type ManagedHost } from '../managed-hosts.js';
import { useWslLauncherHosts, useWslShellProfiles } from '../local-shell-launchers.js';
import {
  connectManagedHost,
  connectTarget,
  isQuickConnectTarget,
  openLocalShellProfile,
  openLocalTerminal,
} from '../session-actions.js';
import { LOCAL_ENVIRONMENT_KEY, useEnvironmentsStore } from '../state/environments.js';
import { usePrefsStore, type LocalShellProfileConfig } from '../state/prefs.js';
import {
  newKeptSession,
  openRexSession,
  rexTabs,
  rexTerminals,
  serverName,
} from '../rex-sessions.js';
import { rexRecordHost, useRexHostsStore } from '../state/rex-hosts.js';
import { useWorkspacesStore } from '../state/workspaces.js';
import { useTabsStore, type SessionTab } from '../state/tabs.js';
import {
  canReopen,
  connectionProtocol,
  groupName,
  hostProfile,
  openPaneTargets,
  openTool,
  paneSessionOptions,
  splitSession,
  targetName,
  toolName,
  toolsOf,
} from '../pane-actions.js';
import { groupMates, keptSession, targetKey } from '../state/tab-groups.js';
import { hostKindIcon } from './host-kind-icon.js';
import { managedHostIcon } from './host-icon.js';
import { LocalShellIcon } from './LocalShellIcon.js';
import { managedHostSupportsSftp } from './sidebar/host-sftp-action.js';
import { EnvironmentLogo } from './environments/environment-icons.js';
import { webTabsAvailable } from '../web-hosts.js';
import { GroupMark } from './GroupControls.js';
import { sessionKindIcon, toolIcons } from './pane-icons.js';

type Tool = Exclude<PaneTool, 'new'>;
type Choice = Tool | 'session';
type SessionKind = SessionProfile['kind'] | 'web';

/** What opening a session of each kind is called on its card. */
const sessionNames: Record<SessionKind, string> = {
  local: 'Terminal',
  ssh: 'Terminal',
  rdp: 'RDP desktop',
  vnc: 'VNC desktop',
  gnmi: 'gNMI workbench',
  netconf: 'NETCONF workbench',
  telnet: 'Telnet console',
  serial: 'Serial console',
  web: 'Web page',
};

const SECTION_RADIUS = 10;

/** The fill of a card and of a list: a step off the pane, with a hairline around it. */
const surface = (theme: Theme) => alpha(theme.palette.text.primary, theme.palette.mode === 'dark' ? 0.04 : 0.03);

const focusRing = { outline: 2, outlineColor: 'primary.main', outlineOffset: -2 } as const;

/** Marks what Enter opens. */
function EnterHint() {
  return (
    <Box
      aria-hidden
      sx={{
        display: 'flex',
        flexShrink: 0,
        p: '2px',
        border: 1,
        borderColor: 'divider',
        borderRadius: '5px',
        color: 'text.secondary',
      }}
    >
      <KeyboardReturnIcon sx={{ fontSize: 11 }} />
    </Box>
  );
}

/** A group of things to open, under a line that says where they are. */
function Section({
  icon,
  title,
  children,
}: {
  icon?: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <Box component="section" aria-label={title}>
      <Stack
        direction="row"
        useFlexGap
        sx={{ alignItems: 'center', gap: 0.75, height: 20, px: 0.5, mb: 0.75, color: 'text.secondary' }}
      >
        {icon}
        <Typography noWrap sx={{ flex: 1, fontSize: 12, fontWeight: 550, letterSpacing: 0 }}>
          {title}
        </Typography>
      </Stack>
      {children}
    </Box>
  );
}

/** One thing the pane can open. Cards come first, then the rows, in the order the arrow keys walk. */
interface Entry {
  key: string;
  run: () => void;
}

interface CardEntry extends Entry {
  label: string;
  icon: ReactNode;
}

function Cards({ cards, active }: { cards: CardEntry[]; active: string | undefined }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(124px, 1fr))', gap: 1 }}>
      {cards.map((card) => {
        const chosen = card.key === active;
        return (
          <ButtonBase
            key={card.key}
            data-entry={card.key}
            onClick={card.run}
            sx={(theme) => ({
              flexDirection: 'column',
              alignItems: 'stretch',
              justifyContent: 'space-between',
              gap: 1.5,
              minWidth: 0,
              height: 68,
              p: 1.25,
              textAlign: 'left',
              borderRadius: `${SECTION_RADIUS}px`,
              border: 1,
              borderColor: chosen ? alpha(theme.palette.text.primary, 0.32) : 'divider',
              bgcolor: chosen ? 'action.selected' : surface(theme),
              color: chosen ? 'text.primary' : 'text.secondary',
              transition: theme.transitions.create(['background-color', 'border-color', 'color'], {
                duration: theme.transitions.duration.shortest,
              }),
              '&:hover': {
                bgcolor: chosen ? 'action.selected' : 'action.hover',
                borderColor: alpha(theme.palette.text.primary, 0.32),
                color: 'text.primary',
              },
              '&.Mui-focusVisible': focusRing,
            })}
          >
            <Stack direction="row" sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <Box sx={{ display: 'flex', '& .MuiSvgIcon-root': { fontSize: 18 } }}>{card.icon}</Box>
              {chosen && <EnterHint />}
            </Stack>
            <Typography noWrap sx={{ fontSize: 13, fontWeight: 550, letterSpacing: -0.1, color: 'text.primary' }}>
              {card.label}
            </Typography>
          </ButtonBase>
        );
      })}
    </Box>
  );
}

interface RowAction {
  label: string;
  icon: ReactNode;
  run: () => void;
  /** Keep a discovered session server visible even before the row is selected. */
  alwaysVisible?: boolean;
}

interface RowEntry extends Entry {
  label: string;
  icon: ReactNode;
  /** Said after the name: the folder a host is in, the server and host of a session. */
  detail?: string;
  /** Said at the far end: that it is open, how many terminals it has, its protocol. */
  hint?: string;
  /** Other things to open on this host. */
  actions?: RowAction[];
}

function PickerRow({ row, chosen, hover }: { row: RowEntry; chosen: boolean; hover: boolean }) {
  // On a pointer device most rows never show their secondary actions. Mount
  // the buttons and tooltips on first use, then let CSS handle visibility.
  const [visited, setVisited] = useState(false);
  const reveal = () => setVisited(true);
  const more = !!row.actions?.length;
  return (
    <div
      data-entry={row.key}
      className={chosen ? 'picker-selected' : more ? 'picker-actions' : undefined}
      onMouseEnter={reveal}
      onFocus={reveal}
    >
      <ButtonBase onClick={row.run} className="picker-open">
        <span className="picker-icon">{row.icon}</span>
        <span className="picker-label">{row.label}</span>
        <span className="picker-detail">{row.detail}</span>
        {row.hint && !(more && chosen) && <span className="picker-hint">{row.hint}</span>}
        {chosen && <EnterHint />}
      </ButtonBase>
      {more && (
        <div className="picker-buttons">
          {row.actions!.map((action) => {
            if (hover && !visited && !chosen && !action.alwaysVisible) return null;
            return (
              <Tooltip key={action.label} title={action.label}>
                <IconButton
                  className={action.alwaysVisible ? undefined : 'picker-action'}
                  size="small"
                  aria-label={`${action.label} on ${row.label}`}
                  onClick={action.run}
                >
                  {action.icon}
                </IconButton>
              </Tooltip>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Share one set of styles across the list, which can contain thousands of hosts. */
function Rows({ rows, active }: { rows: RowEntry[]; active: string | undefined }) {
  const hover = useMediaQuery('(hover: hover)');
  return (
    <Box
      sx={(theme) => ({
        p: 0.5,
        borderRadius: `${SECTION_RADIUS}px`,
        border: 1,
        borderColor: 'divider',
        bgcolor: surface(theme),
        columnGap: 0.5,
        '@container (min-width: 600px)': { columnCount: rows.length > 3 ? 2 : 1 },
        '& > [data-entry]': {
          display: 'flex',
          alignItems: 'center',
          height: 32,
          breakInside: 'avoid',
          borderRadius: '7px',
          '&:hover': { bgcolor: 'action.hover' },
          '&.picker-selected': { bgcolor: 'action.selected' },
        },
        '@media (hover: hover)': {
          '& .picker-actions:not(:hover):not(:focus-within) .picker-action': { display: 'none' },
          '& .picker-actions:is(:hover, :focus-within) .picker-hint': { display: 'none' },
        },
        '& .picker-open': {
          flex: 1, minWidth: 0, height: '100%', pl: 1, pr: 0.75, gap: 1,
          justifyContent: 'flex-start', textAlign: 'left', borderRadius: '7px', color: 'text.secondary',
          '&.Mui-focusVisible': focusRing,
        },
        '& .picker-icon': { display: 'flex', flexShrink: 0, '& .MuiSvgIcon-root': { fontSize: 16 } },
        '& .picker-label, & .picker-detail, & .picker-hint': {
          ...theme.typography.body1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        },
        '& .picker-label': { fontSize: 13, fontWeight: 550, letterSpacing: -0.1, color: 'text.primary' },
        '& .picker-detail': { flex: '1 1 0', minWidth: 0, fontSize: 12 },
        '& .picker-hint': { flexShrink: 0, fontSize: 11.5 },
        '& .picker-buttons': {
          display: 'flex', flexShrink: 0, pr: 0.5, gap: 0.25,
          '& .MuiIconButton-root': { p: '4px' },
          '& .MuiSvgIcon-root': { fontSize: 15 },
        },
      })}
    >
      {rows.map((row) => <PickerRow key={row.key} row={row} chosen={row.key === active} hover={hover} />)}
    </Box>
  );
}

/** Somewhere a session can be started or resumed. */
interface Destination {
  key: string;
  label: string;
  detail?: string;
  protocol?: string;
  host?: ManagedHost;
  profile?: SessionProfile;
  /** The shell that enters a WSL distribution, where the destination is one. */
  launcher?: LocalShellProfileConfig;
  /** A Rex or tmux session that is still running. */
  resume?: () => void;
  systemOpenSsh?: boolean;
}

/**
 * What a pane shows while it is still to be filled: a search field with the
 * keyboard, then what the pane's own host offers as cards, then the sessions
 * that are running and the hosts that can be reached. A pane added beside a
 * tab (`pending`) takes what is picked, whatever host it is of: the pick is
 * shown where the pane is. In a "New tab" (`replaceTabId`) and in an empty
 * pane, the cards are this computer's.
 */
function NewPane({
  onAddHost,
  replaceTabId,
  pending,
}: {
  onAddHost: () => void;
  replaceTabId?: string;
  pending?: SessionTab;
}) {
  const config = useSshConfig().data;
  const profiles = useSavedHostProfiles().data;
  const records = useRexHostsStore((s) => s.hosts);
  const environments = useEnvironmentsStore((s) => s.entries);
  const savedShells = usePrefsStore((s) => s.localShellProfiles);
  const wslShells = useWslShellProfiles();
  const launchers = useMemo(() => [...savedShells, ...wslShells], [savedShells, wslShells]);
  const wslHosts = useWslLauncherHosts(launchers);
  const groups = useTabsStore((s) => s.groups);
  const tabViews = useTabsStore((s) => s.tabViews);
  const tabs = useTabsStore((s) => s.tabs);
  const workspaceReady = useWorkspacesStore((s) => s.ready);
  const preferred = usePrefsStore((s) => s.newTerminals);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => {
    searchInput.current?.focus();
  }, []);
  const search = query.trim().toLowerCase();
  const matches = (...words: Array<string | undefined>) => words.join(' ').toLowerCase().includes(search);
  const store = useTabsStore.getState;

  // The tabs of the host this pane was added to, and the tab it was added beside.
  const members = pending && groups ? groupMates(pending, tabs).filter((tab) => tab.id !== pending.id) : [];
  const source = members.find((tab) => tab.id === pending?.newPane?.source) ?? members[0];
  const direction = pending?.newPane?.direction ?? 'right';
  const session = members.find((tab): tab is SessionTab => !!keptSession(tab.profile) && !tab.tool);
  const own: SessionProfile = pending?.profile ?? { kind: 'local' };
  const ownKey = targetKey(own);

  const replaceId = pending?.id ?? replaceTabId;
  const split = source && { source: source.id, direction };

  /** Bring what is already open into view, where this pane is. */
  const show = (openId: string) => {
    if (replaceId && groups) store().showInPlace(openId, replaceId);
    if (replaceId) store().close(replaceId);
    store().activate(openId);
  };

  /** Start or resume something on another host, or on this computer from a tab of its own. */
  const open = (target: Destination, choice: Choice, server?: SessionServer) => {
    const { host, profile, label, resume } = target;
    const color = host?.entry.metadata?.color;
    if (resume) {
      resume();
      const opened = store().activeId;
      if (pending && opened && opened !== pending.id) store().fillPane(opened, pending.id);
      if (replaceId && opened !== replaceId) store().close(replaceId);
    } else if (choice !== 'session' && profile) {
      openTool(profile, choice, label, color, split, replaceId);
    } else if (server && (profile?.kind === 'local' || profile?.kind === 'ssh')) {
      store().openPane(
        { profile: { ...profile, environment: newKeptSession(server) }, title: label, color },
        undefined,
        undefined,
        replaceId,
      );
    } else if (host) connectManagedHost(host, replaceId, { plain: true });
    else if (target.launcher) openLocalShellProfile(target.launcher, replaceId, { plain: true });
    else if (profile?.kind === 'local') openLocalTerminal(replaceId, { plain: true });
    else if (profile?.kind === 'ssh' && target.key === 'quick') {
      connectTarget(profile.target, label, replaceId, { plain: true });
    } else if (profile) store().openPane({ profile, title: label }, undefined, undefined, replaceId);
  };

  // What the pane's own host offers.
  const sections: { title: string; icon: ReactNode; cards: CardEntry[] }[] = [];
  const toolCard = (tool: Tool, run: () => void): CardEntry => {
    const Icon = toolIcons[tool];
    return { key: 'tool:' + tool, label: toolName(tool, own.kind === 'local'), icon: <Icon />, run };
  };
  const SessionIcon = sessionKindIcon(own.kind);
  if (pending && session) {
    // A Rex or tmux session holds terminals only. Its host's tools are the host's own.
    sections.push({
      title: 'In ' + groupName(session),
      icon: <GroupMark tab={session} />,
      cards: [
        {
          key: 'session',
          label: 'Terminal',
          icon: <TerminalIcon />,
          run: () => void splitSession(session, direction, pending.id),
        },
      ],
    });
    const host = { key: 'own', label: pending.title, profile: own };
    sections.push({
      title: 'On ' + pending.title,
      icon: <GroupMark tab={pending} />,
      cards: [
        { key: 'host', label: 'Terminal', icon: <TerminalIcon />, run: () => open(host, 'session') },
        ...toolsOf(own, session.sftpAvailable === false || !!session.systemOpenSsh).map((tool) =>
          toolCard(tool, () => openTool(own, tool, pending.title, pending.color, split, pending.id)),
        ),
      ],
    });
  } else if (pending) {
    const tools = source?.systemOpenSsh
      ? []
      : toolsOf(own, source?.sftpAvailable === false).filter((tool) => tool !== source?.tool || tool === 'files');
    sections.push({
      title: own.kind === 'local' ? 'On this computer' : 'On ' + pending.title,
      icon: <GroupMark tab={pending} />,
      cards: [
        ...(canReopen(own)
          ? [
              {
                key: 'session',
                label: sessionNames[own.kind],
                icon: <SessionIcon />,
                // Another terminal like the one it was added beside, or a plain one on the host.
                run: () =>
                  source && !source.tool
                    ? void splitSession(source, direction, pending.id)
                    : void store().openPane(
                        { profile: own, title: pending.title, color: pending.color },
                        undefined,
                        undefined,
                        pending.id,
                      ),
              },
            ]
          : []),
        ...tools.map((tool) =>
          toolCard(tool, () => openTool(own, tool, pending.title, pending.color, split, pending.id)),
        ),
      ],
    });
  } else {
    const local: Destination = { key: LOCAL_ENVIRONMENT_KEY, label: 'Local', profile: own };
    const { servers, defaultServer: first } = paneSessionOptions(
      own, records[LOCAL_ENVIRONMENT_KEY], environments[LOCAL_ENVIRONMENT_KEY]?.status, preferred,
    );
    const kept = (kind: SessionServer): CardEntry => ({
      key: 'session:' + kind,
      label: serverName(kind) + ' session',
      icon: <EnvironmentLogo kind={kind} size={18} />,
      run: () => open(local, 'session', kind),
    });
    const plain: CardEntry = {
      key: 'session',
      label: 'Terminal',
      icon: <TerminalIcon />,
      run: () => open(local, 'session'),
    };
    sections.push({
      title: 'On this computer',
      icon: <ComputerOutlinedIcon sx={{ fontSize: 15 }} />,
      cards: [
        // What the "New terminals" setting starts comes first, where Enter opens it.
        ...(first ? [kept(first), plain] : [plain]),
        ...servers.filter((kind) => kind !== first).map(kept),
        ...toolsOf(own).map((tool) => toolCard(tool, () => open(local, tool))),
      ],
    });
  }
  for (const section of sections) section.cards = section.cards.filter((card) => matches(card.label));

  // Sessions that are still running.
  const sessions: RowEntry[] = [];
  for (const record of Object.values(records)) {
    if (record.hidden) continue;
    const host = rexRecordHost(record);
    for (const kept of record.sessions) {
      const server = sessionServer(kept);
      if (!matches(kept.label, record.label, server)) continue;
      const shown = rexTabs(tabs, host, kept);
      // The session this pane was added to is the first section.
      if (shown.some((tab) => members.includes(tab))) continue;
      const count = rexTerminals(kept).length;
      const target: Destination = {
        key: JSON.stringify([record.key, server, kept.id]),
        label: kept.label,
        resume: () => openRexSession(host, kept),
      };
      sessions.push({
        key: target.key,
        label: kept.label,
        icon: <EnvironmentLogo kind={server} />,
        detail: `${serverName(server)} · ${record.label}`,
        hint: shown.length > 0 ? 'open' : `${count} ${count === 1 ? 'terminal' : 'terminals'}`,
        run: () => open(target, 'session'),
      });
    }
  }

  // Hosts: this computer, the saved ones, and the ones that are open without being saved.
  const targets: Destination[] = [];
  if (matches('Local terminal', 'this computer')) {
    targets.push({ key: LOCAL_ENVIRONMENT_KEY, label: 'Local terminal', detail: 'this computer', profile: { kind: 'local' } });
  }
  // The WSL distributions of this computer are hosts of their own.
  for (const launcher of launchers) {
    const distribution = wslHosts.get(launcher.id);
    if (!distribution?.wsl) continue;
    const label = launcher.name.trim() || distribution.label;
    if (!matches(label, distribution.label, 'wsl')) continue;
    targets.push({
      key: distribution.key,
      label,
      protocol: 'WSL',
      launcher,
      profile: { kind: 'local', shell: 'wsl.exe', args: ['-d', distribution.wsl] },
    });
  }
  // Avoid mounting every saved host in the transient empty pane that a
  // restored workspace replaces. Explicit searches and new panes need them immediately.
  const listHosts = workspaceReady || tabs.length > 0 || query !== '' || cursor > 0;
  const folders = listHosts ? groupManagedHosts(
    config?.hosts ?? [],
    profiles?.profiles ?? [],
    config?.files ?? [],
    config?.path,
    query,
  ) : [];
  for (const folder of folders) {
    for (const host of folder.hosts) {
      const ssh = environmentHostForManaged(host);
      const profile =
        ssh?.profile ??
        // A page is a pane only where a tab can show it; elsewhere it opens in the browser.
        (host.kind === 'profile' && (host.entry.profile.kind !== 'web' || webTabsAvailable())
          ? { ...host.entry.profile, profileId: host.entry.id }
          : undefined);
      targets.push({
        key: managedHostKey(host),
        label: managedHostDisplayName(host),
        detail: folder.kind === 'custom' ? folder.label : undefined,
        protocol: HOST_KIND_LABELS[managedHostKind(host)],
        host,
        profile,
      });
    }
  }
  const known = new Set(targets.map((target) => target.profile && targetKey(target.profile)));
  for (const tab of tabs) {
    if (!tab.profile || tab.profile.kind === 'local') continue;
    const profile = hostProfile(tab.profile);
    const key = targetKey(profile);
    const label = targetName(tab);
    const protocol = connectionProtocol(profile) ?? 'SSH';
    if (known.has(key) || !matches(label, protocol)) continue;
    known.add(key);
    targets.push({ key, profile, label, protocol, systemOpenSsh: tab.systemOpenSsh });
  }
  if (search && isQuickConnectTarget(query) && !targets.some((item) => item.label === query.trim())) {
    targets.push({
      key: 'quick',
      label: query.trim(),
      detail: 'connect as typed',
      profile: { kind: 'ssh', target: query.trim() },
    });
  }
  // What is already open leads the list: it is what a pane beside this one most often shows.
  const openHosts: RowEntry[] = [];
  const otherHosts: RowEntry[] = [];
  const openTabFor = openPaneTargets(tabs, tabViews, !!groups);
  for (const target of targets) {
    const { profile, host } = target;
    // The pane's own host is the cards above. A distribution is none of this computer's cards.
    if (!target.launcher && profile && targetKey(profile) === ownKey) continue;
    const openId = profile && !target.launcher ? openTabFor(profile) : undefined;
    // An open tab and a typed address have different row keys from their host's discovery record.
    const remote =
      !host && profile?.kind === 'ssh'
        ? environmentHostForProfile(profile, config?.hosts ?? [], profiles?.profiles ?? [])
        : undefined;
    const key = remote?.key ?? target.key;
    const record = records[key];
    const systemSsh =
      host?.entry.metadata?.systemOpenSsh ?? target.systemOpenSsh ?? remote?.systemOpenSsh ?? record?.systemOpenSsh;
    const { servers, defaultServer } = paneSessionOptions(
      systemSsh || host?.entry.metadata?.consoleCompatibility ? undefined : profile,
      record,
      environments[key]?.status,
      preferred,
    );
    const noFiles = !!host && profile?.kind === 'ssh' && !managedHostSupportsSftp(host);
    const Icon = host
      ? managedHostIcon(host)
      : profile && profile.kind !== 'local'
        ? hostKindIcon(profile.kind)
        : TerminalIcon;
    const actions: RowAction[] = [];
    if ((profile?.kind === 'local' || profile?.kind === 'ssh') && !systemSsh) {
      // Keep a plain terminal available when the row switches to an open tab or starts a kept session.
      if (openId || defaultServer) {
        actions.push({ label: 'New terminal', icon: <TerminalIcon />, run: () => open(target, 'session') });
      }
      for (const tool of ['files', 'ports'] as const) {
        if (target.launcher || (tool === 'files' ? noFiles : profile.kind !== 'ssh')) continue;
        const ToolIcon = toolIcons[tool];
        actions.push({
          label: toolName(tool, profile.kind === 'local'),
          icon: <ToolIcon />,
          run: () => open(target, tool),
        });
      }
      for (const kind of servers) {
        actions.push({
          label: `New ${serverName(kind)} session`,
          icon: <EnvironmentLogo kind={kind} />,
          run: () => open(target, 'session', kind),
          alwaysVisible: !!record,
        });
      }
    }
    (openId ? openHosts : otherHosts).push({
      key: target.key,
      label: target.label,
      icon: target.launcher ? (
        <LocalShellIcon launch={target.launcher} size={18} fallback={<TerminalIcon />} />
      ) : (
        <Icon sx={{ color: host?.entry.metadata?.color }} />
      ),
      detail: target.detail,
      hint: openId ? 'open' : target.protocol && target.protocol !== 'SSH' ? target.protocol : undefined,
      actions,
      run: () => (openId ? show(openId) : open(target, 'session', defaultServer)),
    });
  }

  const hosts = [...openHosts, ...otherHosts];

  const addHost: Entry = { key: 'add-host', run: onAddHost };
  const entries: Entry[] = [...sections.flatMap((section) => section.cards), ...sessions, ...hosts, addHost];
  const active = entries[Math.min(cursor, entries.length - 1)];
  const nothing = entries.length === 1 && search !== '';

  const giveBack = () => {
    if (pending) store().close(pending.id);
    else if (replaceTabId && tabs.length > 1) store().close(replaceTabId);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      // The first Escape clears what was typed; the next gives the pane back.
      if (query) {
        setQuery('');
        setCursor(0);
      } else giveBack();
      return;
    }
    if (event.target !== searchInput.current) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      active?.run();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = Math.min(cursor, entries.length - 1);
      const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
      setCursor(next);
      screen.current?.querySelectorAll('[data-entry]')[next]?.scrollIntoView({ block: 'nearest' });
    }
  };

  return (
    <Box
      ref={screen}
      onKeyDown={onKeyDown}
      sx={{ height: '100%', overflow: 'auto', containerType: 'inline-size', scrollPaddingBlock: 12 }}
    >
      <Stack useFlexGap sx={{ maxWidth: 720, mx: 'auto', px: 2.5, pt: 3, pb: 3, gap: 2.5 }}>
        <TextField
          inputRef={searchInput}
          size="small"
          fullWidth
          placeholder="Search, or user@host"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setCursor(0);
          }}
          slotProps={{
            htmlInput: { 'aria-label': 'Search hosts and sessions', 'data-app-shortcuts': true },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                </InputAdornment>
              ),
            },
          }}
          sx={{ '& .MuiOutlinedInput-root': { height: 40, borderRadius: `${SECTION_RADIUS}px` } }}
        />
        {sections.map(
          (section) =>
            section.cards.length > 0 && (
              <Section key={section.title} icon={section.icon} title={section.title}>
                <Cards cards={section.cards} active={active?.key} />
              </Section>
            ),
        )}
        {sessions.length > 0 && (
          <Section title="Sessions">
            <Rows rows={sessions} active={active?.key} />
          </Section>
        )}
        {hosts.length > 0 && (
          <Section title="Hosts">
            <Rows rows={hosts} active={active?.key} />
          </Section>
        )}
        {nothing && (
          <Typography variant="body2" color="textSecondary" sx={{ px: 0.5 }}>
            Nothing matches “{query.trim()}”
          </Typography>
        )}
        <ButtonBase
          data-entry={addHost.key}
          onClick={onAddHost}
          sx={{
            alignSelf: 'flex-start',
            height: 32,
            mt: -1,
            pl: 1,
            pr: 1.25,
            gap: 1,
            borderRadius: '7px',
            color: 'text.secondary',
            bgcolor: active === addHost ? 'action.selected' : undefined,
            '&:hover': { bgcolor: active === addHost ? 'action.selected' : 'action.hover', color: 'text.primary' },
            '&.Mui-focusVisible': focusRing,
          }}
        >
          <AddIcon sx={{ fontSize: 16 }} />
          <Typography sx={{ fontSize: 13, fontWeight: 550, letterSpacing: -0.1, color: 'text.primary' }}>
            Add host…
          </Typography>
          <Typography noWrap sx={{ fontSize: 12, color: 'text.secondary' }}>
            SSH, Telnet, serial, RDP, VNC, gNMI, NETCONF
          </Typography>
          {active === addHost && <EnterHint />}
        </ButtonBase>
      </Stack>
    </Box>
  );
}

/**
 * The screen of a pane or a tab that is still to be filled. `pending` is a
 * pane added beside a tab, `replaceTabId` a "New tab"; with neither, it is a
 * pane that has no tabs.
 */
export function EmptyPane({
  onAddHost,
  replaceTabId,
  pending,
}: {
  onAddHost: () => void;
  replaceTabId?: string;
  pending?: SessionTab;
}) {
  return <NewPane onAddHost={onAddHost} replaceTabId={replaceTabId} pending={pending} />;
}
