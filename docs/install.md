# Install

From the Arch ISO to the full desktop. For the shell alone on an existing Hyprland setup, see [shell.md](shell.md).

## 1. Download the ISO

Go to <https://archlinux.org/download/> and download the latest ISO from a mirror near you.

```
archlinux-YYYY.MM.DD-x86_64.iso
```

## 2. Verify integrity

Download the checksum file from the same mirror page, then verify:

```bash
sha256sum -c sha256sums.txt --ignore-missing
```

Optionally verify the PGP signature:

```bash
gpg --keyserver-options auto-key-retrieve --verify archlinux-YYYY.MM.DD-x86_64.iso.sig
```

## 3. Write to USB

Find your USB drive with `lsblk`, then write the ISO. Replace `/dev/sdc` with your actual device.

```bash
sudo dd if=archlinux-YYYY.MM.DD-x86_64.iso of=/dev/sdc bs=4M status=progress oflag=sync
sync
```

## 4. Boot from USB

1. Plug in the USB and reboot.
2. Enter your firmware/BIOS (usually Del, F2, or F12 during POST).
3. Disable Secure Boot (or enroll the Arch certificate if your board supports it).
4. Set the USB as the first boot device and save.
5. At the Arch boot menu, select **Arch Linux install medium (x86_64, UEFI)**.

## 5. Run archinstall

Once the live environment loads, run:

```bash
archinstall
```

Use the following settings:

| Option                   | Value                                                                                 |
|--------------------------|---------------------------------------------------------------------------------------|
| Archinstall language     | English                                                                               |
| Locales                  | `en_US.UTF-8`, `us`                                                                   |
| Mirrors and repositories | Pick your region, enable the `multilib` repository (install.sh needs it, for Steam)   |
| Disk configuration       | Best-effort default layout → select your drive → ext4, no separate home partition     |
| Swap                     | zram: `enabled`, zstd                                                                 |
| Bootloader               | Bootloader: Limine, UKI: up to you, Removable: enabled                                |
| Kernels                  | linux                                                                                 |
| Hostname                 | `archlinux`                                                                           |
| Authentication           | Root password: set one, User account: add name/password, add to sudo                  |
| Profile                  | **Minimal** (no desktop: install.sh handles everything)                               |
| Applications             | Audio: pipewire, firewall: leave empty (install.sh sets up nftables), others whatever |
| Network                  | Network Manager (default backend)                                                     |
| Pacman                   | Color: True                                                                           |
| Additional packages      | `git`, `nano`                                                                         |
| Timezone                 | Yours                                                                                 |

Select **Install**, wait for it to finish, then **reboot** and remove the USB.

## 6. Log in and clone the dotfiles

Log in as your user on the TTY, then clone this repo:

```bash
git clone https://github.com/kuusepuu/dotfiles.git ~/dotfiles
```

## 7. Run install.sh

```bash
cd ~/dotfiles
bash install.sh
```

This will:

- Install all packages listed in `packages.txt` via pacman
- Stow all config directories into `~` with GNU Stow
- Set up the Quickshell shell and its hub with `setup-shell.sh` (see [shell.md](shell.md))
- Set fish as the default shell
- Copy greetd system files to `/etc/greetd/` and enable `greetd.service`
- Enable oo7's user service and install greetd PAM integration for keyring unlocking
- Install the nftables firewall to `/etc/nftables.conf` and enable `nftables.service` (see [firewall.md](firewall.md))
- Enable Bluetooth, LACT, and CUPS (Podman is rootless and needs no service)
- Run `mise install` to download all language runtimes

`bash install.sh --vm` also sets up QEMU/KVM and virt-manager at the end (see [vm.md](vm.md)).

## 8. Reboot

```bash
reboot
```

greetd + tuigreet will appear on VT1. Select the **Hyprland** session and log in.

## After installing

- **Monitors**: the config targets `DP-1` at 2560×1440@144 Hz and `DP-2` at 1920×1080@144 Hz. Edit
  `~/.config/hypr/monitors.lua` to match your setup.
- **Keyboard layouts**: `us` and `ee` (Estonian), toggled with Alt+Shift. Edit `~/.config/hypr/input.lua` to change.
- **Idle and lock**: Hypridle locks the session after 20 minutes and powers displays off after 25 minutes. Activity
  powers the displays back on; idle time never suspends the machine.
- **mise runtimes**: `mise install` fetches Node.js (LTS), Go, Rust, Python, Java 25, Kotlin, .NET, and usage. This
  takes a while on first run; see [`mise/README.md`](../mise/README.md) for common commands.
