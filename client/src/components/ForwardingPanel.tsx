import { useId, useState, type MouseEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Link from '@mui/material/Link';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import BookmarkAddOutlinedIcon from '@mui/icons-material/BookmarkAddOutlined';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import OpenInBrowserOutlinedIcon from '@mui/icons-material/OpenInBrowserOutlined';
import PowerSettingsNewIcon from '@mui/icons-material/PowerSettingsNew';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import StopIcon from '@mui/icons-material/Stop';
import SwapHorizOutlinedIcon from '@mui/icons-material/SwapHorizOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ConfigForward, ConnectionInfo, ForwardInfo, SshHostEntry, TunnelRecord } from '@muxus/shared';
import { DialError } from '../api/dial.js';
import { apiFetch } from '../api/http.js';
import { useConnections, useForwards, useSshConfig, useTunnels } from '../api/queries.js';
import { useUpsertHost } from '../api/ssh-config.js';
import {
  adoptForward,
  deleteTunnel,
  saveTunnel,
  saveTunnelOptions,
  startTunnel,
  stopForward,
} from '../api/tunnels.js';
import { copyToClipboard } from '../clipboard.js';
import { forwardUrl } from '../environment-sessions.js';
import { confirmAction } from '../state/dialogs.js';
import { SYSTEM_OPENSSH_UNAVAILABLE, tunnelUsesSystemOpenSsh } from '../system-openssh.js';
import { showErrorToast, showToast } from '../state/toast.js';
import { statusTextColor } from '../theme.js';
import { useDialPrompts } from './WindowDialPrompts.js';
import { FORWARD_FLAG, describeForward, forwardAddress } from '../forward-rule.js';
import { ForwardDialog } from './ForwardDialog.js';
import { ForwardRuleForm, useForwardRule } from './ForwardRuleForm.js';
import { TunnelEditorDialog, type TunnelEditorState } from './TunnelEditorDialog.js';
import { PanelHeader } from './sidebar/PanelHeader.js';

const MONO = { fontFamily: '"JetBrains Mono", monospace' } as const;
const RULE_TEXT = { ...MONO, fontSize: 11, overflowWrap: 'anywhere' } as const;
/** Room for the buttons of a forward beside its address, and beside the whole rule. */
const BESIDE_ADDRESS = '@container (min-width: 266px) and (max-width: 440px)';
const BESIDE_RULE = '@container (min-width: 440.1px)';
const EMPTY_FORWARDS: ForwardInfo[] = [];
/** Text that gets three lines before it is cut, and breaks inside a long word. */
const CLAMPED = {
  display: '-webkit-box',
  WebkitLineClamp: 3,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
  overflowWrap: 'anywhere',
} as const;
/** Per-tunnel switches offered in the row menu as well as the editor. */
const TUNNEL_SWITCHES = [
  { option: 'autoStart', label: 'Start when Muxus starts' },
  { option: 'autoReconnect', label: 'Reconnect automatically' },
] as const;

/**
 * Global forwarding side panel: saved tunnels started/stopped independently
 * of terminals (each running tunnel holds its own transport lease), plus the
 * live forwards of every open connection.
 */
export function ForwardingPanel({ connId }: { connId?: string }) {
  const queryClient = useQueryClient();
  const { data: forwardsData } = useForwards();
  const { data: connectionsData } = useConnections();
  const { data: tunnelsData } = useTunnels();
  const { data: config } = useSshConfig();

  const forwards = forwardsData?.forwards ?? [];
  const connections = (connectionsData?.connections ?? []).filter((item) => !connId || item.id === connId);
  const tunnels = tunnelsData?.tunnels ?? [];

  const [editor, setEditor] = useState<TunnelEditorState | null>(null);
  const [adhocConn, setAdhocConn] = useState<ConnectionInfo | null>(null);
  const [tunnelMenu, setTunnelMenu] = useState<{
    tunnel: TunnelRecord;
    anchor?: HTMLElement;
    /** Where a right-click was, which the menu opens at instead. */
    position?: { top: number; left: number };
  } | null>(null);
  /** The menu keeps its rows while it fades out. */
  const [tunnelMenuOpen, setTunnelMenuOpen] = useState(false);
  /** tunnelId → progress message while a start (dial + forward) is in flight. */
  const [starting, setStarting] = useState<Record<string, string>>({});
  const dialPrompts = useDialPrompts();

  const anyStarting = Object.keys(starting).length > 0;
  const runningByTunnel = new Map(forwards.filter((f) => f.tunnelId).map((f) => [f.tunnelId!, f]));
  const tunnelIds = new Set(tunnels.map((t) => t.id));
  /** Forwards not realizing a saved tunnel (config/ad-hoc/orphaned), by connection. */
  const sessionForwardsByConn = new Map<string, ForwardInfo[]>();
  for (const forward of forwards) {
    if (forward.tunnelId && tunnelIds.has(forward.tunnelId)) continue;
    const group = sessionForwardsByConn.get(forward.connId);
    if (group) group.push(forward);
    else sessionForwardsByConn.set(forward.connId, [forward]);
  }

  const openTunnelMenu = (menu: NonNullable<typeof tunnelMenu>) => {
    setTunnelMenu(menu);
    setTunnelMenuOpen(true);
  };
  const closeTunnelMenu = () => setTunnelMenuOpen(false);
  const tunnelAddressItems = forwardAddressItems(
    tunnelMenu ? runningByTunnel.get(tunnelMenu.tunnel.id) : undefined,
    closeTunnelMenu,
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['forwards'] });
    void queryClient.invalidateQueries({ queryKey: ['connections'] });
    void queryClient.invalidateQueries({ queryKey: ['tunnels'] });
  };

  const startFlow = async (tunnel: TunnelRecord) => {
    setStarting((s) => ({ ...s, [tunnel.id]: 'Starting…' }));
    try {
      await startTunnel(tunnel, {
        ...dialPrompts(),
        onStatus: (message) => setStarting((s) => (tunnel.id in s ? { ...s, [tunnel.id]: message } : s)),
      });
      showToast('success', `Tunnel up — ${describeForward(tunnel)}`);
    } catch (err) {
      if (!(err instanceof DialError && err.cancelled)) showErrorToast(err);
    } finally {
      setStarting((s) => {
        const { [tunnel.id]: _done, ...rest } = s;
        return rest;
      });
      invalidate();
    }
  };

  const stop = useMutation({
    mutationFn: stopForward,
    onSuccess: invalidate,
    onError: showErrorToast,
  });

  const toggleSwitch = useMutation({
    mutationFn: ({ tunnel, option }: { tunnel: TunnelRecord; option: (typeof TUNNEL_SWITCHES)[number]['option'] }) =>
      saveTunnelOptions(tunnel, { [option]: !tunnel[option] }),
    onSuccess: invalidate,
    onError: showErrorToast,
  });

  const removeTunnel = useMutation({
    mutationFn: async (tunnel: TunnelRecord) => {
      const running = runningByTunnel.get(tunnel.id);
      if (running) await stopForward(running.id);
      await deleteTunnel(tunnel.id);
    },
    onSuccess: invalidate,
    onError: showErrorToast,
  });

  const saveAsTunnel = useMutation({
    mutationFn: async (forward: ForwardInfo) => {
      const conn = connections.find((c) => c.id === forward.connId);
      if (!conn) throw new Error('connection is gone');
      const record = await saveTunnel({
        target: conn.target,
        type: forward.type,
        bindPort: forward.bindPort,
        targetHost: forward.targetHost,
        targetPort: forward.targetPort,
      });
      await adoptForward(forward.id, record.id);
    },
    onSuccess: () => {
      showToast('success', 'Saved — the tunnel can now be started without a terminal.');
      invalidate();
    },
    onError: showErrorToast,
  });

  const adhocStart = useMutation({
    mutationFn: (input: { connId: string; rule: ConfigForward }) =>
      apiFetch('/api/forwards', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ connId: input.connId, ...input.rule }),
      }),
    onSuccess: () => {
      setAdhocConn(null);
      invalidate();
    },
    onError: showErrorToast,
  });

  const upsertHost = useUpsertHost(() => showToast('success', 'Saved to ssh config — starts with every connection.'));

  const bookmarkIntoConfig = (conn: ConnectionInfo, f: ForwardInfo) => {
    const entry = hostEntryFor(config?.hosts, conn);
    if (!entry) return;
    const rule: ConfigForward =
      f.type === 'dynamic'
        ? { type: f.type, bindPort: f.bindPort }
        : { type: f.type, bindPort: f.bindPort, targetHost: f.targetHost, targetPort: f.targetPort };
    upsertHost.mutate({
      aliases: entry.aliases,
      description: entry.description,
      file: entry.file,
      previousAlias: entry.alias,
      options: { ...entry.options, forwards: [...(entry.options.forwards ?? []), rule] },
    });
  };

  const onTunnelSaved = (record: TunnelRecord, start: boolean) => {
    invalidate();
    const running = runningByTunnel.get(record.id);
    if (!start) return;
    if (running) {
      // Save & restart: replace the live forward with the new definition.
      void stopForward(running.id)
        .catch(() => undefined)
        .then(() => startFlow(record));
    } else {
      void startFlow(record);
    }
  };

  return (
    <Box
      component="section"
      aria-label="Port forwarding"
      sx={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        bgcolor: 'sidebar',
      }}
    >
      {!connId && <PanelHeader icon={<SwapHorizOutlinedIcon />} title="Port forwarding">
        <Button
          size="small"
          variant="outlined"
          startIcon={<AddIcon />}
          onClick={() => setEditor({})}
          sx={{ mr: 0.5, py: '2px' }}
        >
          Tunnel
        </Button>
      </PanelHeader>}

      <Box sx={{ flex: 1, overflowY: 'auto', py: 1 }}>
        {!connId && <>
        <SectionLabel>Tunnels</SectionLabel>
        {tunnels.length === 0 && (
          <Typography variant="body2" color="textSecondary" sx={{ px: 1.5, pb: 1 }}>
            Saved tunnels start and stop port forwarding without opening a terminal — closing terminals never
            takes a running tunnel down.
          </Typography>
        )}
        {tunnels.map((tunnel) => {
          const running = runningByTunnel.get(tunnel.id);
          const busy = starting[tunnel.id];
          /** The server stopped trying: start it again, with prompts, or dismiss it. */
          const needsStart = running?.status === 'error';
          return (
            <Box
              key={tunnel.id}
              onContextMenu={(event) => {
                event.preventDefault();
                openTunnelMenu({ tunnel, position: { top: event.clientY, left: event.clientX } });
              }}
              sx={{ px: 1.5, py: 0.75, '&:hover .forward-row-menu': { opacity: 1 } }}
            >
              {/* The buttons share the first line only, so the addresses below have the whole width. */}
              <Stack direction="row" sx={{ alignItems: 'center', flexWrap: 'wrap', columnGap: 1 }}>
                <Box
                  sx={(theme) => ({
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    flexShrink: 0,
                    bgcolor: running
                      ? statusTextColor(
                          running.status === 'error'
                            ? 'error'
                            : running.status === 'active'
                              ? 'success'
                              : 'warning',
                        )(theme)
                      : theme.palette.text.disabled,
                  })}
                />
                <Stack direction="row" spacing={0.5} sx={{ flex: '1 1 80px', alignItems: 'center', minWidth: 0 }}>
                  <Typography variant="body2" sx={{ ...CLAMPED, WebkitLineClamp: 2, fontWeight: 600 }}>
                    {tunnel.name || tunnel.target}
                  </Typography>
                  {tunnel.autoStart ? (
                    <Tooltip title="Starts with Muxus">
                      <PowerSettingsNewIcon
                        aria-label="Starts with Muxus"
                        sx={{ fontSize: 13, color: 'text.secondary', flexShrink: 0 }}
                      />
                    </Tooltip>
                  ) : null}
                  {tunnel.autoReconnect ? (
                    <Tooltip title="Reconnects automatically">
                      <AutorenewIcon
                        aria-label="Reconnects automatically"
                        sx={{ fontSize: 14, color: 'text.secondary', flexShrink: 0 }}
                      />
                    </Tooltip>
                  ) : null}
                </Stack>
                <Box sx={{ display: 'flex', alignItems: 'center', ml: 'auto', my: '-4px' }}>
                  {busy ? (
                    <CircularProgress size={18} sx={{ mx: 0.75 }} />
                  ) : running && !needsStart ? (
                    <Tooltip
                      title={
                        running.status === 'starting'
                          ? 'Cancel start'
                          : running.status === 'reconnecting'
                            ? 'Stop reconnecting'
                            : 'Stop tunnel'
                      }
                    >
                      <IconButton size="small" aria-label={`Stop tunnel ${tunnel.name || tunnel.target}`} onClick={() => stop.mutate(running.id)}>
                        <StopIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  ) : (
                    <Tooltip
                      title={
                        tunnelUsesSystemOpenSsh(tunnel, config?.hosts ?? [])
                          ? `${SYSTEM_OPENSSH_UNAVAILABLE}: ${tunnel.target} uses it`
                          : needsStart
                            ? 'Start tunnel and sign in'
                            : `Start tunnel (via ${tunnel.target})`
                      }
                    >
                      <span>
                        <IconButton
                          size="small"
                          color="primary"
                          aria-label={`Start tunnel ${tunnel.name || tunnel.target}`}
                          disabled={anyStarting || tunnelUsesSystemOpenSsh(tunnel, config?.hosts ?? [])}
                          onClick={() => void startFlow(tunnel)}
                        >
                          <PlayArrowIcon fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                  )}
                  {needsStart ? (
                    <Tooltip title="Dismiss">
                      <IconButton
                        size="small"
                        aria-label={`Dismiss tunnel error ${tunnel.name || tunnel.target}`}
                        onClick={() => stop.mutate(running.id)}
                      >
                        <CloseIcon sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Tooltip>
                  ) : null}
                  <ForwardMenuButton
                    label={`Options for tunnel ${tunnel.name || tunnel.target}`}
                    onOpen={(anchor) => openTunnelMenu({ tunnel, anchor })}
                  />
                </Box>
              </Stack>
              <Box sx={{ pl: 2 }}>
                <Typography variant="caption" color="textSecondary" sx={{ display: 'block', ...RULE_TEXT }}>
                  {busy ?? (
                    <>
                      <ForwardSource rule={running?.status === 'active' ? running : tunnel} active={running?.status === 'active'} />{' '}
                      <ForwardTarget rule={running?.status === 'active' ? running : tunnel} />
                    </>
                  )}
                </Typography>
                <Typography variant="caption" color="textDisabled" sx={{ display: 'block', fontSize: 11, overflowWrap: 'anywhere' }}>
                  {describeTunnelConnection(tunnel)}
                </Typography>
                {running?.status === 'starting' && (
                  <Typography variant="caption" color="textSecondary" sx={{ display: 'block' }} noWrap>
                    Starting…
                  </Typography>
                )}
                {running?.status === 'reconnecting' && (
                  <Tooltip title={running.error ?? ''} disableInteractive={false}>
                    <Typography
                      variant="caption"
                      sx={(theme) => ({ color: statusTextColor('warning')(theme), ...CLAMPED })}
                    >
                      Reconnecting{running.error ? ` — ${running.error}` : '…'}
                    </Typography>
                  </Tooltip>
                )}
                {running?.status === 'error' && running.error && (
                  <Tooltip title={running.error} disableInteractive={false}>
                    <Typography variant="caption" sx={{ color: 'error.main', ...CLAMPED }}>
                      {running.error}
                    </Typography>
                  </Tooltip>
                )}
              </Box>
            </Box>
          );
        })}

        <Divider sx={{ my: 1 }} />
        <SectionLabel>Connections</SectionLabel>
        </>}
        {connections.length === 0 && (
          <Typography variant="body2" color="textSecondary" sx={{ px: 1.5, pb: 1 }}>
            No live SSH connections. Forwards on open sessions appear here.
          </Typography>
        )}
        {connections.map((conn) => (
          <ConnectionGroup
            key={conn.id}
            conn={conn}
            forwards={sessionForwardsByConn.get(conn.id) ?? EMPTY_FORWARDS}
            hasHostEntry={!!hostEntryFor(config?.hosts, conn)}
            onAdd={() => setAdhocConn(conn)}
            onStop={(id) => stop.mutate(id)}
            onSaveAsTunnel={(f) => saveAsTunnel.mutate(f)}
            savePending={saveAsTunnel.isPending}
            onBookmark={(f) => bookmarkIntoConfig(conn, f)}
          />
        ))}
      </Box>

      <Menu
        open={tunnelMenuOpen}
        anchorEl={tunnelMenu?.anchor}
        anchorReference={tunnelMenu?.position ? 'anchorPosition' : 'anchorEl'}
        anchorPosition={tunnelMenu?.position}
        onClose={closeTunnelMenu}
      >
        {tunnelAddressItems}
        {tunnelAddressItems.length > 0 && <Divider />}
        {TUNNEL_SWITCHES.map(({ option, label }) => (
          <MenuItem
            key={option}
            role="menuitemcheckbox"
            aria-checked={!!tunnelMenu?.tunnel[option]}
            onClick={() => {
              if (tunnelMenu) toggleSwitch.mutate({ tunnel: tunnelMenu.tunnel, option });
              closeTunnelMenu();
            }}
          >
            <ListItemIcon>
              {tunnelMenu?.tunnel[option] ? (
                <CheckBoxIcon fontSize="small" color="primary" />
              ) : (
                <CheckBoxOutlineBlankIcon fontSize="small" />
              )}
            </ListItemIcon>
            <ListItemText>{label}</ListItemText>
          </MenuItem>
        ))}
        <Divider />
        <MenuItem
          onClick={() => {
            if (tunnelMenu) setEditor({ tunnel: tunnelMenu.tunnel });
            closeTunnelMenu();
          }}
        >
          <ListItemIcon>
            <EditOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Edit tunnel…
        </MenuItem>
        <MenuItem
          onClick={() => {
            const target = tunnelMenu?.tunnel;
            closeTunnelMenu();
            if (!target) return;
            void confirmAction({
              title: `Delete tunnel “${target.name || target.target}”?`,
              description: runningByTunnel.has(target.id)
                ? `${describeForward(target)} is running — deleting the tunnel stops it and drops anything using the forwarded port.`
                : 'The saved forwarding rule is removed. This cannot be undone.',
              confirmLabel: 'Delete',
              destructive: true,
            }).then((confirmed) => {
              if (confirmed) removeTunnel.mutate(target);
            });
          }}
          sx={{ color: 'error.main' }}
        >
          <ListItemIcon sx={{ color: 'error.main' }}>
            <DeleteOutlineIcon fontSize="small" />
          </ListItemIcon>
          Delete tunnel…
        </MenuItem>
      </Menu>

      <TunnelEditorDialog state={editor} onClose={() => setEditor(null)} onSaved={onTunnelSaved} />

      {adhocConn && (
        <SessionForwardDialog
          target={adhocConn.target}
          busy={adhocStart.isPending}
          onClose={() => setAdhocConn(null)}
          onStart={(rule) => adhocStart.mutate({ connId: adhocConn.id, rule })}
        />
      )}
    </Box>
  );
}

