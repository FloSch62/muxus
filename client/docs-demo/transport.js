// Installed only by the standalone docs entry. The browser never calls an API,
// dials a host, or reads or writes the visitor's saved Muxus preferences.
import { version } from '../package.json';
import { PORTS, sampleFor, WEB_CONTAINERS } from '../../hack/capture-fakes.mjs';
import { configPath, hosts, releases, volume } from './hosts.js';
import { shell } from './shell.js';

for (const key of ['localStorage', 'sessionStorage']) {
  const values = new Map();
  Object.defineProperty(window, key, { value: {
    getItem: name => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, String(value)),
    removeItem: name => values.delete(name),
  } });
}

const pane = target => ({
  type: 'pane', id: target, activeTabId: target,
  tabs: [{ kind: 'terminal', id: target, title: target, profile: { kind: 'ssh', target }, offerReconnect: true }],
});
const now = new Date().toISOString();
const initial = {
  id: 'ops', name: 'Operations', isLocked: false, isStartup: false, createdAt: now, updatedAt: now,
  multiExecGroups: [],
  layout: {
    version: 1, activePaneId: 'web-01',
    root: innerWidth < 1040 ? pane('web-01') : {
      id: 'split', type: 'split', direction: 'horizontal', ratio: 0.48,
      children: [pane('web-01'), pane('build-01')],
    },
  },
};
const workspaces = new Map([[initial.id, initial]]);
const sessions = new Set();
const connections = () => [...new Set([...sessions].map(s => s.name))].map(id => ({
  id, target: id, host: hosts.get(id).resolved.hostname, port: 22,
  user: hosts.get(id).resolved.user, metadataAlias: id, sftpAvailable: true,
}));

const responses = {
  '/api/app/info': { name: 'Muxus', version, platform: 'linux', homeDir: '/home/ops', defaultShell: '/bin/bash', sshAlgorithms: {} },
  '/api/app/update-check': { currentVersion: version, updateAvailable: false },
  '/api/ssh/config': { path: configPath, files: [configPath], hosts: [...hosts.values()] },
  '/api/ssh/keys': { keys: [], agentKeys: [], agentAvailable: false },
  '/api/profiles': { profiles: [] },
  '/api/folders/settings': { folders: [] },
  '/api/shared-sessions': { sources: [] },
  '/api/forwards': { forwards: [] },
  '/api/tunnels': { tunnels: [] },
  '/api/serial/ports': { ports: [] },
  '/api/logs/settings': { debugEnabled: false },
  '/api/x11': { source: 'none', enabled: false, forwardByDefault: false, clipboard: false, defaults: {} },
  '/api/session-history': { sessions: [] },
  '/api/session-history/policy': {
    profileKey: '', enabled: false, captureInput: false, maxPartBytes: 5 * 1024 * 1024, maxParts: 10, logToFile: false, overridden: false,
  },
  '/api/password-vault': { configured: false, locked: false, credentials: [], secrets: [], credentialCount: 0 },
  '/api/workspaces/latest': { workspace: initial },
  '/api/workspaces/startup': { workspace: null },
};

const json = data => Response.json(data);
const error = message => Response.json({ message }, { status: 404 });

function fileRequest(name, action, method, params, body) {
  const fs = volume(name);
  const path = fs.resolve(params.get('path') ?? body?.path ?? '.');
  const file = fs.get(path);
  if (action === 'mkdir') {
    fs.add(path, {});
    return json({ ok: true });
  }
  if (action === 'file' && method === 'PUT' && typeof body?.content === 'string') {
    fs.add(path, body.content);
    return json({ ok: true, ...fs.get(path) });
  }
  if (!file) return error('No such file in this demo.');
  if (action === 'list') return json({ path, entries: fs.list(path) });
  if (action === 'file') return json(file);
  if (action === 'download') return new Response(file.content);
}

