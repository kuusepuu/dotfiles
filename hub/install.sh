#!/usr/bin/env bash
# Installs the hub for this user: links its systemd unit (never enabled: it is started from the bar) and registers
# the Firefox native-messaging host. Safe to run again. The root install.sh runs it; it also runs on its own.
set -euo pipefail

HUB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> Linking the hub unit (not enabled: started from the bar)..."
[ -e "$HOME/.config/systemd/user/hub.service" ] || systemctl --user link "$HUB_DIR/systemd/hub.service"

# Lets the hub extension (and only it) start bridge/hub-bridge. Firefox keeps profiles in ~/.config/mozilla, but
# still reads native-messaging hosts from ~/.mozilla/native-messaging-hosts alone (Firefox 161). With the profiles
# already in ~/.config/mozilla/firefox, creating ~/.mozilla doesn't move them back.
echo "==> Registering the hub's Firefox native-messaging host..."
hosts="$HOME/.mozilla/native-messaging-hosts"
mkdir -p "$hosts"
sed "s|@BRIDGE@|$HUB_DIR/bridge/hub-bridge|" "$HUB_DIR/bridge/hub.json.in" > "$hosts/hub.json"

systemctl --user daemon-reload