function SessionForwardDialog({
  target,
  busy,
  onClose,
  onStart,
}: {
  target: string;
  busy: boolean;
  onClose: () => void;
  onStart: (rule: ConfigForward) => void;
}) {
  const { content, fields, rule, reportErrors } = useForwardRule();
  const formId = useId();
  return (
    <ForwardDialog
      title={`Forward on ${target}`}
      description="Stops when this session ends. Save it as a tunnel to keep it."
      contentRef={content}
      onClose={onClose}
      actions={
        <Button
          type="submit"
          form={formId}
          variant="contained"
          disableElevation
          startIcon={<PlayArrowIcon />}
          disabled={busy}
          sx={{ px: 2, py: 0.875 }}
        >
          Start
        </Button>
      }
    >
      <Box
        component="form"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (!rule) return reportErrors();
          onStart(rule);
        }}
      >
        <ForwardRuleForm {...fields} server={target} focusFirst />
      </Box>
    </ForwardDialog>
  );
}

function hostEntryFor(hosts: SshHostEntry[] | undefined, conn: ConnectionInfo): SshHostEntry | undefined {
  if (!conn.metadataAlias) return undefined;
  return hosts?.find((h) => h.aliases.includes(conn.metadataAlias!));
}

function describeTunnelConnection(tunnel: TunnelRecord): string {
  if (tunnel.sshOptions === undefined) return `SSH config · ${tunnel.target}`;
  const options = tunnel.sshOptions;
  const endpoint = `${options.user ? `${options.user}@` : ''}${tunnel.target}${options.port ? `:${options.port}` : ''}`;
  const route = options.proxyJump?.length
    ? `${options.proxyJump.length} jump${options.proxyJump.length === 1 ? '' : 's'}`
    : 'direct';
  const auth = options.passwordOnly
    ? 'password'
    : options.identityFiles?.length
      ? `${options.identityFiles.length} key${options.identityFiles.length === 1 ? '' : 's'}`
      : 'agent / defaults';
  return `${endpoint} · ${route} · ${auth}`;
}

