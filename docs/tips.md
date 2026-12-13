# Tips

## Local Postgres

The development Postgres container only listens on localhost and requires a password from an untracked `.env` file:

```bash
cd ~/infra
cp env.example .env
zeditor --wait .env
podman compose up -d
```

Replace `change-me` before starting the container. Compose will fail with a clear error if `POSTGRES_PASSWORD` is
missing.

## SSH with named keys

```bash
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519_$(hostname) -C "$(hostname)"
```

## JetBrains Toolbox

Download the tarball from [jetbrains.com/toolbox-app](https://www.jetbrains.com/toolbox-app/), then:

```bash
sudo mkdir -p /opt/jetbrains-toolbox
sudo tar xzf jetbrains-toolbox-*.tar.gz -C /opt/jetbrains-toolbox --strip-components=1
/opt/jetbrains-toolbox/bin/jetbrains-toolbox
```

Toolbox creates its own `.desktop` entry and handles all IDE installations, so the launcher picks everything up
automatically.
