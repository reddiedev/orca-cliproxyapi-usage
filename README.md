# CLIProxyAPI Usage Bar

An [Orca](https://github.com/stablyai/orca) plugin that shows each [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) Claude account's **5-hour and weekly quota** in Orca's status bar and a sidebar panel, like the Auth Files page in CLIProxyAPI's own panel.

```
CPA alice 17% 5h · 37% wk | bob 25% 5h · 8% wk
```

<p align="center">
  <img src="docs/screenshots/panel-quota-dark.png" alt="Sidebar panel, dark theme: one card per account with 5-hour and weekly progress bars" width="300">
  <img src="docs/screenshots/panel-quota-light.png" alt="Sidebar panel, light theme" width="300">
</p>

<sub>Mock data with test accounts. The last card shows what an account looks like when Anthropic rate-limits the quota request.</sub>

- **Status bar:** one item with every account's percent used. Hover for each account's reset countdowns.
- **Sidebar panel ("CLIProxyAPI"):** a card per account with 5h and weekly progress bars, reset times and a Refresh button. The management key is entered here.
- It reads quota, not request counts. Nothing is drained from CLIProxyAPI's usage queue, so it can run next to other dashboards and works whether or not `usage-statistics-enabled` is on.

## How it works

Every 5 minutes (setting `pollSeconds`, 60 to 3600) the plugin:

1. lists accounts with `GET /v8/management/credentials` (falls back to `/v0/management/auth-files`),
2. for each Claude account asks CLIProxyAPI to call Anthropic's `/api/oauth/usage` through `POST /v8/management/requests/api-call` (falls back to `/v0/management/api-call`). CLIProxyAPI substitutes that account's own token, so your management key never reaches Anthropic.

Each poll is one real request to Anthropic per account.

## Requirements

- Orca 1.4.248 or later.
- CLIProxyAPI with the management API enabled (`management.secret-key` set) and at least one Claude OAuth account. Only Claude accounts are shown.
- The plaintext management key. The config file only holds its hash, so you type it into the panel once; it is kept in Orca's encrypted plugin secrets (needs an OS keyring).

## Install

```sh
orca-ide plugin install https://github.com/reddiedev/orca-cliproxyapi-usage
```

Orca first shows what the plugin can do and a fingerprint; re-run with `--approve <fingerprint>` once you have read it. The plugin runs as a `trusted-worker`: its own Node.js process with your user's access, so install it only from sources you trust. It asks for `storage:own`, `secrets:own` and `settings:own`.

Then open the **CLIProxyAPI** panel in the right sidebar and save your management key. In Settings, set the CLIProxyAPI URL if it is not `http://127.0.0.1:8317`. Plain `http://` is accepted only for localhost; use `https://` for a remote server (which also needs `management.allow-remote: true`).

## Good to know

- **Failed management logins get your IP banned.** CLIProxyAPI bans an IP, localhost included, after five failed attempts. When the server refuses the key, the plugin stops sending it until you save a new one.
- The key is sent only to the URL it was saved for, never follows redirects, and is never logged.
- Percentages are Anthropic's *used* values. CLIProxyAPI's Auth Files page shows the same windows as percent *left*.
- A status bar item cannot draw a popover or bars (Orca's plugin API has no such surface), which is why the detail view is a sidebar panel.

## Development

```sh
orca-ide plugin test .           # unit tests (Node)
orca-ide plugin dev load .       # load into a running Orca
```

Logic is in `src/quota.ts` and `src/client.ts` (plain Node, tested), Orca wiring in `src/worker.ts`, the UI in `src/panel.tsx`.

## Prior art and credits

- [aNNdii/orca-cliproxyapi-quota](https://github.com/aNNdii/orca-cliproxyapi-quota) tracks token and request counts from CLIProxyAPI's usage queue. This plugin is separate, written from scratch, and shows account quota instead.
- Built on [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) by router-for-me and [Orca](https://github.com/stablyai/orca) by Stably. This project is not affiliated with either.

## License

[MIT](LICENSE) © 2026 reddiedev
