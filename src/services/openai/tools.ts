import type OpenAI from 'openai';

import { YR_COORDINATES } from '../../constants.ts';
import { TOOL_NAMES } from '../chat/tool-names.ts';

export const QUERY_SQLITE_SCHEMA = {
  tables: [
    {
      name: 'conversation_responses',
      columns: ['type', 'ref_id', 'response_id', 'updated_at'],
      notes: "type is 'msg' or 'thread'; updated_at is unix epoch ms.",
    },
    {
      name: 'emoji_reactions',
      columns: [
        'id',
        'guild_id',
        'message_id',
        'channel_id',
        'message_author_id',
        'reactor_id',
        'emoji_id',
        'emoji_name',
        'emoji_animated',
        'created_at',
      ],
      notes: 'created_at is unix epoch ms. emoji_id is null for unicode emoji.',
    },
    {
      name: 'steam_apps',
      columns: [
        'appid',
        'name',
        'search_name',
        'last_modified',
        'price_change_number',
      ],
      notes: 'search_name is lowercased for matching.',
    },
    {
      name: 'steam_meta',
      columns: ['key', 'value'],
    },
  ],
  excluded: ['memories'],
  notes:
    "The 'memories' table is excluded — use the recall/remember/forget_memory tools instead.",
} as const;

