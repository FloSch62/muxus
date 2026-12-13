// Pin another srpls release: node hack/srpls-pin.mjs 0.1.9
//
// Reads the release's checksum file and the digests GitHub keeps for each
// asset, refuses to go on unless both agree, and writes the version and the
// digests of the program files into server/src/sr-language/release.ts.
// Muxus downloads the new release in place of the old one for whoever has
// set up checking, and then deletes the old one.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY = 'srl-labs/srpls';
const PROGRAMS = [
  'srpls-darwin-amd64',
  'srpls-darwin-arm64',
  'srpls-linux-amd64',
  'srpls-linux-arm64',
  'srpls-windows-amd64.exe',
  'srpls-windows-arm64.exe',
];
const RELEASE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/src/sr-language/release.ts');

const version = process.argv[2]?.replace(/^v/, '');
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('usage: node hack/srpls-pin.mjs <version>, such as 0.1.9');
  process.exit(2);
}

async function get(url, accept) {
  const response = await fetch(url, { headers: { Accept: accept, 'User-Agent': 'muxus-srpls-pin' } });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

const release = await (await get(`https://api.github.com/repos/${REPOSITORY}/releases/tags/v${version}`, 'application/vnd.github+json')).json();
const checksumAsset = release.assets.find((asset) => asset.name === `srpls_${version}_checksums.txt`);
if (!checksumAsset) throw new Error(`v${version} has no checksum file`);
const listed = new Map(
  (await (await get(checksumAsset.browser_download_url, 'text/plain')).text())
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length === 2)
    .map(([digest, name]) => [name, digest.toLowerCase()]),
);

const digests = {};
for (const name of PROGRAMS) {
  const asset = release.assets.find((entry) => entry.name === name);
  if (!asset) throw new Error(`v${version} has no ${name}`);
  const fromFile = listed.get(name);
  const fromGitHub = asset.digest?.replace(/^sha256:/, '').toLowerCase();
  if (!fromFile) throw new Error(`${name} is missing from the checksum file`);
  if (fromGitHub && fromGitHub !== fromFile) throw new Error(`${name}: checksum file says ${fromFile}, GitHub says ${fromGitHub}`);
  digests[name] = fromFile;
}

const source = readFileSync(RELEASE_FILE, 'utf8');
const table = `const SRPLS_SHA256: Readonly<Record<string, string>> = {\n${PROGRAMS.map((name) => `  '${name}': '${digests[name]}',`).join('\n')}\n};`;
const updated = source
  .replace(/export const SRPLS_VERSION = '[^']*';/, `export const SRPLS_VERSION = '${version}';`)
  .replace(/const SRPLS_SHA256: Readonly<Record<string, string>> = \{[^}]*\};/, table);
if (updated === source) {
  console.log(`release.ts already pins srpls ${version}`);
} else {
  writeFileSync(RELEASE_FILE, updated);
  console.log(`release.ts now pins srpls ${version}`);
  console.log('Whoever set up checking gets it the next time an SR config opens; the release before it is then deleted.');
  console.log('Check it with: MUXUS_SRPLS_SMOKE=1 pnpm --filter @muxus/tests exec vitest run unit/server/sr-language.os.test.ts');
}
