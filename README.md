# dotfiles

My Hyprland desktop for Arch Linux, Catppuccin Mocha throughout. A Quickshell shell (bar, launcher, notifications,
OSD, power menu), Kitty, Fish + Starship, tuigreet (greetd), Hyprpaper, Hyprlock + Hypridle, Thunar and fastfetch.
mise manages the language runtimes. The shell and its hub, which tracks time per app and per site, also install on
their own on any Hyprland setup.

Each top-level folder is a GNU Stow package that mirrors `~`, except:

- `quickshell/`: the shell, linked to `~/.config/quickshell` by `setup-shell.sh`
- `hub/`: the hub, a small sandboxed Node server for the shell
- `greetd/`, `nftables/`: system files, which install.sh copies into `/etc`

## Docs

- [Install](docs/install.md): from the Arch ISO to the full desktop
- [Shell only](docs/shell.md): the shell and the hub on an existing Hyprland setup
- [Firewall](docs/firewall.md): what the nftables rules allow, and how to change them
- [VMs](docs/vm.md): QEMU/KVM and virt-manager
- [Tips](docs/tips.md): local Postgres, SSH keys, JetBrains Toolbox
- [Hub](hub/README.md): how the hub works, its security model and development
- [mise](mise/README.md): common commands
- [Rider](docs/rider.md): pointing Rider at mise's .NET
