// The same invented hosts and files used by the screenshot sandbox.
import { DEMO_HOSTS, DEMO_ICONS, REMOTE_TREE } from '../../hack/demo-hosts.mjs';

export const configPath = '/home/ops/.ssh/config';
export const hosts = new Map();
/** The release each web server runs. ./deploy.sh changes it. */
export const releases = new Map();

/** The host the tour adds, as a visitor would. The other three are there from the start. */
export const ADDED = { alias: 'web-04', hostname: '10.20.0.14', user: 'deploy', folder: 'Production/Web', color: '#3b82f6' };

export function addHost({ alias, hostname, user, folder, color, jump, ...more }) {
  const options = {
    port: 22, identityFiles: ['~/.ssh/id_ed25519'], proxyJump: jump ? [jump] : [], ...more, hostname: hostname ?? alias, user: user ?? 'ops',
  };
  const host = {
    alias, aliases: [alias], file: configPath, options,
    resolved: {
      certificateFiles: [], identitiesOnly: false, forwardAgent: false, forwards: [], passwordOnly: false, ...options,
    },
    metadata: {
      profileId: alias, group: folder, color, connectCount: 0,
      icon: DEMO_ICONS[alias] ?? (alias.startsWith('web-') ? 'debian' : alias.startsWith('lab-') ? 'switch' : undefined),
    },
  };
  hosts.set(alias, host);
  return host;
}

const web = DEMO_HOSTS.find(host => host.alias === 'web-02');
for (const host of [...DEMO_HOSTS, { ...web, alias: 'web-03', hostname: 'web-03.prod.internal' }]) addHost(host);

const samples = new Set(hosts.keys());
/** The host added last in this demo. */
export const addedHost = () => [...hosts.keys()].findLast(alias => !samples.has(alias));
/** Whatever is added here, under any name, is one more web server. */
export const isWeb = name => name.startsWith('web-') || !samples.has(name) && hosts.has(name);

// The web servers share one tree, which names the image their containers run.
function webTree(name) {
  const text = JSON.stringify(REMOTE_TREE['web-01'])
    .replaceAll('web-01', name)
    .replace('ghcr.io/acme/edge:2.8.1', 'registry.internal/edge:2.14.1');
  return JSON.parse(text);
}

// Each host has one file tree shared by its terminals and file browsers.
// A container's is named after both: web-01/edge.
const volumes = new Map();
export function volume(name) {
  if (volumes.has(name)) return volumes.get(name);
  const container = name.includes('/');
  const user = container ? 'root' : hosts.get(name)?.resolved.user ?? 'ops';
  const home = container ? '/app' : '/home/' + user;
  const files = new Map();
  function add(path, value) {
    const dir = typeof value !== 'string';
    const entry = {
      path, name: path.split('/').pop(), type: dir ? 'dir' : 'file', mtimeMs: Date.now(),
      mode: dir || path.endsWith('.sh') ? 0o755 : 0o644, owner: user, group: user,
    };
    if (dir) {
      files.set(path, entry);
      for (const [file, content] of Object.entries(value)) add(path + '/' + file, content);
    } else {
      files.set(path, { ...entry, content: value, size: new TextEncoder().encode(value).length });
    }
  }
  const tree = container ? {
    'edge.env': 'LOG_LEVEL=info\nTIMEOUT=5s\n',
    logs: { 'access.log': '10.20.0.3  GET /healthz  200  2ms\n' },
  } : isWeb(name) ? webTree(name) : {
    'README.md': '# ' + name + '\n\nUse the file browser to edit this file, then run cat README.md.\n',
    conf: { 'app.conf': 'host = ' + name + '\nlog_level = info\n' },
    logs: { 'access.log': '09:42:02  GET /health  200  17ms\n09:43:02  GET /health  200  14ms\n' },
  };
  add('', container ? { app: tree } : { home: { [user]: tree } });
  // Resolve paths within the sample tree, including "cd .." and "~".
  function resolve(path, cwd = home) {
    const parts = [];
    path = path.replace(/^~(?=\/|$)/, home);
    for (const item of (path.startsWith('/') ? path : cwd + '/' + path).split('/')) {
      if (item === '..') parts.pop();
      else if (item && item !== '.') parts.push(item);
    }
    return '/' + parts.join('/');
  }
  const get = path => files.get(path === '/' ? '' : path);
  const list = path => [...files.values()].filter(entry => entry.path && resolve('..', entry.path) === path);
  const fs = { get, list, add, resolve, user, home };
  volumes.set(name, fs);
  return fs;
}