export const FUNCTION_TOOLS: OpenAI.Responses.Tool[] = [
  {
    type: 'function',
    name: TOOL_NAMES.GET_WEATHER,
    description:
      'Get the current weather forecast for a specific city. Available cities are limited to a predefined set. Data is from yr.no under CC BY 4.0 — always include the attribution.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        city: {
          type: 'string',
          enum: Object.keys(YR_COORDINATES),
          description: 'The city to get the weather for',
        },
      },
      required: ['city'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.CREATE_THREAD,
    description:
      'Create a new Discord thread on the current message. Only use when explicitly asked to create a thread.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: ['string', 'null'],
          description:
            'Optional thread name (max 100 chars). If null, one will be auto-generated.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.REMEMBER,
    description:
      'Store a memory about the user who is currently talking to you. Use sparingly — only for durably useful facts (preferences, context, things they explicitly asked you to remember). Do NOT store conversational fluff.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'The fact or note to remember. One short sentence.',
        },
        kind: {
          type: ['string', 'null'],
          description:
            '`memory` (default, or null) for facts, events, one-off context fetched via `recall`. `preference` for stable traits that shape every reply (name, tone, hard nos). Use `preference` sparingly — injected on every turn. Cap: 5.',
        },
      },
      required: ['content', 'kind'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.RECALL,
    description:
      'Look up recent memories about the user currently talking to you. Always scoped to the speaker — you cannot recall another user\'s memories. Returns up to `limit` rows ordered most recent first. Only returns `memory` kind — preferences are already in context. Call it before saying "I don\'t know" to a question about the speaker.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        limit: {
          type: ['number', 'null'],
          description: 'Max rows to return (1-100). Null = default of 10.',
        },
      },
      required: ['limit'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.FORGET_MEMORY,
    description:
      'Delete a specific memory by id. Works for both `memory` and `preference` kind. Only the user the memory is about can delete it. Use when the speaker explicitly asks you to forget something — call `recall` first to find the id for memories; preferences are visible in context.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        memory_id: {
          type: 'number',
          description: 'The id of the memory row to delete.',
        },
      },
      required: ['memory_id'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.GET_GUILD_EVENTS,
    description:
      'Get scheduled Discord server events, optionally filtered by date range. Event times are stored in UTC — present them as SAST (UTC+2).',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        start_date: {
          type: ['string', 'null'],
          description:
            'Start date in ISO 8601 format (YYYY-MM-DD). Defaults to today if null.',
        },
        end_date: {
          type: ['string', 'null'],
          description:
            'End date in ISO 8601 format (YYYY-MM-DD). Defaults to 7 days from start if null.',
        },
      },
      required: ['start_date', 'end_date'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.RUN_BASH,
    description:
      'Run a read-only shell command on the server. Use to inspect source files, grep the codebase, or read PM2 logs when diagnosing issues. Sandboxed to the project directory — relative paths only for file commands.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description:
            'The command to run. Allowed prefixes: ls, cat, grep, find, head, tail, wc (relative paths only), pm2 logs rooivalk, pm2 status, pm2 show rooivalk.',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.GET_EMOJIS,
    description:
      'List all custom emojis available in this Discord server. Call this before using a custom emoji to get the correct <:name:id> tokens.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.REACT,
    description:
      'Add an emoji reaction to the triggering user message. Prefer this for simple acknowledgements (thanks, got it, ok, done, noted, saw it) when no substantive text reply is needed — leave your text reply empty when the reaction is the whole answer. Accepts a unicode emoji (👍, ✅, 👀, …) or a Discord custom token <:name:id> / <a:name:id> from get_emojis. Call get_emojis first when you need a guild custom emoji. In DMs only unicode works — guild custom emoji is unavailable there.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        emoji: {
          type: 'string',
          description:
            'Unicode emoji, or a custom Discord token <:name:id> / <a:name:id> from get_emojis.',
        },
      },
      required: ['emoji'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.GENERATE_IMAGE,
    description:
      "Generate an image inline as part of your reply. Use when the user explicitly asks for an image, drawing, picture, meme, or visual. Pass a self-contained prompt describing the image — the image model does not see the surrounding conversation. The generated image is attached to your Discord reply automatically; you don't need to embed a URL. You will be shown the result before you write your reply, so describe only what is actually in it. Your text reply can be short or empty when the image is the whole answer.",
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description:
            'A self-contained description of the image to generate. Be specific about subject, style, and composition.',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.DESCRIBE_SCHEMA,
    description:
      "Return the tables and columns available to query_sqlite. Call this first when you don't already know the layout; the result stays in conversation context so you only need it once per thread.",
    strict: true,
    parameters: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.QUERY_SQLITE,
    description:
      "Run a SELECT against the bot's SQLite. Call describe_schema first if you don't know the layout. SELECT or WITH only, single statement. The 'memories' table is off-limits — use recall/remember/forget_memory instead. Use ? placeholders and pass values in 'params'. Default 100 rows, max 500.",
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        sql: {
          type: 'string',
          description:
            'A single SQL statement. SELECT only — writes will fail.',
        },
        params: {
          type: ['array', 'null'],
          description:
            'Positional bind values for ? placeholders in sql. Null = no params. Each item must be a string, number, or null.',
          items: {
            type: ['string', 'number', 'null'],
          },
        },
      },
      required: ['sql', 'params'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.GET_GAME_LISTING,
    description:
      "Look up a game on a digital store and return its full listing: price, description, genres, release date, and platform availability. Use when the user asks about a game's price, store page, or availability. Put each game's store URL bare on the last line of that game's block, with no prose after it.",
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'The game name to search for. Be as specific as possible to avoid wrong matches.',
        },
        store: {
          type: 'string',
          enum: ['steam'],
          description: 'The store to query.',
        },
      },
      required: ['query', 'store'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.LOOKUP_SPOTIFY,
    description:
      'Look up a Spotify track, album, or playlist by URL/URI or free-text query. Use when a Spotify link or song/album/playlist question needs artist, album, or tracklist metadata — prefer this over guessing from a Discord embed title. When citing a track/album/playlist, put the Spotify URL bare on its own line.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['track', 'album', 'playlist'],
          description: 'What to look up.',
        },
        url: {
          type: ['string', 'null'],
          description:
            'A Spotify open.spotify.com URL or spotify: URI. Preferred when present.',
        },
        query: {
          type: ['string', 'null'],
          description:
            'Free-text search when there is no URL. Ignored when url is provided.',
        },
      },
      required: ['kind', 'url', 'query'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: TOOL_NAMES.READ_CHANNEL_HISTORY,
    description:
      'Read recent messages from the current Discord channel or thread. Always available when Rooivalk is talking in a channel or thread. Use when the user asks about the channel as a whole — summaries, spam review, what was posted, or finding a message. Only the channel this conversation is in can be read; you cannot target another channel. Returns author, timestamp, truncated content, attachment/embed metadata, normalized `images` with source type (embed_image, embed_thumbnail, attachment), message ids, and jump URLs. Default 50 messages, max 100. Pass `before` with `next_before` from a previous result to page further back. This tool only reads — it does not delete or moderate. When listing messages for the user, include the jump URL as a raw URL. A URL in `images` is only a finding, not something you can see. To actually view one image from a message in this result, pass its message id in `inspect_message_id` and its URL in `inspect_image_url`; the image is loaded as vision input for this turn using the same channel permissions and fetch limits. If the result reports the image could not be loaded, tell the user that rather than describing it.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        limit: {
          type: ['number', 'null'],
          description:
            'How many recent messages to fetch (1-100). Null = default of 50.',
        },
        before: {
          type: ['string', 'null'],
          description:
            'Fetch messages older than this message id. Null = older than the message that triggered this turn. Use `next_before` from a previous call to paginate.',
        },
        inspect_message_id: {
          type: ['string', 'null'],
          description:
            'Optional. Message id from the returned history whose image you explicitly want to visually inspect. Must be paired with inspect_image_url. Null = do not inspect an image.',
        },
        inspect_image_url: {
          type: ['string', 'null'],
          description:
            "Optional. Image URL copied from that message's normalized `images` list to load as vision input for this turn. Must be paired with inspect_message_id. Null = do not inspect an image.",
        },
      },
      required: ['limit', 'before', 'inspect_message_id', 'inspect_image_url'],
      additionalProperties: false,
    },
  },
];
