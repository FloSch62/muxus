/**
 * The cast. Everything a screenshot shows is invented here — aliases,
 * usernames, folders and the prompts inside the terminals.
 */
export const DEMO_HOSTS = [
  { alias: 'web-01', hostname: 'web-01.prod.internal', user: 'deploy', prompt: 'web-01', folder: 'Production/Web', color: '#3b82f6' },
  { alias: 'web-02', hostname: 'web-02.prod.internal', user: 'deploy', prompt: 'web-02', folder: 'Production/Web', color: '#3b82f6' },
  { alias: 'cache-01', hostname: 'cache-01.prod.internal', user: 'deploy', prompt: 'cache-01', folder: 'Production', color: '#3b82f6' },
  { alias: 'bastion', hostname: 'bastion.example.net', user: 'jump', prompt: 'bastion', folder: 'Production', color: '#ef4444', auth: 'keyboard-interactive' },
  { alias: 'db-01', hostname: 'db-01.prod.internal', user: 'postgres', prompt: 'db-01', folder: 'Production/Data', jump: 'bastion' },
  { alias: 'build-01', hostname: 'build-01.lab.internal', user: 'ci', prompt: 'build-01', folder: 'Lab', color: '#22c55e' },
  { alias: 'lab-leaf-01', hostname: 'leaf-01.lab.internal', user: 'admin', prompt: 'leaf-01', folder: 'Lab/Fabric', color: '#a855f7' },
  { alias: 'lab-spine-01', hostname: 'spine-01.lab.internal', user: 'admin', prompt: 'spine-01', folder: 'Lab/Fabric', color: '#a855f7' },
];

/** Hosts that only ever exist on screen — never dialled, so they can look real. */
export const SHOWCASE_HOSTS = [
  {
    alias: 'db-primary',
    displayName: 'db-primary (eu-central)',
    folder: 'Production/Data',
    lines: [
      '    HostName db-primary.prod.internal',
      '    User postgres',
      '    Port 22',
      '    IdentityFile ~/.ssh/id_prod_ed25519',
      '    ProxyJump bastion',
      '    LocalForward 15432 127.0.0.1:5432',
      '    ForwardAgent yes',
      '    ServerAliveInterval 30',
    ],
  },
];

export const REMOTE_TREE = {
  'web-01': {
    'docker-compose.yml': `services:
  edge:
    image: ghcr.io/acme/edge:2.8.1
    restart: unless-stopped
    ports:
      - "80:8080"
    environment:
      LOG_LEVEL: info
      UPSTREAM: http://cache-01:6379
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:8080/healthz"]
      interval: 10s
`,
    'deploy.sh': `#!/usr/bin/env bash
set -euo pipefail

RELEASE="\${1:-latest}"
echo "==> pulling edge:\${RELEASE}"
docker compose pull edge
echo "==> restarting"
docker compose up -d --no-deps edge
docker compose ps
`,
    'README.md': `# web-01

Front-end node behind the load balancer.

- \`deploy.sh <tag>\` rolls a new edge release
- \`docker compose logs -f edge\` tails the access log
- metrics: http://web-01:9100/metrics
`,
    conf: {
      'nginx.conf': `worker_processes auto;

events { worker_connections 4096; }

http {
    access_log /var/log/nginx/access.log combined;
    sendfile on;

    upstream edge {
        server 127.0.0.1:8080 max_fails=3 fail_timeout=15s;
    }

    server {
        listen 80;
        server_name web-01;

        location / {
            proxy_pass http://edge;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        }
    }
}
`,
      'edge.env': 'LOG_LEVEL=info\nUPSTREAM=http://cache-01:6379\nTIMEOUT=5s\n',
    },
    logs: {
      'access.log': Array.from(
        { length: 40 },
        (_, i) => `10.20.${i % 5}.${i + 3} - - [12/Mar/2026:09:${String(i % 60).padStart(2, '0')}:11] "GET /healthz HTTP/1.1" 200 12`,
      ).join('\n'),
      'error.log': 'no errors in the last 24h\n',
    },
    backups: {},
  },
};

/** Host icons, so the sidebar shows a few besides the connection kind's own. */
export const DEMO_ICONS = {
  'web-01': 'debian',
  'web-02': 'debian',
  'cache-01': 'ubuntu',
  bastion: 'bastion',
  'db-01': 'database',
  'db-primary': 'database',
  'build-01': 'ubuntu',
  'core-switch (console)': 'switch',
  'win-build': 'windows',
};