/** What a forward listens on. The address of a running one opens it in the browser. */
function ForwardSource({ rule, active }: { rule: ConfigForward; active: boolean }) {
  const [source] = describeForward(rule).split(' → ');
  const url = active ? forwardUrl(rule) : undefined;
  return (
    <>
      <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
        {FORWARD_FLAG[rule.type]}{' '}
        {url && (
          <Tooltip title={`Open ${url}`}>
            <Link
              href={url}
              target="_blank"
              rel="noopener"
              color="inherit"
              underline="always"
              sx={{
                textUnderlineOffset: '2px',
                textDecorationColor: 'color-mix(in srgb, currentColor 45%, transparent)',
                '&:hover': { textDecorationColor: 'currentColor' },
              }}
            >
              {source}
            </Link>
          </Tooltip>
        )}
      </Box>
      {url ? null : source}
    </>
  );
}

/** Where it leads. That stays in one piece unless it is wider than the line, and its port always does. */
function ForwardTarget({ rule }: { rule: ConfigForward }) {
  const [, target] = describeForward(rule).split(' → ');
  if (!target) return null;
  const port = target.lastIndexOf(':');
  return (
    <Box component="span" sx={{ display: 'inline-block', maxWidth: '100%' }}>
      {`→\u00a0${target.slice(0, port)}`}
      <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{target.slice(port)}</Box>
    </Box>
  );
}

