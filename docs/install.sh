#!/bin/sh
# Installs Muxus on macOS and Linux, or updates it to the latest release:
#
#   curl -fsSL https://muxus.app/install.sh | sh
#
# macOS gets the app in /Applications. Debian, Ubuntu, Fedora, RHEL, openSUSE
# and their relatives get the .deb or .rpm through the package manager, which
# needs sudo. Other distributions get the AppImage in ~/.local/bin.

set -eu

site=https://muxus.app
releases=https://github.com/FloSch62/muxus/releases/download

say() { printf '%s\n' "$*"; }
die() {
  printf 'Muxus was not installed: %s\n' "$*" >&2
  exit 1
}
have() { command -v "$1" > /dev/null 2>&1; }
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }

# download <url> <file> [progress option]
download() {
  curl -fL "${3:--sS}" --proto '=https' --retry 3 -o "$2" "$1" || die "could not download $1"
}

# The website names a release only once all its installers are attached. GitHub
# calls it the latest one from the moment it is published.
read_latest_version() {
  download "$site/latest.json" "$tmp/latest.json"
  version=$(sed -n 's/.*"version": *"\([0-9][0-9A-Za-z.-]*\)".*/\1/p' "$tmp/latest.json")
  [ -n "$version" ] || die "$site/latest.json names no version."
}

up_to_date() {
  say "Muxus $version is already installed. It is the latest release."
  exit 0
}

download_package() {
  say "Downloading $file"
  if [ -t 2 ]; then progress=--progress-bar; else progress=-sS; fi
  download "$releases/v$version/$file" "$tmp/$file" "$progress"
}

# --- macOS -------------------------------------------------------------------

install_macos() {
  read_latest_version
  file=muxus-$version-mac-universal.zip
  applications=/Applications
  [ -w "$applications" ] || applications=$HOME/Applications
  app=$applications/Muxus.app

  if [ "$(defaults read "$app/Contents/Info" CFBundleShortVersionString 2> /dev/null)" = "$version" ]; then
    up_to_date
  fi
  if pgrep -f "$app/Contents/MacOS/" > /dev/null; then
    die "it is running. Quit Muxus and run this from another terminal, or update it under Settings > About."
  fi

  download "$releases/v$version/latest-mac.yml" "$tmp/latest-mac.yml"
  expected=$(sed -n "/url: $file\$/{n;s/^ *sha512: *//p;}" "$tmp/latest-mac.yml")
  [ -n "$expected" ] || die "release $version has no $file."
  download_package
  actual=$(openssl dgst -sha512 -binary "$tmp/$file" | openssl base64 -A)
  [ "$actual" = "$expected" ] || die "the checksum of $file does not match."

  ditto -x -k "$tmp/$file" "$tmp/new"
  codesign --verify --deep --strict \
    -R '=anchor apple generic and certificate leaf[subject.OU] = "DJY795VD98"' "$tmp/new/Muxus.app" ||
    die "the app does not carry the signature of the Muxus developer."

  mkdir -p "$applications"
  if [ -e "$app" ]; then
    mv "$app" "$tmp/old.app" ||
      die "$app could not be replaced. Allow your terminal under System Settings > Privacy & Security > App Management."
  fi
  if ! mv "$tmp/new/Muxus.app" "$app"; then
    [ ! -e "$tmp/old.app" ] || mv "$tmp/old.app" "$app"
    die "$app could not be written."
  fi
  say "Muxus $version is installed in $applications. Open it from there, or run: open -a Muxus"
}

# --- Linux -------------------------------------------------------------------

