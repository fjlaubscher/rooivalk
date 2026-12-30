import { PermissionFlagsBits } from 'discord.js';
import type {
  Attachment,
  Embed,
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
  CHANNEL_HISTORY_MAX_IMAGE_BYTES,
  CHANNEL_HISTORY_MAX_LIMIT,
  IMAGE_ATTACHMENT_CONTENT_TYPES,
  IMAGE_ATTACHMENT_EXTENSIONS,
} from '../../constants.ts';

const SNOWFLAKE = /^\d{17,20}$/;

const truncate = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, max).trimEnd()}…`;

const HISTORY_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.ReadMessageHistory,
] as const;

export type ChannelHistoryImageSource =
  'attachment' | 'embed_image' | 'embed_thumbnail';

export type ChannelHistoryImage = {
  url: string;
  source: ChannelHistoryImageSource;
  content_type: string | null;
};

export type ChannelHistoryImageInspection = {
  message_id: string;
  url: string;
  source: ChannelHistoryImageSource;
  content_type: string | null;
  loaded: boolean;
  error?: string;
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
  images: ChannelHistoryImage[];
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
  inspected_image?: ChannelHistoryImageInspection;
};

export type ChannelHistoryError = {
  error: string;
};

export type LoadedChannelHistoryImage = {
  url: string;
  source: ChannelHistoryImageSource;
  contentType: string;
  dataUrl: string;
};

export const clampHistoryLimit = (requested: unknown): number => {
  if (typeof requested !== 'number' || !Number.isFinite(requested)) {
    return CHANNEL_HISTORY_DEFAULT_LIMIT;
  }
  return Math.min(
    CHANNEL_HISTORY_MAX_LIMIT,
    Math.max(1, Math.trunc(requested)),
  );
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

const isImageAttachment = (attachment: Attachment): boolean => {
  const contentType = attachment.contentType
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();
  if (contentType) {
    return contentType.startsWith('image/');
  }

  const name = attachment.name?.toLowerCase() ?? '';
  return IMAGE_ATTACHMENT_EXTENSIONS.some((extension) =>
    name.endsWith(extension),
  );
};

const embedAssetContentType = (
  embed: Embed,
  asset: 'image' | 'thumbnail',
): string | null => {
  const data = (embed as { data?: Record<string, unknown> }).data;
  const rawData = data?.[asset] as { content_type?: unknown } | undefined;
  if (
    typeof rawData?.content_type === 'string' &&
    rawData.content_type.trim()
  ) {
    return rawData.content_type.trim().toLowerCase();
  }

  const value = embed[asset] as
    { contentType?: unknown; content_type?: unknown } | null | undefined;
  const candidate = value?.contentType ?? value?.content_type;
  if (typeof candidate === 'string' && candidate.trim()) {
    return candidate.trim().toLowerCase();
  }

  return null;
};

const serializeMessage = (message: Message): ChannelHistoryMessage => {
  const attachments = [...message.attachments.values()]
    .slice(0, CHANNEL_HISTORY_MAX_ATTACHMENTS)
    .map((attachment) => ({
      name: attachment.name ?? null,
      url: attachment.url,
      content_type: attachment.contentType ?? null,
    }));

  const images: ChannelHistoryImage[] = [];
  const seenImages = new Set<string>();
  const addImage = (image: ChannelHistoryImage): void => {
    const key = `${image.source}:${image.url}`;
    if (seenImages.has(key)) return;
    seenImages.add(key);
    images.push(image);
  };

  const embeds = message.embeds
    .slice(0, CHANNEL_HISTORY_MAX_EMBEDS)
    .flatMap((embed) => {
      const imageUrl = embed.image?.url?.trim();
      const thumbnailUrl = embed.thumbnail?.url?.trim();

      if (imageUrl) {
        addImage({
          url: imageUrl,
          source: 'embed_image',
          content_type: embedAssetContentType(embed, 'image'),
        });
      }
      if (thumbnailUrl) {
        addImage({
          url: thumbnailUrl,
          source: 'embed_thumbnail',
          content_type: embedAssetContentType(embed, 'thumbnail'),
        });
      }

      const parts = [embed.title, embed.description, embed.url]
        .map((part) => part?.trim())
        .filter((part): part is string => Boolean(part));
      if (parts.length > 0) {
        return [
          truncate(parts.join(' — '), CHANNEL_HISTORY_EMBED_TEXT_MAX_LENGTH),
        ];
      }

      // Image-only embeds carry no title/description/url, but still need a
      // non-empty marker so the model knows the embed exists.
      const mediaParts: string[] = [];
      if (imageUrl) mediaParts.push(`[embed_image] ${imageUrl}`);
      if (thumbnailUrl) mediaParts.push(`[embed_thumbnail] ${thumbnailUrl}`);
      return mediaParts.length > 0
        ? [
            truncate(
              mediaParts.join(' — '),
              CHANNEL_HISTORY_EMBED_TEXT_MAX_LENGTH,
            ),
          ]
        : [];
    });

  for (const attachment of [...message.attachments.values()].slice(
    0,
    CHANNEL_HISTORY_MAX_ATTACHMENTS,
  )) {
    if (!isImageAttachment(attachment)) continue;
    addImage({
      url: attachment.url,
      source: 'attachment',
      content_type: attachment.contentType ?? null,
    });
  }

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
    images,
    jump_url: jumpUrl(message),
  };
};

export const loadImageForVision = async (
  url: string,
): Promise<{ contentType: string; dataUrl: string }> => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Image URL is not valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Image URL must be http(s).');
  }

  let response: Response;
  try {
    response = await fetch(url);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'network error';
    throw new Error(`Image could not be fetched: ${detail}`);
  }
  if (!response.ok) {
    throw new Error(`Image fetch failed with HTTP ${response.status}.`);
  }

  const headerType =
    response.headers
      ?.get?.('content-type')
      ?.split(';')[0]
      ?.trim()
      .toLowerCase() ?? '';
  if (
    !(IMAGE_ATTACHMENT_CONTENT_TYPES as readonly string[]).includes(headerType)
  ) {
    throw new Error(
      `Unsupported image content type: ${headerType || 'unknown'}.`,
    );
  }

  const contentLength = Number(response.headers?.get?.('content-length'));
  if (
    Number.isFinite(contentLength) &&
    contentLength > CHANNEL_HISTORY_MAX_IMAGE_BYTES
  ) {
    throw new Error('Image is too large to load for inspection.');
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > CHANNEL_HISTORY_MAX_IMAGE_BYTES) {
    throw new Error('Image is too large to load for inspection.');
  }

  return {
    contentType: headerType,
    dataUrl: `data:${headerType};base64,${buffer.toString('base64')}`,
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
    inspectImage?: {
      messageId: unknown;
      url: unknown;
    } | null;
    onImageLoaded?: (image: LoadedChannelHistoryImage) => void;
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

  const inspectImage = options.inspectImage ?? null;
  if (inspectImage) {
    if (
      typeof inspectImage.messageId !== 'string' ||
      !SNOWFLAKE.test(inspectImage.messageId)
    ) {
      return {
        error:
          'inspect_message_id must be a Discord message id from this channel.',
      };
    }
    if (typeof inspectImage.url !== 'string' || !inspectImage.url.trim()) {
      return {
        error:
          'inspect_image_url must be an image URL from that message in the history output.',
      };
    }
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

  const limit = clampHistoryLimit(options.limit);
  const before =
    typeof options.before === 'string' && SNOWFLAKE.test(options.before)
      ? options.before
      : trigger.id;

  try {
    const fetched = await channel.messages.fetch({ limit, before });
    const chronological = [...fetched.values()].sort((a, b) => {
      const byTime = a.createdTimestamp - b.createdTimestamp;
      if (byTime !== 0) return byTime;
      const aId = BigInt(a.id);
      const bId = BigInt(b.id);
      return aId < bId ? -1 : aId > bId ? 1 : 0;
    });
    const messages = chronological.map(serializeMessage);
    const oldest = chronological[0];

    const result: ChannelHistoryResult = {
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

    if (!inspectImage) {
      return result;
    }

    const messageId = inspectImage.messageId as string;
    const requestedUrl = (inspectImage.url as string).trim();
    const message = messages.find((entry) => entry.id === messageId);
    if (!message) {
      return {
        error:
          'Selected message is not in this history page. Fetch it with read_channel_history first; the same channel and fetch limits apply.',
      };
    }

    const image = message.images.find((entry) => entry.url === requestedUrl);
    if (!image) {
      return {
        error:
          'Selected image URL was not found on that message in this history output.',
      };
    }

    try {
      const loaded = await loadImageForVision(image.url);
      options.onImageLoaded?.({
        url: image.url,
        source: image.source,
        contentType: loaded.contentType,
        dataUrl: loaded.dataUrl,
      });
      result.inspected_image = {
        message_id: message.id,
        url: image.url,
        source: image.source,
        content_type: loaded.contentType,
        loaded: true,
      };
    } catch (err) {
      result.inspected_image = {
        message_id: message.id,
        url: image.url,
        source: image.source,
        content_type: image.content_type,
        loaded: false,
        error: err instanceof Error ? err.message : 'Unknown error',
      };
    }

    return result;
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Unknown error';
    return { error: errorMessage };
  }
};