/** What a forward that is up offers at the address it listens on. Nothing answers there while it is not. */
function forwardAddressItems(forward: ForwardInfo | undefined, close: () => void): ReactNode[] {
  if (forward?.status !== 'active') return [];
  const url = forwardUrl(forward);
  const address = forwardAddress(forward);
  return [
    ...(url
      ? [
          <MenuItem
            key="open"
            onClick={() => {
              close();
              window.open(url, '_blank', 'noopener');
            }}
          >
            <ListItemIcon>
              <OpenInBrowserOutlinedIcon fontSize="small" />
            </ListItemIcon>
            Open in browser
          </MenuItem>,
        ]
      : []),
    <MenuItem
      key="copy"
      onClick={() => {
        close();
        void copyToClipboard(address).then((ok) => {
          if (ok) showToast('success', `Copied "${address}"`);
        });
      }}
    >
      <ListItemIcon>
        <ContentCopyIcon fontSize="small" />
      </ListItemIcon>
      Copy address
    </MenuItem>,
  ];
}

function ForwardMenuButton({ label, onOpen }: { label: string; onOpen: (anchor: HTMLElement) => void }) {
  return (
    <IconButton
      className="forward-row-menu"
      size="small"
      aria-label={label}
      sx={{ opacity: { xs: 1, md: 0 }, transition: 'opacity 120ms', '&.Mui-focusVisible': { opacity: 1 } }}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <MoreVertIcon sx={{ fontSize: 16 }} />
    </IconButton>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Typography
      sx={{
        px: 1.5,
        pb: 0.5,
        // The sidebar's own label type, a size down: said, not shouted.
        fontSize: 12,
        fontWeight: 550,
        letterSpacing: -0.1,
        color: 'text.secondary',
      }}
    >
      {children}
    </Typography>
  );
}