install_linux() {
  machine=$(uname -m)
  [ "$machine" = x86_64 ] ||
    die "there is no Linux package for $machine. To build it, see $site/install/from-source/"
  [ ! -e /etc/NIXOS ] || die "on NixOS, follow $site/install/nix/"
  glibc=$(getconf GNU_LIBC_VERSION 2> /dev/null | sed 's/^glibc //')
  if [ "$(printf '%s\n' 2.39 "$glibc" | sort -V | head -n 1)" != 2.39 ]; then
    die "it needs glibc 2.39 or newer, as in Ubuntu 24.04, Debian 13 or RHEL 10. This system has ${glibc:-another C library}."
  fi

  kind=AppImage
  case " $(sed -n 's/^ID\(_LIKE\)\{0,1\}=//p' /etc/os-release 2> /dev/null | tr '"\n' '  ') " in
    *" debian "* | *" ubuntu "*) kind=deb ;;
    *" fedora "* | *" rhel "* | *" suse "* | *" opensuse "*) kind=rpm ;;
  esac
  # Fedora Atomic desktops keep the system read-only.
  [ ! -e /run/ostree-booted ] || kind=AppImage

  read_latest_version
  download "$releases/v$version/SHA256SUMS-linux.txt" "$tmp/SHA256SUMS"
  download "$releases/v$version/SHA256SUMS-linux.txt.asc" "$tmp/SHA256SUMS.asc"
  verify_signature
  # Releases before 0.18 have no .rpm.
  if [ "$kind" = rpm ] && ! grep -q '\.rpm$' "$tmp/SHA256SUMS"; then kind=AppImage; fi

  case $kind in
    deb) file=muxus-$version-linux-amd64.deb ;;
    rpm) file=muxus-$version-linux-x86_64.rpm ;;
    AppImage) file=muxus-$version-linux-x86_64.AppImage ;;
  esac
  expected=$(sed -n "s/^\([0-9a-f]\{64\}\)  $file\$/\1/p" "$tmp/SHA256SUMS")
  [ -n "$expected" ] || die "release $version has no $file."

  if [ "$kind" = AppImage ]; then install_appimage; else install_package; fi
}

download_verified() {
  download_package
  [ "$(sha256sum < "$tmp/$file")" = "$expected  -" ] || die "the checksum of $file does not match."
}

install_package() {
  case $kind in
    deb) installed=$(dpkg-query -W -f '${db:Status-Status} ${Version}' muxus 2> /dev/null) || installed= ;;
    rpm) installed=$(rpm -q --qf 'installed %{VERSION}' muxus 2> /dev/null) || installed= ;;
  esac
  [ "$installed" != "installed $version" ] || up_to_date
  [ "$(id -u)" -eq 0 ] || have sudo || die "installing the .$kind needs sudo. Run this as root instead."

  download_verified
  # apt reads the package as a user of its own.
  chmod 755 "$tmp"
  say "Installing Muxus $version"
  if [ "$kind" = deb ]; then
    # Package lists that are missing or old may not know a library it needs.
    apt-get install --simulate "$tmp/$file" > /dev/null 2>&1 || as_root apt-get update || true
    as_root apt-get install --yes "$tmp/$file" || die "apt-get failed."
  elif have dnf; then
    as_root dnf install --assumeyes "$tmp/$file" || die "dnf failed."
  else
    # The .rpm carries no signature of its own; the signed checksum covers it.
    as_root zypper --non-interactive install --allow-unsigned-rpm "$tmp/$file" || die "zypper failed."
  fi
  say "Muxus $version is installed. Open it from your applications, or run: muxus"
}

