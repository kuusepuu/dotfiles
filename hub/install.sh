#!/usr/bin/env bash
# Installs the hub for this user: writes its systemd unit (never enabled: it is started from the bar) and registers
# the Firefox native-messaging host. Safe to run again, and rerun it after editing systemd/hub.service.in. The
# dotfiles' setup-shell.sh runs it; it also runs on its own.
set -euo pipefail

# The real path: the unit bind-mounts it and Node's --allow-fs-* flags compare against it
HUB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

# systemd splits unit settings on spaces and expands %, so the path the unit names can't hold either
if [[ ! "$HUB_DIR" =~ ^/[A-Za-z0-9._/+-]+$ ]]; then
    echo "ERROR: $HUB_DIR has characters a systemd unit can't hold (spaces, %, …). Move the repo and rerun." >&2
    exit 1
fi

# A folded stow link (one symlink for the whole directory) would put the unit, and every link systemctl makes,
# inside the repo
unit_real="$(realpath -m "$UNIT_DIR")"
if [[ "$unit_real/" == "$(dirname "$HUB_DIR")/"* ]]; then
    echo "ERROR: $UNIT_DIR leads into this repo ($unit_real), so the unit would be written there." >&2
    echo "       Make it a real directory: restow its package with stow --no-folding." >&2
    exit 1
fi

echo "==> Installing the hub unit (not enabled: started from the bar)..."
mkdir -p "$UNIT_DIR"
tmp="$(mktemp "$UNIT_DIR/.hub.service.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
sed "s|@HUB@|$HUB_DIR|g" "$HUB_DIR/systemd/hub.service.in" > "$tmp"
chmod 644 "$tmp"
unit_changed=false
if [ -L "$UNIT_DIR/hub.service" ] || ! cmp -s "$tmp" "$UNIT_DIR/hub.service"; then
    # mv replaces whatever is there, the link an older install made included, instead of writing through it
    mv -f "$tmp" "$UNIT_DIR/hub.service"
    unit_changed=true
fi

# Lets the hub extension (and only it) start bridge/hub-bridge. Firefox keeps profiles in ~/.config/mozilla, but
# still reads native-messaging hosts from ~/.mozilla/native-messaging-hosts alone (Firefox 161). With the profiles
# already in ~/.config/mozilla/firefox, creating ~/.mozilla doesn't move them back.
echo "==> Registering the hub's Firefox native-messaging host..."
hosts="$HOME/.mozilla/native-messaging-hosts"
mkdir -p "$hosts"
sed "s|@BRIDGE@|$HUB_DIR/bridge/hub-bridge|" "$HUB_DIR/bridge/hub.json.in" > "$hosts/hub.json"

systemctl --user daemon-reload
if [ "$unit_changed" = true ] && systemctl --user is-active -q hub.service; then
    echo "    The unit changed while the hub runs: restart it from the bar to apply it."
fi
