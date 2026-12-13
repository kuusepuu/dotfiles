# Shell only

The Quickshell shell (bar, launcher, notifications, OSD, power menu) and its hub (time per app and per site, see
[`hub/README.md`](../hub/README.md)) also install on their own, on an existing Hyprland setup. The full
[install](install.md) already runs `setup-shell.sh`, so this is only for using the shell without the rest.

## Install

The shell needs two folders of this repo, and the clone can go anywhere:

```bash
git clone --filter=blob:none --sparse https://github.com/kuusepuu/dotfiles.git ~/src/kuusepuu-shell
cd ~/src/kuusepuu-shell
git sparse-checkout set quickshell hub
bash setup-shell.sh
```

`--filter=blob:none` downloads files only for the folders you check out (the files in the repo's root always come
along). `setup-shell.sh`:

- checks what the shell and the hub need, and installs nothing. Missing packages are listed with what needs them,
  followed by one `pacman` line to paste. Hyprland, Quickshell, Node (as `/usr/bin/node`, which the hub's unit runs)
  and OpenBSD netcat are required; the rest (fonts, icons, upower, NetworkManager, …) only cost the part that uses them
- links `~/.config/quickshell` to the repo. If that folder already exists, it stops: it never moves your config
- installs the hub's systemd unit (never enabled: the bar starts and stops it) and its Firefox native-messaging host
- prints what to add to your Hyprland config: `qs` at start, and binds for the launcher and notifications

## Update and remove

To update, `git pull` and run `setup-shell.sh` again. `git sparse-checkout add <folder>` brings in more of the repo.

To remove it all: delete `~/.config/quickshell`, `~/.config/systemd/user/hub.service` and
`~/.mozilla/native-messaging-hosts/hub.json`, then `systemctl --user daemon-reload`. The hub's data is in
`~/.local/state/hub`.
