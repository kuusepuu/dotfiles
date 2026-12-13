#!/usr/bin/env bash
# Sets up the Quickshell shell (bar, launcher, notifications, OSD, power menu) and its hub for this user: checks what
# they need, links ~/.config/quickshell to this repo and runs hub/install.sh. It installs no packages, it names the
# missing ones (install.sh installs everything for the full desktop). Safe to run again. Needs quickshell/ and hub/
# from this repo and nothing else, so it also works from a sparse clone (see docs/shell.md).
set -euo pipefail

if [ "$#" -ne 0 ]; then
    echo "Usage: bash setup-shell.sh" >&2
    exit 2
fi

if [ "$EUID" -eq 0 ]; then
    echo "ERROR: Run this script as your desktop user, without sudo." >&2
    exit 1
fi

DOTFILES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}"
SHELL_DIR="$DOTFILES_DIR/quickshell/.config/quickshell"

for dir in "$SHELL_DIR" "$DOTFILES_DIR/hub"; do
    if [ ! -d "$dir" ]; then
        echo "ERROR: $dir is missing. In a sparse clone: git sparse-checkout add quickshell hub" >&2
        exit 1
    fi
done

echo "==> Checking dependencies..."
required=()
optional=()

# check <required|optional> <Arch package> <what needs it> <test...>: lists the package when the test fails
check() {
    local -n list=$1
    local kind=$1 package=$2 why=$3
    shift 3
    "$@" &> /dev/null && return
    list+=("$package")
    printf '    missing, %s: %-24s %s\n' "$kind" "$package" "$why"
}
# The hub's unit runs /usr/bin/node itself: a Node from mise or nvm doesn't count
node_ok() { /usr/bin/node --permission --allow-net -e ''; }
# The Firefox bridge runs /usr/bin/nc -NU: OpenBSD netcat's flags
openbsd_nc() {
    local help
    help="$(/usr/bin/nc -h 2>&1 || true)"
    grep -q '^[[:space:]]*-N' <<< "$help" && grep -q '^[[:space:]]*-U' <<< "$help"
}

check required hyprland               "the shell runs on Hyprland"                 command -v hyprctl
check required quickshell             "the shell"                                  command -v qs
check required nodejs                 "the hub, as /usr/bin/node"                  node_ok
check required openbsd-netcat         "the hub's Firefox bridge"                   openbsd_nc
check optional ttf-cascadia-code-nerd "the bar's font and icons"                   fc-list -q 'CaskaydiaCove Nerd Font Propo'
check optional papirus-icon-theme     "app icons (launcher, notifications)"        test -d /usr/share/icons/Papirus-Dark
check optional upower                 "battery"                                    command -v upower
check optional networkmanager         "network"                                    command -v nmcli
check optional bluez                  "bluetooth"                                  test -x /usr/lib/bluetooth/bluetoothd
check optional wireplumber            "volume"                                     command -v wpctl
check optional firefox                "time per site, with the hub's add-on"       command -v firefox
# What clicking the bar opens, set in quickshell/.config/quickshell/config/Config.qml
check optional kitty                  "terminal apps, the CPU/RAM and network clicks" command -v kitty
check optional btop                   "the CPU and RAM clicks"                     command -v btop
check optional lact                   "the GPU click"                              command -v lact
check optional pavucontrol            "the volume click"                           command -v pavucontrol
check optional blueman                "the bluetooth click"                        command -v blueman-manager

missing=("${required[@]}" "${optional[@]}")
if [ "${#missing[@]}" -gt 0 ]; then
    echo "    On Arch: sudo pacman -S --needed ${missing[*]}"
fi
if [ "${#required[@]}" -gt 0 ]; then
    echo "ERROR: Install the required packages, then rerun." >&2
    exit 1
fi

# One link for the whole folder: Quickshell sees new files, and lib/ (-> ../../../hub/shared) resolves inside the repo
echo "==> Linking $CONFIG_DIR/quickshell..."
link="$CONFIG_DIR/quickshell"
if [ "$(realpath -qe "$link" || true)" = "$SHELL_DIR" ]; then
    echo "    Already linked."
elif [ -e "$link" ] || [ -L "$link" ]; then
    echo "ERROR: $link already exists. Move it away (this script doesn't touch your config), then rerun." >&2
    exit 1
else
    mkdir -p "$CONFIG_DIR"
    ln -s "$SHELL_DIR" "$link"
fi

bash "$DOTFILES_DIR/hub/install.sh"

# These dotfiles' own Hyprland config already does this
if [ "$(realpath -qe "$CONFIG_DIR/hypr/hyprland.lua" || true)" != "$DOTFILES_DIR/hyprland/.config/hypr/hyprland.lua" ]; then
    cat << 'EOF'
==> Add to your Hyprland config (this script doesn't touch it):
    start once:  qs
    binds:       qs ipc call launcher toggle
                 qs ipc call notifs dismissLatest   (or hideAll, toggleCenter)
    Quickshell is the notification server: stop mako, dunst or swaync if one runs.
    The bar starts and stops the hub: right-click its chevron. For the Firefox add-on, see hub/README.md (Setup).
EOF
fi

echo "==> Done."
