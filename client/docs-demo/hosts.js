// The same invented hosts and files used by the screenshot sandbox.
import { DEMO_HOSTS, DEMO_ICONS, REMOTE_TREE } from '../../hack/demo-hosts.mjs';

export const configPath = '/home/ops/.ssh/config';
export const hosts = new Map();
/** The release each web server runs. ./deploy.sh changes it. */
export const releases = new Map();

// Two more web servers than the screenshots have, so a launched folder fills a grid.
const web = DEMO_HOSTS.find(host => host.alias === 'web-02');
const more = ['web-03', 'web-04'].map(alias => ({ ...web, alias, hostname: alias + '.prod.internal' }));

for (const { alias, hostname, user, folder, color, jump } of [...DEMO_HOSTS, ...more]) {
  const options = { hostname, user, port: 22, proxyJump: jump ? [jump] : [], identityFiles: ['~/.ssh/id_ed25519'] };
  hosts.set(alias, {
    alias, aliases: [alias], file: configPath, options,
    resolved: {
      ...options, certificateFiles: [], identitiesOnly: false, forwardAgent: false, forwards: [], passwordOnly: false,
    },
    metadata: { profileId: alias, group: folder, color, icon: DEMO_ICONS[alias] ?? (alias.startsWith('web-') ? 'debian' : 'switch'), connectCount: 0 },
  });
}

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
  } : name.startsWith('web-') ? webTree(name) : {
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
