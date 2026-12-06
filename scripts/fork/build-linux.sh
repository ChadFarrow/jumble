#!/bin/sh
# Build "Jumble Chad" for Linux x64 (one AppImage) from this checkout, and
# install it on Chad's Linux Mint laptop over ssh. Fork-only. Run it on the
# Mac: electron-builder cross-builds the AppImage there (the app has no native
# modules).
#
#   ./scripts/fork/build-linux.sh                   build only
#   ./scripts/fork/build-linux.sh --install [host]  build, then install on host
#                                                   (an ssh Host; default: laptop)
#   ./scripts/fork/build-linux.sh --check [host]    no build: start the installed
#                                                   app once on host's desktop
#                                                   (muted), check it, quit it
#
# The AppImage is at release/chad-<version>/Jumble-Chad-linux-x86_64.AppImage.
# The install needs no sudo. On the host it writes:
#   ~/Applications/Jumble-Chad.AppImage
#   ~/.local/share/applications/jumble-chad.desktop   (the menu entry)
#   ~/.local/share/icons/hicolor/256x256/apps/jumble-chad.png
#   ~/Desktop/jumble-chad.desktop                      (if ~/Desktop exists)
# The app keeps its data in ~/.config/Jumble Chad on the host. --install and
# --check refuse while the app runs there (exit 1). Exit 4: no ssh to the host.
set -eu
cd "$(dirname "$0")/../.."

mode=${1:-}
host=${2:-laptop}
case "$mode" in
  '' | --install | --check) ;;
  *) echo "usage: $0 [--install|--check [ssh-host]]" >&2; exit 2 ;;
esac

# True when the app runs on the host. ssh exits 255 when it cannot connect;
# that must not read as "not running".
running_on_host() {
  set +e
  ssh -o ConnectTimeout=10 -o BatchMode=yes "$host" \
    'pgrep -x jumble-chad >/dev/null || pgrep -f "[J]umble-Chad[.]AppImage" >/dev/null'
  rc=$?
  set -e
  case $rc in
    0) return 0 ;;
    1) return 1 ;;
    *)
      echo "Cannot reach $host over ssh (exit $rc). Is the laptop on and on the home network?" >&2
      exit 4
      ;;
  esac
}

if [ "$mode" != "" ] && running_on_host; then
  echo "Jumble Chad is running on $host. Quit it there, then run this again." >&2
  exit 1
fi

if [ "$mode" = "--check" ]; then
  # Start the installed app in the desktop session of the host, as the menu
  # entry does, plus --mute-audio. Pass: the processes stay up for 15 s, the
  # window class is jumble-chad and the window has the 256 px icon.
  ssh "$host" sh -s <<'EOF'
set -eu
uid=$(id -u)
sess=$( (pgrep -u "$uid" -x xfce4-session || pgrep -u "$uid" -x cinnamon-session ||
  pgrep -u "$uid" -x mate-session || true) | head -1)
if [ -z "$sess" ]; then
  echo "CHECK: FAIL - no desktop session on $(hostname); Chad must log in there first"
  exit 1
fi
for name in DISPLAY XAUTHORITY DBUS_SESSION_BUS_ADDRESS XDG_CURRENT_DESKTOP \
  XDG_SESSION_TYPE XDG_SESSION_DESKTOP DESKTOP_SESSION; do
  value=$(tr '\0' '\n' <"/proc/$sess/environ" | sed -n "s/^$name=//p" | head -1)
  if [ -n "$value" ]; then export "$name=$value"; fi
done
log=$(mktemp /tmp/jumble-chad-check.XXXXXX)
setsid -f "$HOME/Applications/Jumble-Chad.AppImage" --mute-audio >"$log" 2>&1 </dev/null
sleep 15
procs=$(pgrep -x jumble-chad | wc -l)
class=$(wmctrl -lx 2>/dev/null | awk '$3 ~ /^jumble-chad\./ { print $3; exit }')
win=$(wmctrl -lx 2>/dev/null | awk '$3 ~ /^jumble-chad\./ { print $1; exit }')
icon=none
if [ -n "$win" ]; then
  icon=$(python3 - "$win" <<'PY' 2>/dev/null || echo unknown
import ctypes, sys
x = ctypes.cdll.LoadLibrary("libX11.so.6")
x.XOpenDisplay.restype = ctypes.c_void_p
x.XInternAtom.restype = ctypes.c_ulong
d = ctypes.c_void_p(x.XOpenDisplay(None))
atom = x.XInternAtom(d, b"_NET_WM_ICON", 0)
t, f, n, after = ctypes.c_ulong(), ctypes.c_int(), ctypes.c_ulong(), ctypes.c_ulong()
p = ctypes.POINTER(ctypes.c_ulong)()
x.XGetWindowProperty(d, ctypes.c_ulong(int(sys.argv[1], 16)), atom, ctypes.c_long(0),
  ctypes.c_long(2), 0, ctypes.c_ulong(0), ctypes.byref(t), ctypes.byref(f), ctypes.byref(n),
  ctypes.byref(after), ctypes.byref(p))
print("%dx%d" % (p[0], p[1]) if n.value == 2 else "none")
PY
)
fi
main=$(pgrep -x -o jumble-chad || true)
if [ -n "$main" ]; then kill -TERM "$main"; fi
i=0
while [ $i -lt 15 ] && pgrep -x jumble-chad >/dev/null; do sleep 1; i=$((i + 1)); done
stopped=yes
if pgrep -x jumble-chad >/dev/null; then stopped=no; fi
echo "processes after 15 s: $procs; window class: ${class:-none}; window icon: $icon; stopped: $stopped"
echo "log (Electron's deprecation warnings left out):"
grep -v "is deprecated and will be removed" "$log" || true
rm -f "$log"
if [ "$procs" -ge 3 ] && [ "$class" = "jumble-chad.jumble-chad" ] && [ "$icon" = "256x256" ] &&
  [ "$stopped" = yes ]; then
  echo "CHECK: PASS"
else
  echo "CHECK: FAIL"
  exit 1
fi
EOF
  exit 0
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

if running_on_host; then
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