window.fetch = async (input, { method = 'GET', body } = {}) => {
  const { pathname: path, searchParams } = new URL(input, location.href);
  if (Object.hasOwn(responses, path) && (method === 'GET' || path === '/api/logs/settings')) {
    return json(responses[path]);
  }
  if (path === '/api/connections') return json({ connections: connections() });
  const [, , section, id, action] = path.split('/');
  const data = typeof body === 'string' ? JSON.parse(body) : undefined;
  if (section === 'workspaces') {
    if (!id && method === 'GET') return json({ workspaces: [...workspaces.values()] });
    if (!id && method === 'PUT') {
      const key = data.id ?? crypto.randomUUID();
      const saved = { ...initial, ...workspaces.get(key), ...data, id: key, updatedAt: new Date().toISOString() };
      workspaces.set(key, saved);
      return json(saved);
    }
    const current = workspaces.get(id);
    if (current && (!action || action === 'open')) {
      if (method === 'DELETE') workspaces.delete(id);
      if (method === 'PATCH') Object.assign(current, data);
      return json(current);
    }
  }
  if (section === 'sftp' || section === 'local-files') {
    const local = section === 'local-files';
    const result = fileRequest(local ? 'local' : id, local ? id : action, method, searchParams, data);
    if (result) return result;
  }
  const name = id === 'local' ? id : action;
  if (section === 'host-stats') return json({ status: 'ok', sampledAt: Date.now(), sample: sampleFor(name) });
  if (section === 'environments' && method === 'GET') {
    if (path.endsWith('/ports')) return json({ status: 'ok', tool: 'ss', ports: PORTS[name] ?? [] });
    if (path.endsWith('/sessions')) return json({ rex: {}, tmux: {} });
    return json(name?.startsWith('web-') ? containersOf(name)
      : { status: 'ok', sampledAt: Date.now(), environments: [], problems: [] });
  }
  return error('This action needs the desktop app. The demo only uses sample data.');
};

/** What a web server runs, with the release ./deploy.sh put there. */
function containersOf(name) {
  const reading = WEB_CONTAINERS(name);
  const deployed = releases.get(name);
  if (deployed) {
    const edge = reading.environments[0].containers.find(container => container.name === 'edge');
    edge.image = 'registry.internal/edge:' + deployed.release;
    edge.status = 'Up ' + Math.max(1, Math.round((Date.now() - deployed.at) / 1000)) + ' seconds';
  }
  return reading;
}

const encoder = new TextEncoder();
const welcome = new Map([
  ['web-01', 'status\rll\r'],
  ['build-01', 'kitten icat synthwave.png\r'],
]);

// Respond to the same control and binary frames as the browser client's server.
window.WebSocket = class DemoSocket extends EventTarget {
  static OPEN = 1;
  readyState = 0;
  decoder = new TextDecoder();
  size = {};

  constructor(url) {
    super();
    this.path = new URL(url).pathname;
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.();
    });
  }

  message(data) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(data) });
  }

  send(frame) {
    if (typeof frame !== 'string') {
      this.shell?.type(this.decoder.decode(frame, { stream: true }));
      return;
    }
    const { op, profile, cols, rows, intervalMs } = JSON.parse(frame);
    if (op === 'watch' && this.path === '/ws/host-monitor') {
      const refresh = () => {
        const rows = [{ id: 'local', kind: 'local', connIds: [] },
          ...connections().map(c => ({ ...c, kind: 'ssh', connIds: [c.id] }))];
        this.message({ op: 'hosts', hosts: rows });
        // The first reading comes with the one before it, so rates show at once.
        for (const age of first ? [2000, 0] : [0]) {
          const sampledAt = Date.now() - age;
          for (const { id } of rows) this.message({
            op: 'sample', id, sample: sampleFor(id, sampledAt), sampledAt,
            latencyMs: id === 'local' ? 0 : 9 + [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) * 7 % 23,
          });
        }
        first = false;
      };
      let first = true;
      clearInterval(this.timer);
      refresh();
      this.timer = setInterval(refresh, intervalMs);
      return;
    }
    if (cols && rows) Object.assign(this.size, { cols, rows });
    if (op === 'resize') return;
    if (this.path !== '/ws/terminal') return this.finish('This feature needs the desktop app.');
    if (op !== 'connect' && op !== 'dial') return;
    this.name = profile.kind === 'local' ? 'local' : profile.target;
    if (this.name !== 'local' && !hosts.has(this.name)) {
      return this.finish('Choose a sample host from Hosts. The demo cannot connect to other hosts.');
    }
    if (this.name !== 'local') sessions.add(this);
    this.message({ op: 'session', terminalId: crypto.randomUUID() });
    this.message({ op: 'ready', connId: this.name, sftpAvailable: true });
    if (op === 'dial') return;
    const write = text => {
      if (this.readyState === 1) this.onmessage?.({ data: encoder.encode(text).buffer });
    };
    const { kind, container } = profile.environment ?? {};
    this.shell = shell(container ? this.name + '/' + container : this.name, this.size, write, () => this.finish());
    if (kind === 'container-logs') this.shell.type('tail -f logs/access.log\r');
    else if (!container && welcome.has(this.name)) {
      this.shell.type(welcome.get(this.name));
      welcome.delete(this.name);
    }
  }

  finish(message) {
    this.message({ op: 'exit', code: message ? 1 : 0, message });
    this.close();
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    sessions.delete(this);
    clearInterval(this.timer);
    this.shell?.dispose();
    queueMicrotask(() => this.onclose?.({ code: 1000, wasClean: true }));
  }
};
