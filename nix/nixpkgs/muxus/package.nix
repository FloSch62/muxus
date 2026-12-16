{
  lib,
  stdenv,
  fetchFromGitHub,
  nodejs,
  node-gyp,
  pnpm_12,
  fetchPnpmDeps,
  pnpmConfigHook,
  electron,
  makeWrapper,
  copyDesktopItems,
  makeDesktopItem,
  python3,
  nix-update-script,
  rustPlatform,
  cargo,
  rustc,
}:

let
  pnpm = pnpm_12;
in
stdenv.mkDerivation (finalAttrs: let
  # Releases after 0.15 dial SSH through a Rust addon built from engine/.
  hasEngine = lib.versionAtLeast finalAttrs.version "0.16";
in {
  pname = "muxus";
  version = "0.17.1";

  src = fetchFromGitHub {
    owner = "FloSch62";
    repo = "muxus";
    tag = "v${finalAttrs.version}";
    hash = "sha256-xGkCtFdgoZZGXoJWrvHQS2yvmIDeN+zc+sqBYSdkg9Y=";
  };

  # Everything the desktop app needs; leaves out the test workspace.
  pnpmWorkspaces = [
    "@muxus/shared"
  ]
  ++ lib.optional hasEngine "@muxus/ssh-engine"
  ++ [
    "@muxus/server"
    "@muxus/client"
    "@muxus/electron"
  ];

  cargoRoot = "engine";
  cargoDeps =
    if hasEngine then
      rustPlatform.fetchCargoVendor {
        inherit (finalAttrs)
          pname
          version
          src
          cargoRoot
          ;
        hash = "sha256-kRUo5vob6+LFIlMoKa/e2YSp8tYrwxmMDVtdyYMXCeg=";
      }
    else
      null;

  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs)
      pname
      version
      src
      pnpmWorkspaces
      ;
    inherit pnpm;
    fetcherVersion = 5;
    hash = "sha256-XTv1Gnf7jIDei4XiV3tnDnM3y32Bi+ZUsgY82ByhoiA=";
  };

  nativeBuildInputs = [
    nodejs
    node-gyp
    pnpm
    pnpmConfigHook
    makeWrapper
    copyDesktopItems
    python3
  ]
  ++ lib.optionals hasEngine [
    cargo
    rustc
    rustPlatform.cargoSetupHook
  ];

  strictDeps = true;

  env = {
    ELECTRON_SKIP_BINARY_DOWNLOAD = 1;
    # node-gyp builds against the local Node headers instead of downloading them.
    npm_config_nodedir = nodejs;
  };

  # The app runs on the shared nixpkgs Electron, whose resources directory and
  # executable are not ours: point both at this package.
  postPatch = ''
    substituteInPlace electron/src/main.ts \
      --replace-fail "process.resourcesPath" "'$out/share/muxus/resources'" \
      --replace-fail ": [process.execPath]," ": ['$out/bin/muxus'],"
  '';

  buildPhase = ''
    runHook preBuild

    # pnpmConfigHook installs with --ignore-scripts. A prebuilt node-pty or
    # serialport cannot find libstdc++ on Nix. Both are N-API, so building them
    # against Node also suits Electron. node-pty ships a Linux prebuild from
    # 1.2 on and would settle for it: asked to build from source, it drops its
    # prebuilds and compiles.
    npm_config_build_from_source=true pnpm --filter=@muxus/electron rebuild node-pty
    # A transitive dependency, which pnpm rebuild skips.
    (cd node_modules/.pnpm/@serialport+bindings-cpp@*/node_modules/@serialport/bindings-cpp && node-gyp rebuild)

    pnpm --recursive ${lib.concatMapStringsSep " " (p: "--filter=${p}") finalAttrs.pnpmWorkspaces} build

    cp -r ${electron.dist} electron-dist
    chmod -R u+w electron-dist
    pnpm --filter=@muxus/electron exec electron-builder --dir \
      -c.electronDist=$PWD/electron-dist \
      -c.electronVersion=${electron.version} \
      -c.npmRebuild=false

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out/share/muxus
    cp -r electron/release/linux-unpacked/resources $out/share/muxus/resources

    # Left by electron-builder, not used by this package: Electron's own default
    # app, the updater feed, and the prebuilt binaries replaced by the rebuild
    # above or meant for other platforms.
    rm $out/share/muxus/resources/{default_app.asar,app-update.yml}
    unpacked=$out/share/muxus/resources/app.asar.unpacked/node_modules
    rm -r $unpacked/@napi-rs/keyring-linux-arm64-gnu $unpacked/@serialport/bindings-cpp/prebuilds
    # Already gone where the build from source dropped them.
    rm -rf $unpacked/node-pty/prebuilds

    for size in 16 24 32 48 64 128 256 512 1024; do
      install -Dm644 electron/build/icons/''${size}x''${size}.png \
        $out/share/icons/hicolor/''${size}x''${size}/apps/muxus.png
    done

    makeWrapper ${lib.getExe electron} $out/bin/muxus \
      --add-flags $out/share/muxus/resources/app.asar \
      --add-flags "\''${NIXOS_OZONE_WL:+\''${WAYLAND_DISPLAY:+--ozone-platform-hint=auto --enable-features=WaylandWindowDecorations --enable-wayland-ime=true}}" \
      --set-default ELECTRON_FORCE_IS_PACKAGED 1 \
      --inherit-argv0

    runHook postInstall
  '';

  desktopItems = [
    (makeDesktopItem {
      name = "muxus";
      desktopName = "Muxus";
      genericName = "SSH client";
      comment = finalAttrs.meta.description;
      exec = "muxus %U";
      icon = "muxus";
      categories = [ "Network" ];
      mimeTypes = [
        "x-scheme-handler/ssh"
        "x-scheme-handler/telnet"
      ];
      startupWMClass = "muxus";
      actions.new-window = {
        name = "New Window";
        exec = "muxus --new-window";
      };
    })
  ];

  passthru.updateScript = nix-update-script { };

  meta = {
    description = "SSH, Telnet, serial, RDP and VNC client with network device workbench";
    homepage = "https://github.com/FloSch62/muxus";
    changelog = "https://github.com/FloSch62/muxus/releases/tag/v${finalAttrs.version}";
    # Apache-2.0 from 0.17 on; the releases before it are MIT.
    license =
      if lib.versionAtLeast finalAttrs.version "0.17" then lib.licenses.asl20 else lib.licenses.mit;
    platforms = [ "x86_64-linux" ];
    mainProgram = "muxus";
    maintainers = [ ];
  };
})