function ConnectionGroup({
  conn,
  forwards,
  hasHostEntry,
  onAdd,
  onStop,
  onSaveAsTunnel,
  savePending,
  onBookmark,
}: {
  conn: ConnectionInfo;
  forwards: ForwardInfo[];
  hasHostEntry: boolean;
  onAdd: () => void;
  onStop: (id: string) => void;
  onSaveAsTunnel: (f: ForwardInfo) => void;
  savePending: boolean;
  onBookmark: (f: ForwardInfo) => void;
}) {
  const [menu, setMenu] = useState<{ forward: ForwardInfo; top: number; left: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const openMenu = (forward: ForwardInfo, left: number, top: number) => {
    setMenu({ forward, left, top });
    setMenuOpen(true);
  };
  return (
    <Box sx={{ pb: 0.5, containerType: 'inline-size' }}>
      <Stack direction="row" spacing={0.75} sx={{ px: 1.5, alignItems: 'center' }}>
        <Box sx={(theme) => ({ width: 7, height: 7, borderRadius: '50%', bgcolor: statusTextColor('success')(theme), flexShrink: 0 })} />
        <Typography variant="body2" noWrap sx={{ fontWeight: 600, flex: 1, minWidth: 0 }}>
          {conn.target}
          <Typography component="span" variant="caption" color="textSecondary" sx={{ ml: 0.75 }}>
            {conn.user}@{conn.host}
            {conn.port !== 22 ? `:${conn.port}` : ''}
          </Typography>
        </Typography>
        <Tooltip title="Start a forward on this connection">
          <IconButton size="small" aria-label={`Add forward on ${conn.target}`} onClick={onAdd}>
            <AddIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      </Stack>
      {forwards.map((f) => (
        <Stack
          key={f.id}
          direction="row"
          onContextMenu={(event: MouseEvent) => {
            if (f.status !== 'active') return;
            event.preventDefault();
            openMenu(f, event.clientX, event.clientY);
          }}
          sx={{
            pl: 3,
            pr: 1.5,
            py: 0.25,
            alignItems: 'center',
            flexWrap: 'wrap',
            columnGap: 0.75,
            '&:hover .forward-row-menu': { opacity: 1 },
          }}
        >
          {/* As wide as an address with a long port: where even that has no room, the buttons go below. */}
          <Typography variant="caption" sx={{ ...RULE_TEXT, flex: '1 1 120px', minWidth: 0, [BESIDE_RULE]: { flex: '0 1 auto' } }}>
            <ForwardSource rule={f} active={f.status === 'active'} />
          </Typography>
          {/* In the sidebar it has a line of its own, below the buttons. */}
          {f.type !== 'dynamic' || f.error ? (
            <Typography
              variant="caption"
              sx={{
                ...RULE_TEXT, flex: '1 1 100%', minWidth: 0,
                [BESIDE_ADDRESS]: { order: 1 }, [BESIDE_RULE]: { flex: '1 1 0' },
              }}
            >
              <ForwardTarget rule={f} />
              {f.error ? (
                <Box component="span" sx={{ color: 'error.main' }}>{` — ${f.error}`}</Box>
              ) : null}
            </Typography>
          ) : null}
          <Box sx={{ display: 'flex', alignItems: 'center', ml: 'auto' }}>
            {f.origin === 'config' ? (
              <Tooltip title="Declared in ssh config — starts and stops with this terminal">
                <Chip size="small" label="config" variant="outlined" sx={{ height: 18, fontSize: 10 }} />
              </Tooltip>
            ) : (
              <>
                <Tooltip title="Save as tunnel — start it later without a terminal">
                  <span>
                    <IconButton size="small" aria-label="Save forward as tunnel" disabled={savePending} onClick={() => onSaveAsTunnel(f)}>
                      <SaveOutlinedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </span>
                </Tooltip>
                {hasHostEntry && (
                  <Tooltip title={`Save to ${conn.metadataAlias}'s ssh config — starts on every connect`}>
                    <IconButton size="small" aria-label="Save forward to ssh config" onClick={() => onBookmark(f)}>
                      <BookmarkAddOutlinedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                )}
              </>
            )}
            <Tooltip title={f.origin === 'config' ? 'Stop for this session (the config rule stays)' : 'Stop forward'}>
              <IconButton size="small" aria-label="Stop forward" onClick={() => onStop(f.id)}>
                <StopIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
            {f.status === 'active' && (
              <ForwardMenuButton
                label={`Options for forward ${describeForward(f)}`}
                onOpen={(button) => {
                  const { left, bottom } = button.getBoundingClientRect();
                  openMenu(f, left, bottom);
                }}
              />
            )}
          </Box>
        </Stack>
      ))}
      {forwards.length === 0 && (
        <Typography variant="caption" color="textSecondary" sx={{ pl: 3, display: 'block' }}>
          No forwards.
        </Typography>
      )}
      <Menu open={menuOpen} anchorReference="anchorPosition" anchorPosition={menu ?? undefined} onClose={() => setMenuOpen(false)}>
        {forwardAddressItems(menu?.forward, () => setMenuOpen(false))}
      </Menu>
    </Box>
  );
}
