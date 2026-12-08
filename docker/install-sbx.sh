#!/bin/sh
# install-sbx: downloads Docker Sandboxes' official `sbx` CLI into Shipmate's data folder.
#
# Docker Sandboxes run each sandbox in its own microVM (https://docs.docker.com/ai/sandboxes/).
# Docker publishes it for Ubuntu 24.04+ only, so inside Shipmate (Debian) it is EXPERIMENTAL:
# Docker does not support this setup. Run it again to update.
#
#   docker exec -it shipmate install-sbx            # the latest version
#   docker exec -it shipmate install-sbx 0.55.0     # a given version
#
# It takes the docker-sbx package from Docker's own apt repository (the one Docker's install
# guide uses), checks its SHA-256 against the repository index, and unpacks it unchanged under
# $SHIPMATE_SBX_HOME/versions. The microVMs also need /dev/kvm: start the container with
# --device /dev/kvm.
set -eu

SBX_HOME="${SHIPMATE_SBX_HOME:-/data/sbx}"
WANT="${1:-}"
REPO="https://download.docker.com/linux/ubuntu"

case "$(uname -m)" in
  x86_64 | amd64) ARCH=amd64 ;;
  arm64 | aarch64) ARCH=arm64 ;;
  *)
    echo "install-sbx: Docker Sandboxes has no build for $(uname -m)." >&2
    exit 1
    ;;
esac
case "$WANT" in
  *[!A-Za-z0-9.~+-]*)
    echo "install-sbx: '$WANT' is not a version." >&2
    exit 1
    ;;
esac

echo "Reading Docker's package list..."
INDEX="$(curl -fsSL "$REPO/dists/noble/stable/binary-$ARCH/Packages")" || {
  echo "install-sbx: could not reach $REPO. Check the connection and try again." >&2
  exit 1
}

# Every docker-sbx entry as "version filename sha256", newest last.
ENTRIES="$(printf '%s\n' "$INDEX" | awk '
  /^Package: / { pkg = $2; ver = ""; file = ""; sum = "" }
  /^Version: / { ver = $2 }
  /^Filename: / { file = $2 }
  /^SHA256: / { sum = $2 }
  /^$/ { if (pkg == "docker-sbx" && ver != "") print ver, file, sum; pkg = "" }
  END { if (pkg == "docker-sbx" && ver != "") print ver, file, sum }
' | sort -V)"
if [ -n "$WANT" ]; then
  LINE="$(printf '%s\n' "$ENTRIES" | awk -v w="$WANT" 'index($1, w "-") == 1 || $1 == w' | tail -n 1)"
else
  LINE="$(printf '%s\n' "$ENTRIES" | tail -n 1)"
fi
if [ -z "$LINE" ]; then
  echo "install-sbx: no docker-sbx ${WANT:+$WANT }package for $ARCH in Docker's repository." >&2
  exit 1
fi
FULL="$(echo "$LINE" | cut -d' ' -f1)"
FILE="$(echo "$LINE" | cut -d' ' -f2)"
SUM="$(echo "$LINE" | cut -d' ' -f3)"
VERSION="${FULL%%-*}"
FINAL="$SBX_HOME/versions/$VERSION"
mkdir -p "$SBX_HOME/versions"

if [ -x "$FINAL/usr/bin/sbx" ]; then
  echo "Docker Sandboxes $VERSION is already downloaded."
else
  TMP="$SBX_HOME/versions/.tmp-$VERSION-$$"
  trap 'rm -rf "$TMP"' EXIT
  mkdir -p "$TMP"
  echo "Downloading Docker Sandboxes $VERSION ($ARCH, about 100 MB download)..."
  echo "  $REPO/$FILE"
  if ! curl -fSL --progress-bar -o "$TMP/sbx.deb" "$REPO/$FILE"; then
    echo "install-sbx: the download failed. Check the connection and try again." >&2
    exit 1
  fi
  if [ "$(sha256sum "$TMP/sbx.deb" | cut -d' ' -f1)" != "$SUM" ]; then
    echo "install-sbx: the download does not match Docker's checksum; nothing was installed." >&2
    exit 1
  fi
  mkdir -p "$TMP/pkg"
  dpkg-deb -x "$TMP/sbx.deb" "$TMP/pkg"
  rm -rf "$FINAL"
  mv "$TMP/pkg" "$FINAL"
  rm -rf "$TMP"
  trap - EXIT
fi

# Point `current` at this version in one step.
ln -sfn "versions/$VERSION" "$SBX_HOME/.current-$$"
mv -T "$SBX_HOME/.current-$$" "$SBX_HOME/current"

# `docker exec -it shipmate sbx ...` uses the same folders Shipmate does.
cat >"$SBX_HOME/sbx.new" <<EOF
#!/bin/sh
# Written by install-sbx. Runs Docker's sbx with its state in $SBX_HOME, like Shipmate does.
mkdir -p "$SBX_HOME/home" "$SBX_HOME/state" "$SBX_HOME/cache" "$SBX_HOME/config"
HOME="$SBX_HOME/home" XDG_STATE_HOME="$SBX_HOME/state" XDG_CACHE_HOME="$SBX_HOME/cache" \\
  XDG_CONFIG_HOME="$SBX_HOME/config" SBX_NO_TELEMETRY=1 \\
  exec "$SBX_HOME/current/usr/bin/sbx" "\$@"
EOF
chmod 0755 "$SBX_HOME/sbx.new"
mv "$SBX_HOME/sbx.new" "$SBX_HOME/sbx"
ln -sf "$SBX_HOME/sbx" /usr/local/bin/sbx 2>/dev/null || true

for old in "$SBX_HOME"/versions/*; do
  [ "$(basename "$old")" = "$VERSION" ] || rm -rf "$old"
done

echo "Installed Docker Sandboxes $VERSION."
if [ ! -w /dev/kvm ]; then
  echo
  echo "No usable /dev/kvm in this container yet. Turn on virtualization (VMs) on the server,"
  echo "then add --device /dev/kvm to the Shipmate container and restart it."
fi
echo
echo "Next: Settings > Shipyard sandbox > Isolation > Docker Sandboxes. Sign in there with your"
echo "Docker account name and a personal access token (Docker Hub > Account settings > Personal"
echo "access tokens). This is experimental: Docker supports sbx on Ubuntu 24.04+ only."
