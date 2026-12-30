import { PermissionFlagsBits } from 'discord.js';
import type {
  GuildMember,
  Message,
  PermissionsBitField,
  TextBasedChannel,
} from 'discord.js';

import {
  CHANNEL_HISTORY_CONTENT_MAX_LENGTH,
  CHANNEL_HISTORY_DEFAULT_LIMIT,
  CHANNEL_HISTORY_EMBED_TEXT_MAX_LENGTH,
  CHANNEL_HISTORY_MAX_ATTACHMENTS,
  CHANNEL_HISTORY_MAX_EMBEDS,
  CHANNEL_HISTORY_MAX_LIMIT,
} from '../../constants.ts';
import type { Profile } from '../../types.ts';

const SNOWFLAKE = /^\d{17,20}$/;

const truncate = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, max).trimEnd()}…`;

const HISTORY_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.ReadMessageHistory,
] as const;

export type ChannelHistorySettings = {
  enabled: boolean;
  maxMessages: number;
};

export type ChannelHistoryMessage = {
  id: string;
  author: string;
  author_id: string;
  bot: boolean;
  timestamp: string;
  content: string;
  attachments: Array<{
    name: string | null;
    url: string;
    content_type: string | null;
  }>;
  embeds: string[];
  jump_url: string;
};

export type ChannelHistoryResult = {
  channel: {
    id: string;
    name: string | null;
    kind: 'channel' | 'thread' | 'dm';
  };
  requested: number;
  returned: number;
  order: 'oldest_first';
  next_before: string | null;
  messages: ChannelHistoryMessage[];
};

export type ChannelHistoryError = {
  error: string;
};

/**
 * History reading is on unless a matching profile sets `readHistory: false`.
 * `historyLimit` on that profile caps how many messages one call may return.
 */
export const resolveChannelHistorySettings = (
  profile: Profile | undefined,
): ChannelHistorySettings => {
  const rawLimit = profile?.historyLimit ?? CHANNEL_HISTORY_MAX_LIMIT;
  const maxMessages = Math.min(
    CHANNEL_HISTORY_MAX_LIMIT,
    Math.max(1, Math.trunc(rawLimit)),
  );

  return {
    enabled: profile?.readHistory !== false,
    maxMessages,
  };
};

export const clampHistoryLimit = (
  requested: unknown,
  maxMessages: number,
): number => {
  const fallback = Math.min(CHANNEL_HISTORY_DEFAULT_LIMIT, maxMessages);
  if (typeof requested !== 'number' || !Number.isFinite(requested)) {
    return fallback;
  }
  return Math.min(maxMessages, Math.max(1, Math.trunc(requested)));
};

const jumpUrl = (message: Message): string => {
  const guildId = message.guildId ?? '@me';
  return `https://discord.com/channels/${guildId}/${message.channelId}/${message.id}`;
};

const channelKind = (
  channel: TextBasedChannel,
): ChannelHistoryResult['channel']['kind'] => {
  if (channel.isThread()) return 'thread';
  if (channel.isDMBased()) return 'dm';
  return 'channel';
};

const channelName = (channel: TextBasedChannel): string | null =>
  'name' in channel && channel.name ? channel.name : null;

const permissionsFor = (
  channel: TextBasedChannel,
  member: GuildMember,
): PermissionsBitField | null => {
  if (!('permissionsFor' in channel)) {
    return null;
  }
  return channel.permissionsFor(member);
};

const canReadHistory = (
  channel: TextBasedChannel,
  member: GuildMember,
): boolean => {
  const perms = permissionsFor(channel, member);
  return Boolean(perms?.has([...HISTORY_PERMISSIONS]));
};

const serializeMessage = (message: Message): ChannelHistoryMessage => {
  const attachments = [...message.attachments.values()]
    .slice(0, CHANNEL_HISTORY_MAX_ATTACHMENTS)
    .map((attachment) => ({
      name: attachment.name ?? null,
      url: attachment.url,
      content_type: attachment.contentType ?? null,
    }));

  const embeds = message.embeds
    .slice(0, CHANNEL_HISTORY_MAX_EMBEDS)
    .flatMap((embed) => {
      const parts = [embed.title, embed.description, embed.url]
        .map((part) => part?.trim())
        .filter((part): part is string => Boolean(part));
      if (parts.length === 0) return [];
      return [
        truncate(parts.join(' — '), CHANNEL_HISTORY_EMBED_TEXT_MAX_LENGTH),
      ];
    });

  return {
    id: message.id,
    author: message.author.displayName ?? message.author.username,
    author_id: message.author.id,
    bot: message.author.bot,
    timestamp: message.createdAt.toISOString(),
    content: truncate(
      message.content ?? '',
      CHANNEL_HISTORY_CONTENT_MAX_LENGTH,
    ),
    attachments,
    embeds,
    jump_url: jumpUrl(message),
  };
};

const resolveRequester = async (
  message: Message<boolean>,
): Promise<GuildMember | null> => {
  if (message.member) return message.member;
  if (!message.guild) return null;
  try {
    return await message.guild.members.fetch(message.author.id);
  } catch {
    return null;
  }
};

const resolveBotMember = async (
  message: Message<boolean>,
): Promise<GuildMember | null> => {
  const guild = message.guild;
  if (!guild) return null;
  if (guild.members.me) return guild.members.me;
  try {
    return await guild.members.fetchMe();
  } catch {
    return null;
  }
};

/**
 * Fetches recent messages from the channel the triggering message was sent in.
 * Never reads a different channel: the model cannot pass a channel id.
 *
 * Guild reads fail closed unless both the requester and the bot have View
 * Channel and Read Message History. DMs skip the guild permission check.
 */
export const readChannelHistory = async (
  trigger: Message<boolean>,
  options: {
    limit: unknown;
    before: unknown;
    maxMessages: number;
  },
): Promise<ChannelHistoryResult | ChannelHistoryError> => {
  const channel = trigger.channel;
  if (!channel?.isTextBased() || !('messages' in channel)) {
    return { error: 'This channel does not support message history.' };
  }

  if (
    options.before !== null &&
    options.before !== undefined &&
    (typeof options.before !== 'string' || !SNOWFLAKE.test(options.before))
  ) {
    return { error: 'before must be a Discord message id, or null.' };
  }

  if (trigger.guild) {
    const requester = await resolveRequester(trigger);
    if (!requester || !canReadHistory(channel, requester)) {
      return {
        error:
          'You do not have permission to read message history in this channel.',
      };
    }

    const botMember = await resolveBotMember(trigger);
    if (!botMember || !canReadHistory(channel, botMember)) {
      return {
        error:
          'I do not have permission to read message history in this channel.',
      };
    }
  }

  const limit = clampHistoryLimit(options.limit, options.maxMessages);
  const before =
    typeof options.before === 'string' && SNOWFLAKE.test(options.before)
      ? options.before
      : trigger.id;

  try {
    const fetched = await channel.messages.fetch({ limit, before });
    const chronological = [...fetched.values()].sort(
      (a, b) => a.createdTimestamp - b.createdTimestamp,
    );
    const messages = chronological.map(serializeMessage);
    const oldest = chronological[0];

    return {
      channel: {
        id: channel.id,
        name: channelName(channel),
        kind: channelKind(channel),
      },
      requested: limit,
      returned: messages.length,
      order: 'oldest_first',
      next_before: messages.length === limit && oldest ? oldest.id : null,
      messages,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Unknown error';
    return { error: errorMessage };
  }
};
