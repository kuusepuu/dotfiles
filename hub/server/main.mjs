// @ts-check
// hub: activity tracking for the Quickshell bar. Started and stopped from the bar (systemd user unit).
import { mkdir } from "node:fs/promises";
import { EXT_SOCKET, SHELL_SOCKET, SOCKET_DIR } from "#shared/protocol.mjs";
import { serveExtension, serveShell } from "./clients.mjs";
import { loadConfig } from "./config.mjs";
import { openDb } from "./db.mjs";
import { watchHyprland } from "./sources/hypr.mjs";
import { SteamNames } from "./sources/steam.mjs";
import { State } from "./state.mjs";
import { Tracker } from "./tracker.mjs";
import { log } from "./util.mjs";

const env = process.env;
const runtime = env.XDG_RUNTIME_DIR;
if (!runtime) throw new Error("XDG_RUNTIME_DIR is not set");
// systemd creates both (RuntimeDirectory=, StateDirectory=); the fallbacks are for running it by hand
const sockDir = env.RUNTIME_DIRECTORY ?? `${runtime}/${SOCKET_DIR}`;
const dataDir = env.STATE_DIRECTORY ?? `${env.XDG_STATE_HOME ?? `${env.HOME}/.local/state`}/hub`;
// Steam's default library, where hub.service lets the hub read the app manifests and nothing else
const steamApps = `${env.HOME}/.local/share/Steam/steamapps`;

// Resolves on the first SIGTERM/SIGINT. Listening for them also stops Node from exiting on its own.
const { promise: stopped, resolve: stop } = Promise.withResolvers();
process.once("SIGTERM", stop).once("SIGINT", stop);

{
    // Everything the hub holds is registered here as it is created. Leaving this block, on a signal or on
    // a startup error, disposes it all in reverse: the listeners close, Hyprland is let go, the tracker
    // writes the open interval, and only then does the database close.
    await using stack = new AsyncDisposableStack();

    await mkdir(sockDir, { recursive: true, mode: 0o700 });
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const config = loadConfig();
    const db = stack.use(openDb(`${dataDir}/hub.db`));
    // Steam games are recorded by name. Time recorded under the window class (before a game's manifest could be
    // read, or before the hub named games) is moved to the name now.
    const steam = new SteamNames(steamApps);
    for (const app of db.apps()) {
        const name = await steam.name(app);
        if (name !== app) db.rename(app, name);
    }
    // A range key is computed when a client first asks for it. Only clients call refresh, and they can't
    // connect before the listeners below exist, by which time the tracker does.
    const state = new State({ current: null, site: null }, { refresh: (key) => tracker.publish(key) });
    const tracker = stack.use(new Tracker(db, state, config.browsers));

    const ac = new AbortController();
    const hypr = watchHyprland(runtime, async (cls) => tracker.setFocus(cls && await steam.name(cls)), ac.signal);
    stack.defer(() => (ac.abort(), hypr));

    stack.use(await serveShell(
        `${sockDir}/${SHELL_SOCKET}`,
        state,
        (idle, since) => tracker.setIdle(idle, since),
        // With no shell connected nobody reports idleness, so stop assuming it
        (n) => n === 0 && tracker.setIdle(false),
    ));
    stack.use(await serveExtension(`${sockDir}/${EXT_SOCKET}`, state, (domain, playing) => tracker.setTab(domain, playing)));

    log("hub", `up: ${sockDir}, ${dataDir}/hub.db`);
    await stopped;
}

log("hub", "stopped");
// Nothing should be left to keep the process alive; if something is, don't hang the bar's "Stopping…"
setTimeout(() => process.exit(0), 1000).unref();
