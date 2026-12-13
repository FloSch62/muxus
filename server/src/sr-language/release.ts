/**
 * The srpls release Muxus runs. The program is downloaded from its GitHub
 * release on first use and checked against the digests below, so a changed
 * or swapped file is never run. `node hack/srpls-pin.mjs <version>` writes a
 * new release here.
 */
export const SRPLS_VERSION = '0.1.8';

const SRPLS_SHA256: Readonly<Record<string, string>> = {
  'srpls-darwin-amd64': 'ef4535085ce326f847ce0f028e76a9187230cdd7c9b675afadcbf26a06f7034f',
  'srpls-darwin-arm64': 'f1048909b8966d8c5d0e05048852d1c0c2471d7305ce2d351902a4d3f8e74ade',
  'srpls-linux-amd64': 'c1a04a3a14fd3c4882e1357d5bb3000c5ca3bdeae85210bb5d4f3ffca81e94f1',
  'srpls-linux-arm64': '21f053c9ac7a04bf577b116300827b5da37c36bca2f3324e945e65919758d54a',
  'srpls-windows-amd64.exe': '506ce4fb384af75cbf0c68fffc12a8821c0f6a00845610e68d667a2ecbc564bf',
  'srpls-windows-arm64.exe': '5a83b4afd19d864a146c72b4811f407384d130dfa6a07e8eebd1c8164eef191d',
};

const OPERATING_SYSTEMS: Readonly<Partial<Record<NodeJS.Platform, string>>> = {
  darwin: 'darwin',
  linux: 'linux',
  win32: 'windows',
};
const ARCHITECTURES: Readonly<Record<string, string>> = { x64: 'amd64', arm64: 'arm64' };

export interface SrplsAsset {
  name: string;
  url: string;
  sha256: string;
}

/** The release file for this computer, or undefined when srpls has none. */
export function srplsAsset(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): SrplsAsset | undefined {
  const os = OPERATING_SYSTEMS[platform];
  const cpu = ARCHITECTURES[arch];
  if (!os || !cpu) return undefined;
  const name = `srpls-${os}-${cpu}${os === 'windows' ? '.exe' : ''}`;
  const sha256 = SRPLS_SHA256[name];
  if (!sha256) return undefined;
  return {
    name,
    url: `https://github.com/srl-labs/srpls/releases/download/v${SRPLS_VERSION}/${name}`,
    sha256,
  };
}