install_appimage() {
  bin=$HOME/.local/bin
  data=${XDG_DATA_HOME:-$HOME/.local/share}
  if [ -f "$bin/muxus" ] && [ "$(sha256sum < "$bin/muxus")" = "$expected  -" ]; then up_to_date; fi

  download_verified
  # A name without a version lets in-app updates replace the file in place.
  mkdir -p "$bin" "$data/applications" "$data/icons/hicolor/256x256/apps"
  chmod 755 "$tmp/$file"
  mv "$tmp/$file" "$bin/.muxus.new"
  mv -f "$bin/.muxus.new" "$bin/muxus"

  icon=usr/share/icons/hicolor/256x256/apps/muxus.png
  if (cd "$tmp" && "$bin/muxus" --appimage-extract "$icon") > /dev/null 2>&1; then
    mv -f "$tmp/squashfs-root/$icon" "$data/icons/hicolor/256x256/apps/muxus.png"
  fi
  cat > "$data/applications/muxus.desktop" << DESKTOP
[Desktop Entry]
Type=Application
Name=Muxus
Comment=SSH, Telnet & serial client
Exec="$bin/muxus" %U
Icon=muxus
Terminal=false
Categories=Network;
StartupWMClass=muxus
Actions=new-window;

[Desktop Action new-window]
Name=New Window
Exec="$bin/muxus" --new-window
DESKTOP

  case ":$PATH:" in
    *":$bin:"*) command=muxus ;;
    *) command=$bin/muxus ;;
  esac
  say "Muxus $version is installed. Open it from your applications, or run: $command"
  if ! PATH=$PATH:/usr/sbin:/sbin ldconfig -p 2> /dev/null | grep -q 'libfuse\.so\.2'; then
    say "It needs FUSE 2 to start, which this system does not have yet. The package is called fuse2, fuse-libs or libfuse2."
  fi
}

# The key is part of this script, so a file swapped on the release page is noticed.
verify_signature() {
  if ! have gpg; then
    say "gpg is not installed, so the signature of the release is not checked."
    return
  fi
  mkdir -m 700 "$tmp/gnupg"
  gpg --homedir "$tmp/gnupg" --batch --quiet --import 2> /dev/null << 'KEY' || die "gpg could not read the release key."
-----BEGIN PGP PUBLIC KEY BLOCK-----

mDMEanNgMhYJKwYBBAHaRw8BAQdA01ng2D4O7AlujrjWYx+OnB/l3IFG7fCOFpxp
UWFKL920G011eHVzIExpbnV4IFJlbGVhc2UgU2lnbmluZ4iTBBMWCgA7FiEEmWHu
D3Z8pBHS9ZSJ4zALxk5K3mcFAmpzYDICGwEFCwkIBwICIgIGFQoJCAsCBBYCAwEC
HgcCF4AACgkQ4zALxk5K3mcYqQD+M1yOrUG1JSgCAu4TzinGwtM8lxGayAXKQxeF
HJKnCKgA/jVzx5oDdD1XJ3eSiBcHNyTNxST3Y0lhwK27H1e92KgEuDMEanNgNBYJ
KwYBBAHaRw8BAQdACF8j1ii3iWKo3gRVoi1fjEGXm7LUKmuKp8AbhUJyL4SI9QQY
FgoAJhYhBJlh7g92fKQR0vWUieMwC8ZOSt5nBQJqc2A0AhsCBQkDwmcAAIEJEOMw
C8ZOSt5ndiAEGRYKAB0WIQSJvcpxiOG0GRXiWkA/Stu4nMhtlgUCanNgNAAKCRA/
Stu4nMhtlv8UAP9e9lCZAREA7j3ZhyfJO5hA5JjL2JKJEFOL2qDAShttzQD/WosI
8NkOSrDCuZKplrV0mcUFdGjnFz8MoaGzpwnQFgcQgwD+NOacPvOu9btDzawFujCY
LerDWyCzanvkzpqlUahDgwAA/3JSoUr+OJ/cdxZ0rJAhk42cuquM9WCE1DBMSUwC
y2wK
=Z+F8
-----END PGP PUBLIC KEY BLOCK-----
KEY
  gpg --homedir "$tmp/gnupg" --batch --verify "$tmp/SHA256SUMS.asc" "$tmp/SHA256SUMS" 2> /dev/null ||
    die "the signature of release $version is not valid."
}

main() {
  have curl || die "it needs curl."
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  case $(uname -s) in
    Darwin) install_macos ;;
    Linux) install_linux ;;
    *) die "this script is for macOS and Linux. On Windows, see $site/install/" ;;
  esac
}

# Last, so that a download cut short runs nothing.
main
