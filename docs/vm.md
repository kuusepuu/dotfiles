# VMs

QEMU/KVM with virt-manager. Set it up during the [install](install.md) with `bash install.sh --vm`, or later on its
own:

```bash
cd ~/dotfiles
bash setup-vm.sh
```

If KVM is unavailable, `install.sh --vm` still finishes the normal install, and the VM step says how to enable it.

`setup-vm.sh` checks hardware virtualization, installs QEMU, libvirt, virt-manager, dnsmasq and UEFI firmware, then
enables libvirt and the default VM network.

In virt-manager, use the **QEMU/KVM system** connection. It asks for your password when it connects, through
polkit-gnome, which Hyprland starts.

You are deliberately not in the `libvirt` group. libvirt's polkit rule lets its members use the root daemon without
a password, so the group is root for any program you run. For example, such a program could point a storage pool at
`/etc` and overwrite any file there. The password prompt keeps that step with you, as sudo does.

## TODO

- 
