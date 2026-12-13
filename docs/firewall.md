# Firewall

[`nftables/etc/nftables.conf`](../nftables/etc/nftables.conf) is copied to `/etc/nftables.conf` by install.sh. It is
not stowed, because it's a system file.

- **Inbound**: default deny. Only replies to your own connections get in, plus ping (rate-limited), IPv6 neighbor
  discovery, DHCP, and DNS/DHCP from VMs on `virbr0`. Other unicast traffic is rejected, so LAN connections fail fast
  instead of hanging.
- **Forwarded**: new connections from the LAN are never routed in to the VMs.
- **Podman's published ports**: rootless Podman listens on them as an ordinary host process, so the inbound default
  deny covers them, even ones published on `0.0.0.0`. They stay reachable from this machine.
- **Outbound**: unfiltered.
- **libvirt**: the file only owns the `inet host` table, and its forward chain has policy accept, so libvirt's own
  table keeps deciding about its traffic. Never run `nft flush ruleset`: it also wipes libvirt's rules until it
  restarts.

## Changing it

Opt-in rules (Steam Remote Play, VM access to host services, exposing one Podman port to the LAN, drop logging)
are commented out in the file. Uncomment the ones you need and apply:

```bash
sudo install -m644 ~/dotfiles/nftables/etc/nftables.conf /etc/nftables.conf
sudo systemctl restart nftables          # replaces only the inet host table
sudo nft list table inet host            # counters show what got dropped
sudo nft destroy table inet host         # instant rollback, libvirt unaffected
```

To check a change without root: `unshare -rn nft -c -f ~/dotfiles/nftables/etc/nftables.conf`.
