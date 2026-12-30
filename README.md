![github](https://github.com/user-attachments/assets/cfcc082b-5809-4d82-a537-5d1c44c36d1d)

> Artwork by [Pieter Jordaan](https://www.thisisender.com/)

# Rooivalk

A Discord bot powered by OpenAI. Responds to mentions and replies, threads its own conversations, and exposes tools the model can invoke directly.

## v2.0.0

The headline quality-of-life change for v2.0.0 is **channel history**. Mention Rooivalk in any channel or thread and ask it to read recent messages — for example, “look at the last 100 messages and list the spam” — instead of tagging it on each post. This is a global capability: it is not gated by profile or channel, so it is available by default for any user or profile. Like every tool, it is unrestricted unless explicitly listed under a role in `config/tool-roles.json`. The model calls `read_channel_history`, which only reads the channel or thread the mention was sent in, checks that both you and the bot can see that channel and read its history, and returns truncated messages with jump URLs. Default is 50 messages unless asked, hard cap 100 per call. The bot already uses the Message Content intent; no new privileged intent is required. The bot role still needs Read Message History in channels you want it to inspect.

## Features

- **Chat & reasoning** via the OpenAI Responses API. Conversation continuity is handled server-side through `previous_response_id`; per-conversation ids live in SQLite (`conversation_responses`).
- **Image generation** via OpenAI `gpt-image-1`, exposed as a slash command and as the `generate_image` function tool so the model can produce images inline.
- **Threads**: replying to a bot message auto-creates a thread; the bot responds to everything inside threads it owns.
- **Per-user memory** in SQLite — the model can `remember`, `recall`, and `forget` facts. Capped preference set is injected on every turn.
- **Tools**: weather (Yr.no), Steam store lookups, ad-hoc SQLite querying of the bot's own data, sandboxed `run_bash` for log/source inspection, server-event lookup, and `read_channel_history` so a mention can ask about recent messages in the current channel or thread.
- **Channel history**: mention the bot and ask about the channel as a whole. Not gated by profile or channel; role-gated only if listed in `config/tool-roles.json`. See [v2.0.0](#v200).
- **Daily MOTD** with AI-generated city artwork; Peapix (Bing image of the day) as a fallback.
- **Hot-reloadable config** — edit `config/*.md` or `config/tool-roles.json` and changes take effect without redeploying.

### Rooivalk in action

https://github.com/user-attachments/assets/f2ba3afe-4aca-4ac9-bb5b-852aa8277518

## Setup

### Prerequisites

- [Node.js](https://nodejs.org/) v24+
- [pnpm](https://pnpm.io/) v10.x
- Discord bot token ([guide](https://discord.com/developers/applications))
- OpenAI API key ([guide](https://platform.openai.com/account/api-keys))

### Installation

```sh
git clone https://github.com/fjlaubscher/rooivalk.git
cd rooivalk
pnpm install
cp .env.example .env   # fill in credentials
pnpm start
```

Key env vars:

| Variable                                                 | Description                                                                                                                                                                                                                |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DISCORD_TOKEN` / `DISCORD_GUILD_ID` / `DISCORD_APP_ID`  | Discord bot credentials                                                                                                                                                                                                    |
| `DISCORD_STARTUP_CHANNEL_ID` / `DISCORD_MOTD_CHANNEL_ID` | Startup announcement and MOTD post target                                                                                                                                                                                  |
| `OPENAI_API_KEY` + `OPENAI_MODEL`                        | Chat / reasoning credentials and model                                                                                                                                                                                     |
| `OPENAI_IMAGE_MODEL`                                     | Image generation model                                                                                                                                                                                                     |
| `ROOIVALK_MOTD_CRON`                                     | Cron expression for the daily MOTD (e.g. `"0 8 * * *"`)                                                                                                                                                                    |
| `ROOIVALK_DB_PATH`                                       | SQLite path (default `./data/rooivalk.db`)                                                                                                                                                                                 |
| `STEAM_API_KEY`                                          | Required for the nightly Steam catalogue sync that backs `get_game_listing`                                                                                                                                                |
| `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`            | Optional; enables the `lookup_spotify` tool (Client Credentials). In Dev Mode, playlist track lists are only returned for playlists the app user owns/collaborates on — shared playlists often come back as metadata only. |

### Services

Each service has its own `AGENTS.md`:

- `src/services/openai` — OpenAI chat + image generation
- `src/services/chat` — channel-profile chat services (per-channel behaviours)
- `src/services/rooivalk` — message processing, tool dispatch, MOTD
- `src/services/discord` — Discord API integration and thread handling
- `src/services/memory` — SQLite-backed memory + conversation-id store
- `src/services/yr` — Yr.no weather
- `src/services/steam` — Steam store + nightly app catalogue sync
- `src/services/spotify` — Spotify catalogue lookup (`lookup_spotify`)
- `src/services/peapix` — Bing image-of-the-day fallback for MOTD
- `src/services/cron` — scheduled jobs
- `src/config` — hot-reloadable markdown config

For architecture and conventions, see [AGENTS.md](./AGENTS.md).

### Prompt tuning

- `config/instructions.md` is the live system prompt. Hot-reloaded.
- Placeholders: `{{CURRENT_DATE}}` (ISO date) and `{{VERSION}}` (package version). Custom emoji come from the `get_emojis` tool, not a placeholder.
- `LOG_LEVEL=debug` emits per-request prompt metrics.
- Channel-specific behaviours are declared as profiles in `config/profiles.json` (copy `config/profiles.example.json`); each profile's instructions live in `config/profiles/<name>.md` and it may override the model. Channel history is not a profile setting — it is on by default and only gated if listed in `config/tool-roles.json`.

### CI/CD

- `.github/workflows/test.yml` — Prettier + Vitest on every push/PR to `main`.
- `.github/workflows/deploy.yml` — rsync + PM2 restart on `main` after tests pass. PM2 runs via `ecosystem.config.cjs` for timestamped logs and managed restarts.

## License

MIT

![rooivalk](https://github.com/user-attachments/assets/e579da64-fe84-4483-9686-32c65dd23acb)

> Generated by @rooivalk.
