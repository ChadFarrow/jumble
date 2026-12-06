#!/bin/sh
# Build "Jumble Chad" for Linux x64 (one AppImage) from this checkout, and
# install it on Chad's Linux Mint laptop over ssh. Fork-only. Run it on the
# Mac: electron-builder cross-builds the AppImage there (the app has no native
# modules).
#
#   ./scripts/fork/build-linux.sh                   build only
#   ./scripts/fork/build-linux.sh --install [host]  build, then install on host
#                                                   (an ssh Host; default: laptop)
#
# The AppImage is at release/chad-<version>/Jumble-Chad-linux-x86_64.AppImage.
# The install needs no sudo. On the host it writes:
#   ~/Applications/Jumble-Chad.AppImage
#   ~/.local/share/applications/jumble-chad.desktop   (the menu entry)
#   ~/.local/share/icons/hicolor/256x256/apps/jumble-chad.png
#   ~/Desktop/jumble-chad.desktop                      (if ~/Desktop exists)
# The app keeps its data in ~/.config/Jumble Chad on the host. The script
# refuses to install while the app runs there.
set -eu
cd "$(dirname "$0")/../.."

mode=${1:-}
host=${2:-laptop}
case "$mode" in
  '' | --install) ;;
  *) echo "usage: $0 [--install [ssh-host]]" >&2; exit 2 ;;
esac

# Fail before the build when the host cannot take the install.
remote_running_check='pgrep -x jumble-chad >/dev/null || pgrep -f "[J]umble-Chad[.]AppImage" >/dev/null'
if [ "$mode" = "--install" ]; then
  if ssh "$host" "$remote_running_check"; then
    echo "Jumble Chad is running on $host. Quit it there, then run this again." >&2
    exit 1
  fi
fi

ELECTRON=true npx tsc -b
ELECTRON=true npx vite build --config vite.electron.config.ts
npx electron-builder --config scripts/fork/electron-builder.chad.cjs --linux AppImage --x64 --publish never

version=$(node -p 'require("./package.json").version')
appimage="release/chad-$version/Jumble-Chad-linux-x86_64.AppImage"
test -f "$appimage"
# No publish target, so no app-update.yml: upstream releases never replace it.
if [ -e "release/chad-$version/linux-unpacked/resources/app-update.yml" ]; then
  echo "The build has app-update.yml; the updater would be on. Stop." >&2
  exit 1
fi
echo "Built: $appimage"

[ "$mode" = "--install" ] || exit 0

if ssh "$host" "$remote_running_check"; then
  echo "Jumble Chad started on $host during the build. Quit it there, then run this again." >&2
  exit 1
fi
ssh "$host" 'mkdir -p ~/Applications ~/.local/share/applications ~/.local/share/icons/hicolor/256x256/apps'
scp -q "$appimage" "$host:Applications/.Jumble-Chad.AppImage.part"
scp -q scripts/fork/icon-chad-256.png "$host:.local/share/icons/hicolor/256x256/apps/jumble-chad.png"

# shellcheck disable=SC2087 # $version expands here, the rest on the host.
ssh "$host" sh -s <<EOF
set -eu
chmod 755 ~/Applications/.Jumble-Chad.AppImage.part
mv -f ~/Applications/.Jumble-Chad.AppImage.part ~/Applications/Jumble-Chad.AppImage

entry=~/.local/share/applications/jumble-chad.desktop
cat >"\$entry" <<DESKTOP
[Desktop Entry]
Name=Jumble Chad
Comment=Chad's build of Jumble, a Nostr client
Exec=\$HOME/Applications/Jumble-Chad.AppImage
Icon=jumble-chad
StartupWMClass=jumble-chad
Terminal=false
Type=Application
Categories=Network;
X-AppImage-Version=$version
DESKTOP
chmod 755 "\$entry"
command -v update-desktop-database >/dev/null && update-desktop-database ~/.local/share/applications || true

desktop=\$(xdg-user-dir DESKTOP 2>/dev/null || echo ~/Desktop)
if [ -d "\$desktop" ] && [ "\$desktop" != "\$HOME" ]; then
  cp -f "\$entry" "\$desktop/jumble-chad.desktop"
  chmod 755 "\$desktop/jumble-chad.desktop"
  # XFCE runs a desktop launcher only when this checksum matches the file.
  gio set -t string "\$desktop/jumble-chad.desktop" metadata::xfce-exe-checksum \
    "\$(sha256sum "\$desktop/jumble-chad.desktop" | cut -d' ' -f1)" 2>/dev/null || true
fi
echo "Installed on \$(hostname): ~/Applications/Jumble-Chad.AppImage ($version)"
EOF
