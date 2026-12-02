#!/usr/bin/env bash
set -euo pipefail

DOTFILES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

VM_REQUESTED=false
case "${1:-}" in
    "")
        [ "$#" -eq 0 ] || { echo "Usage: bash install.sh [--vm]" >&2; exit 2; }
        ;;
    --vm)
        [ "$#" -eq 1 ] || { echo "Usage: bash install.sh [--vm]" >&2; exit 2; }
        VM_REQUESTED=true
        ;;
    *)
        echo "Usage: bash install.sh [--vm]" >&2
        exit 2
        ;;
esac

if ! grep -q '^\[multilib\]' /etc/pacman.conf; then
    echo "ERROR: [multilib] repo is not enabled in /etc/pacman.conf"
    echo "       Uncomment [multilib] and its Include line, then re-run."
    exit 1
fi

echo "==> Installing packages..."
grep -v '^\s*#' "$DOTFILES_DIR/packages.txt" | grep -v '^\s*$' \
    | sudo pacman -Syu --needed -

echo "==> Stowing dotfiles..."
STOW_PACKAGES=(backgrounds environment-d fastfetch fish gtk hyprland hyprland-session hyprpaper kitty mise quickshell starship thunar xdg infra opencode)
for pkg in "${STOW_PACKAGES[@]}"; do
    echo "    stow: $pkg"
    stow --adopt -v -t "$HOME" -d "$DOTFILES_DIR" "$pkg" && git -C "$DOTFILES_DIR" checkout -- "$pkg" 2>/dev/null || true
done

echo "==> Linking the hub unit (not enabled: started from the bar)..."
[ -e "$HOME/.config/systemd/user/hub.service" ] || systemctl --user link "$DOTFILES_DIR/hub/systemd/hub.service"

# Lets the hub extension (and only it) start hub/bridge/hub-bridge. Firefox uses XDG paths while ~/.mozilla
# doesn't exist, so don't create that.
echo "==> Registering the hub's Firefox native-messaging host..."
mkdir -p "$HOME/.config/mozilla/native-messaging-hosts"
sed "s|@BRIDGE@|$DOTFILES_DIR/hub/bridge/hub-bridge|" "$DOTFILES_DIR/hub/bridge/hub.json.in" \
    > "$HOME/.config/mozilla/native-messaging-hosts/hub.json"

echo "==> Reloading systemd user units..."
systemctl --user daemon-reload

echo "==> Applying GTK theme..."
gsettings set org.gnome.desktop.interface gtk-theme 'adw-gtk3-dark'
gsettings set org.gnome.desktop.interface color-scheme 'prefer-dark'

echo "==> Seeding Discord config..."
if pacman -Qs discord &>/dev/null; then
    mkdir -p "$HOME/.config/discord"
    if [ ! -f "$HOME/.config/discord/settings.json" ]; then
        printf '{\n  "SKIP_HOST_UPDATE": true,\n  "OPEN_ON_STARTUP": false\n}\n' \
            > "$HOME/.config/discord/settings.json"
        echo "    Wrote ~/.config/discord/settings.json"
    fi
fi

echo "==> Setting fish as default shell..."
chsh -s /usr/bin/fish "$USER"

echo "==> Installing greetd system files..."
getent group greeter > /dev/null || { echo "ERROR: greeter group missing — install greetd first"; exit 1; }
sudo mkdir -p /etc/greetd
sudo cp "$DOTFILES_DIR/greetd/etc/greetd/config.toml" /etc/greetd/config.toml
sudo cp "$DOTFILES_DIR/greetd/etc/greetd/tuigreet.sh"  /etc/greetd/tuigreet.sh
sudo cp "$DOTFILES_DIR/greetd/etc/greetd/issue"        /etc/issue
sudo chmod +x /etc/greetd/tuigreet.sh
sudo chmod 750 /etc/greetd
sudo chown -R root:greeter /etc/greetd
sudo install -Dm644 "$DOTFILES_DIR/greetd/etc/systemd/system/greetd.service.d/override.conf" \
    /etc/systemd/system/greetd.service.d/override.conf
sudo systemctl daemon-reload

# Replaces only its own `inet host` table, so Docker's and libvirt's rules are untouched (see the file's header)
echo "==> Installing firewall..."
sudo nft -c -f "$DOTFILES_DIR/nftables/etc/nftables.conf"
sudo install -Dm644 "$DOTFILES_DIR/nftables/etc/nftables.conf" /etc/nftables.conf
sudo systemctl enable nftables.service
sudo systemctl restart nftables.service

bash "$DOTFILES_DIR/setup-oo7.sh"

echo "==> Enabling greetd..."
sudo systemctl enable greetd.service

echo "==> Enabling system services..."
sudo systemctl enable --now bluetooth.service lactd.service cups.service

echo "==> Setting up Docker..."
sudo systemctl enable --now docker.service
sudo usermod -aG docker "$USER"
echo "    Added $USER to docker group (re-login to apply)"

echo "==> Installing mise tools..."
mise install

if [ "$VM_REQUESTED" = true ]; then
    bash "$DOTFILES_DIR/setup-vm.sh"
fi

echo "==> Done."
echo "    Reload Hyprland with: hyprctl reload"
