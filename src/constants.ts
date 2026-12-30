import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DiscordCommandParams, WeatherLocation } from './types.ts';

export const IMAGE_ATTACHMENT_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
];

export const ALLOWED_ATTACHMENT_CONTENT_TYPES = [
  ...IMAGE_ATTACHMENT_CONTENT_TYPES,
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'application/json',
  'text/json',
  'text/csv',
  'application/csv',
  'text/tab-separated-values',
];

export const IMAGE_ATTACHMENT_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];

export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  ...IMAGE_ATTACHMENT_EXTENSIONS,
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.tsv',
];

// A referenced message is quoted into the prompt as a pointer, not as a
// document — Discord allows up to 4000 chars of content and unbounded embeds,
// which is far more than the model needs to know what the user is replying to.
export const REFERENCED_CONTENT_MAX_LENGTH = 500;
export const REFERENCED_EMBED_TEXT_MAX_LENGTH = 300;
export const MAX_REFERENCED_EMBEDS = 3;
export const MAX_REFERENCED_EMBED_IMAGES = 2;

export const DISCORD_MESSAGE_LIMIT = 2000;

// Channel-history tool: Discord's fetch page size is 100, so one call never
// asks for more than that. Content is clipped so a full page stays bounded.
export const CHANNEL_HISTORY_DEFAULT_LIMIT = 50;
export const CHANNEL_HISTORY_MAX_LIMIT = 100;
export const CHANNEL_HISTORY_CONTENT_MAX_LENGTH = 400;
export const CHANNEL_HISTORY_MAX_ATTACHMENTS = 5;
export const CHANNEL_HISTORY_MAX_EMBEDS = 3;
export const CHANNEL_HISTORY_EMBED_TEXT_MAX_LENGTH = 200;
// Cap for explicitly inspected history images fetched for vision input.
export const CHANNEL_HISTORY_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const CHANNEL_HISTORY_IMAGE_FETCH_TIMEOUT_MS = 10_000;

// OpenAI keeps stored responses for ~30 days. Anything older in our
// conversation_responses table is dead weight and can be pruned.
export const CONVERSATION_RESPONSE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DISCORD_COMMANDS = {
  IMAGE: 'image',
  WEATHER: 'weather',
  SYNC_STEAM: 'sync-steam',
  CLEAR: 'clear',
};

// Config file names for hot-swappable markdown configs
export const CONFIG_FILE_ERRORS = 'errors.md';
export const CONFIG_FILE_GREETINGS = 'greetings.md';
export const CONFIG_FILE_DISCORD_LIMIT = 'discord_limit.md';
export const CONFIG_FILE_PERMISSION_DENIED = 'permission_denied.md';
export const CONFIG_FILE_GATECRASHER = 'gatecrasher.md';
export const CONFIG_FILE_BOAST = 'boast.md';
export const CONFIG_FILE_INSTRUCTIONS = 'instructions.md';
export const CONFIG_FILE_PROFILES = 'profiles.json';
export const CONFIG_FILE_TOOL_ROLES = 'tool-roles.json';
export const CONFIG_FILE_MOTD = 'motd.md';
export const CONFIG_FILE_MOTD_IMAGE_PROMPT = 'motd-image-prompt.md';

// Each channel profile's instructions live in its own markdown file, addressed
// by profile name. Deployment-specific, separate from the default instructions.
export const getProfileInstructionsPath = (name: string): string =>
  `profiles/${name}.md`;
export const CONFIG_FILE_LEADERBOARD = 'leaderboard.md';
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Directory where config markdown files are located (relative to dist or src)
export const CONFIG_DIR = join(__dirname, '..', 'config');

// Yr related constants
export const YR_USER_AGENT = 'rooivalk github.com/fjlaubscher/rooivalk';

// Steam related constants
export const STEAM_USER_AGENT = 'rooivalk github.com/fjlaubscher/rooivalk';
export const STEAM_CC = 'ZA';

// Spotify related constants (Client Credentials — public catalogue lookup)
export const SPOTIFY_USER_AGENT = 'rooivalk github.com/fjlaubscher/rooivalk';
export const SPOTIFY_ACCOUNTS_BASE = 'https://accounts.spotify.com';
export const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

export const YR_COORDINATES: Record<string, WeatherLocation> = {
  BONNIEVALE: {
    name: 'Bonnievale, South Africa',
    latitude: -33.9255,
    longitude: 20.0827,
  },
  LAKESIDE: {
    name: 'Lakeside, South Africa',
    latitude: -34.0867,
    longitude: 18.4558,
  },
  TABLEVIEW: {
    name: 'Table View, South Africa',
    latitude: -33.8218,
    longitude: 18.4915,
  },
  GRAAFWATER: {
    name: 'Graafwater, South Africa',
    latitude: -32.15,
    longitude: 18.6,
  },
  DUBAI: {
    name: 'Dubai, United Arab Emirates',
    latitude: 25.2048,
    longitude: 55.2708,
  },
  GDANSK: {
    name: 'Gdańsk, Poland',
    latitude: 54.352,
    longitude: 18.6466,
  },
  TAMARIN: {
    name: 'Tamarin, Mauritius',
    latitude: -20.3378,
    longitude: 57.3751,
  },
};

type DiscordCommand = (typeof DISCORD_COMMANDS)[keyof typeof DISCORD_COMMANDS];

export const DISCORD_COMMAND_DEFINITIONS: Record<
  DiscordCommand,
  DiscordCommandParams
> = {
  [DISCORD_COMMANDS.IMAGE]: {
    description: 'Generate an image with @rooivalk!',
    parameters: [
      {
        name: 'prompt',
        description: 'Your prompt for the image',
        required: true,
      },
    ],
  },
  [DISCORD_COMMANDS.WEATHER]: {
    description: 'Get the weather with @rooivalk!',
    parameters: [
      {
        name: 'city',
        description: 'The city to get the weather for',
        required: true,
        choices: Object.keys(YR_COORDINATES).map((key) => ({
          name: YR_COORDINATES[key].name,
          value: key,
        })),
      },
    ],
  },
  [DISCORD_COMMANDS.SYNC_STEAM]: {
    description: 'Manually trigger a Steam app list sync.',
    parameters: [],
  },
  [DISCORD_COMMANDS.CLEAR]: {
    description:
      'Start a fresh conversation with Rooivalk (DMs only). Does not delete saved memories.',
    parameters: [],
  },
};

export const REQUIRED_ENV = [
  'DISCORD_STARTUP_CHANNEL_ID',
  'DISCORD_MOTD_CHANNEL_ID',
  'DISCORD_GUILD_ID',
  'DISCORD_APP_ID',
  'DISCORD_TOKEN',
  'OPENAI_API_KEY',
  'OPENAI_IMAGE_MODEL',
  'ROOIVALK_MOTD_CRON',
];
