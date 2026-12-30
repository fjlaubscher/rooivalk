# Chat Service Agent Guidelines

## Overview

The `chat` module builds the channel-routed chat services and names the two surfaces the rest of the codebase depends on. [`OpenAIService`](../openai/AGENTS.md) is the only provider:

- `ChatService = OpenAIService` — the chat surface (`createResponse`, `generateThreadName`, `reloadConfig`).
- `ImageService = OpenAIService` — the image surface (`createImage`, `generateMotdImagePrompt`, `reloadConfig`).

The aliases are kept because `RooivalkService` holds a chat handle and an image handle that mean different things, even though both are the same class today.

`RooivalkService` constructs its default chat and image services with `new OpenAIService(config)` directly — there is no factory.

## `createProfileChatServices(config)`

Builds one chat service per entry in `config.profiles`, keyed by profile `name`, and returns them as a `Map<string, ChatService>`. Each service swaps in the profile's instructions (via `OpenAIService`'s `instructionsSelector` constructor option) and its `model` override; everything else stays at the default.

A profile is skipped (with a warning) when its instructions file is missing. Skipping a profile means `RooivalkService` falls back to the default chat service for that channel.

`RooivalkService` selects a profile per incoming message via `matchProfile` (channel match — with thread inheritance through `channel.parentId` — plus the profile's optional role gate) and looks up the corresponding service in the map.

## Channel Profiles

Channel-specific behaviour is declarative config, not code. Profiles live in `config/profiles.json` (deployment-specific, gitignored; see `config/profiles.example.json`). Each profile is a [`Profile`](../../types.ts):

| Field       | Required | Meaning                                                         |
| ----------- | -------- | --------------------------------------------------------------- |
| `name`      | yes      | Label, service map key, and instructions file basename          |
| `channelId` | yes      | Channel the profile applies to (threads inherit via `parentId`) |
| `roleId`    | no       | When set, the message author must hold this role to match       |
| `model`     | no       | Model override; falls back to `OPENAI_MODEL`                    |

A profile's instructions are loaded from `config/profiles/<name>.md`, resolved from its `name`. Adding a behaviour is two files and no code: a profile entry plus its `config/profiles/<name>.md` instructions (see `config/profiles/example.md`). The field-hospital behaviour is one such profile — an OpenAI profile with its own model override and a `field-hospital.md` instructions file.

The config watcher picks up changes to top-level `config/*.md` files plus `config/tool-roles.json` (it watches `CONFIG_DIR` non-recursively). Editing a profile's instructions under `config/profiles/` requires a restart — as does adding or removing a profile (services are built once at construction).

## Conversation Continuity

The Responses API holds conversation state server-side; clients chain turns by passing the previous response id. `RooivalkService` looks up the prior id in SQLite (`conversation_responses`) before each call and stores the new id afterwards. There is no manual transcript reconstruction. An aged-out id yields a 404, which `OpenAIService` retries once without the chain.

## Shared Tool Names

`tool-names.ts` is the single source of truth for tool name string constants. The function-tool schema lives in `src/services/openai/tools.ts`.

When adding a new tool:

1. Add the name constant to `src/services/chat/tool-names.ts`
2. Add the tool definition to `src/services/openai/tools.ts`
3. Handle the name in `src/services/rooivalk/tool-executor.ts`

`read_channel_history` is a global tool: it is not gated by profile or channel, so it is available by default whenever Rooivalk is mentioned, in any channel or thread. It still follows the normal role-based permissions in `config/tool-roles.json` — listing it under a role restricts it to holders of that role like any other tool. It lets the model fetch recent messages from the channel or thread the triggering mention was sent in. It never accepts a channel id. Guild reads require View Channel + Read Message History for both the requester and the bot. Caps, truncation, and pagination live in `src/services/discord/channel-history.ts`. History results list image URLs as findings only; the model must pass `inspect_message_id` and `inspect_image_url` to load one image as vision input.

## MOTD Image Prompt

`motd-image-prompt.ts` holds the request logic for the daily MOTD image prompt.

- `generateMotdImagePrompt(client, model, instructions, location, style, subject)`
  — runs the request against the OpenAI client and returns the prompt, or `null`
  on error / empty output so callers can fall back to a stored prompt.

`location`, `style`, and `subject` are chosen **deterministically by the caller**
(`MemoryService.pickMotdSelection()`, see `src/services/memory/AGENTS.md`) and
sent as the model input. The model's only job is to render that fixed
combination into vivid prose — it must not pick its own style or subject. This
is deliberate: letting the model choose is what made it default to the same
style (e.g. "retro travel poster") every day. Variety now comes from code, not
from instructing the model to avoid things.

The system instructions are **not** hardcoded — they live in
`config/motd-image-prompt.md` and are hot-reloaded into `config.motdImagePrompt`
like every other `config/*.md` file (see [`loader.ts`](../../config/loader.ts)).
Editing that file changes the prompt with no redeploy.

The `location` is the configured place string passed through verbatim — it may
be a city, a suburb, or a full place name (e.g. `Sea Point, Cape Town`).
`OpenAIService.generateMotdImagePrompt(location, style, subject)` is a thin
wrapper that supplies the client, `requireChatModel()`, and
`this._config.motdImagePrompt`. `RooivalkService` consumes it via the
`ImageService` alias (see `src/services/rooivalk/AGENTS.md`).

## Role-Based Tool Permissions

Tool access can be gated by Discord role, independent of channel profiles.
`config/tool-roles.json` (deployment-specific, gitignored; see
`tool-roles.example.json`) maps a role id to the tool names its holders may use:

```json
{ "<role_id>": ["run_bash", "query_sqlite", "describe_schema"] }
```

A tool listed under any role is restricted — only members holding a role that
grants it may invoke it. Tools listed nowhere are unrestricted. The gate is
channel-independent, so it applies in every channel whether or not a channel
profile matches.

Enforcement lives in `buildToolExecutor`
(`src/services/rooivalk/tool-executor.ts`), which exposes a `deniedMessage(name)`
check. Before running a batch of tool calls, the `OpenAIService` tool loop
preflights every call: if any is gated for the
caller it refuses the whole turn — replying with a random line from
`config/permission_denied.md` (via `DiscordService.getRooivalkResponse`) instead
of running any tool or letting the model narrate the refusal. Preflighting
before dispatch means no side-effecting tool (e.g. `create_thread`) runs when a
later call in the same batch is denied.

Both config files hot-reload. `permission_denied.md` is a top-level `config/*.md`
file, picked up like the other message lists. The watcher also watches
`tool-roles.json` specifically: the permission map is read live per message (via
`buildToolExecutor` reading `this._config.toolRoles`), so an edit takes effect on
the next message with no service reconstruction — unlike `profiles.json`, whose
chat services are built once at construction. The loader fails closed, so a
malformed or half-saved edit makes the reload throw and the last good permission
map is kept.
