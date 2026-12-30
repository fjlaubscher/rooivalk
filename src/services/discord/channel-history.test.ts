import { Collection, PermissionFlagsBits } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CHANNEL_HISTORY_CONTENT_MAX_LENGTH,
  CHANNEL_HISTORY_DEFAULT_LIMIT,
  CHANNEL_HISTORY_MAX_IMAGE_BYTES,
} from '../../constants.ts';
import { createMockMessage } from '../../test-utils/createMockMessage.ts';
import {
  clampHistoryLimit,
  loadImageForVision,
  readChannelHistory,
} from './channel-history.ts';

const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);

const imageResponse = (
  bytes: Uint8Array,
  contentType: string,
  extras: { contentLength?: string; body?: ReadableStream<Uint8Array> } = {},
) => ({
  ok: true,
  status: 200,
  headers: new Headers({
    'content-type': contentType,
    ...(extras.contentLength ? { 'content-length': extras.contentLength } : {}),
  }),
  body: extras.body,
  arrayBuffer: async () =>
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
});

const HISTORY_PERMS = {
  has: (bits: bigint[]) =>
    bits.includes(PermissionFlagsBits.ViewChannel) &&
    bits.includes(PermissionFlagsBits.ReadMessageHistory),
};

function historyMessage(
  overrides: {
    id?: string;
    content?: string;
    createdTimestamp?: number;
    attachments?: Array<{
      name: string;
      url: string;
      contentType: string;
    }>;
    embeds?: Array<{
      title?: string;
      description?: string;
      url?: string;
      image?: { url: string; proxyURL?: string; content_type?: string };
      thumbnail?: { url: string; proxyURL?: string; content_type?: string };
    }>;
  } = {},
) {
  const attachments = new Collection<
    string,
    { name: string; url: string; contentType: string }
  >();
  for (const [index, attachment] of (overrides.attachments ?? []).entries()) {
    attachments.set(String(index), attachment);
  }

  return {
    id: overrides.id ?? '111111111111111111',
    content: overrides.content ?? 'hello',
    createdTimestamp: overrides.createdTimestamp ?? 1_700_000_000_000,
    createdAt: new Date(overrides.createdTimestamp ?? 1_700_000_000_000),
    guildId: 'guild-id',
    channelId: 'test-channel-id',
    author: {
      id: 'author-id',
      bot: false,
      displayName: 'Poster',
      username: 'poster',
    },
    attachments,
    embeds: overrides.embeds ?? [],
  };
}

function guildTrigger(
  fetchImpl: (opts: { limit: number; before: string }) => unknown,
  permOverrides: {
    requesterHas?: boolean;
    botHas?: boolean;
    member?: unknown;
  } = {},
) {
  const requesterHas = permOverrides.requesterHas ?? true;
  const botHas = permOverrides.botHas ?? true;
  const requester = { id: 'user-id' };
  const bot = { id: 'bot-id' };

  return createMockMessage({
    id: '999999999999999999',
    member:
      permOverrides.member === undefined ? requester : permOverrides.member,
    guild: {
      id: 'guild-id',
      members: {
        me: bot,
        fetch: vi.fn(),
        fetchMe: vi.fn(),
      },
    },
    channel: {
      id: 'test-channel-id',
      name: 'apps',
      isThread: () => false,
      isDMBased: () => false,
      isTextBased: () => true,
      permissionsFor: (member: { id: string }) => {
        if (member.id === 'user-id') {
          return requesterHas ? HISTORY_PERMS : { has: () => false };
        }
        if (member.id === 'bot-id') {
          return botHas ? HISTORY_PERMS : { has: () => false };
        }
        return { has: () => false };
      },
      messages: {
        fetch: vi.fn().mockImplementation(fetchImpl),
      },
    },
  });
}

describe('clampHistoryLimit', () => {
  it('defaults when the model omits a usable limit', () => {
    expect(clampHistoryLimit(null)).toBe(CHANNEL_HISTORY_DEFAULT_LIMIT);
    expect(clampHistoryLimit('50')).toBe(CHANNEL_HISTORY_DEFAULT_LIMIT);
  });

  it('clamps to the global cap and to at least 1', () => {
    expect(clampHistoryLimit(250)).toBe(100);
    expect(clampHistoryLimit(0)).toBe(1);
    expect(clampHistoryLimit(12.9)).toBe(12);
  });
});

describe('readChannelHistory', () => {
  it('returns chronological messages with jump links from the current channel', async () => {
    const newer = historyMessage({
      id: '222222222222222222',
      content: 'second',
      createdTimestamp: 2,
    });
    const older = historyMessage({
      id: '111111111111111111',
      content: 'first',
      createdTimestamp: 1,
      attachments: [
        {
          name: 'shot.png',
          url: 'https://cdn.example/shot.png',
          contentType: 'image/png',
        },
      ],
      embeds: [{ title: 'App', description: 'A listing', url: 'https://ex' }],
    });
    const fetched = new Collection<string, ReturnType<typeof historyMessage>>([
      [newer.id, newer],
      [older.id, older],
    ]);
    const trigger = guildTrigger(async () => fetched);

    const result = await readChannelHistory(trigger, {
      limit: 2,
      before: null,
    });

    expect(trigger.channel.messages.fetch).toHaveBeenCalledWith({
      limit: 2,
      before: '999999999999999999',
    });
    expect(result).toMatchObject({
      channel: { id: 'test-channel-id', name: 'apps', kind: 'channel' },
      requested: 2,
      returned: 2,
      order: 'oldest_first',
      next_before: '111111111111111111',
    });
    if ('error' in result) throw new Error('expected history');
    expect(result.messages.map((m) => m.content)).toEqual(['first', 'second']);
    expect(result.messages[0]!.jump_url).toBe(
      'https://discord.com/channels/guild-id/test-channel-id/111111111111111111',
    );
    expect(result.messages[0]!.attachments).toEqual([
      {
        name: 'shot.png',
        url: 'https://cdn.example/shot.png',
        content_type: 'image/png',
      },
    ]);
    expect(result.messages[0]!.embeds[0]).toContain('App');
  });

  it('preserves an image-only embed with no title or description', async () => {
    const msg = historyMessage({
      content: '',
      embeds: [
        {
          image: {
            url: 'https://cdn.discordapp.com/attachments/channel/media/rooivalk_0.jpeg?ex=1',
            content_type: 'image/jpeg',
          },
        },
      ],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));

    const result = await readChannelHistory(trigger, {
      limit: 1,
      before: null,
    });

    if ('error' in result) throw new Error('expected history');
    expect(result.messages[0]!.images).toEqual([
      {
        url: 'https://cdn.discordapp.com/attachments/channel/media/rooivalk_0.jpeg?ex=1',
        source: 'embed_image',
        content_type: 'image/jpeg',
      },
    ]);
    expect(result.messages[0]!.embeds[0]).toContain('[embed_image]');
    expect(result.messages[0]!.embeds[0]).toContain('rooivalk_0.jpeg');
  });

  it('normalizes image attachments and embed thumbnails with their source', async () => {
    const msg = historyMessage({
      content: '',
      attachments: [
        {
          name: 'shot.png',
          url: 'https://cdn.example/shot.png',
          contentType: 'image/png',
        },
        {
          name: 'notes.txt',
          url: 'https://cdn.example/notes.txt',
          contentType: 'text/plain',
        },
      ],
      embeds: [
        {
          title: 'Link',
          thumbnail: {
            url: 'https://cdn.example/thumb.webp',
            content_type: 'image/webp',
          },
        },
      ],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));

    const result = await readChannelHistory(trigger, {
      limit: 1,
      before: null,
    });

    if ('error' in result) throw new Error('expected history');
    expect(result.messages[0]!.images).toEqual([
      {
        url: 'https://cdn.example/thumb.webp',
        source: 'embed_thumbnail',
        content_type: 'image/webp',
      },
      {
        url: 'https://cdn.example/shot.png',
        source: 'attachment',
        content_type: 'image/png',
      },
    ]);
    expect(result.messages[0]!.attachments).toHaveLength(2);
  });

  it('leaves a text-only message with no images', async () => {
    const msg = historyMessage({ content: 'just words' });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));

    const result = await readChannelHistory(trigger, {
      limit: 1,
      before: null,
    });

    if ('error' in result) throw new Error('expected history');
    expect(result.messages[0]!.content).toBe('just words');
    expect(result.messages[0]!.embeds).toEqual([]);
    expect(result.messages[0]!.attachments).toEqual([]);
    expect(result.messages[0]!.images).toEqual([]);
  });

  it('loads an explicitly selected image for vision input', async () => {
    const url = 'https://cdn.discordapp.com/attachments/c/m/rooivalk_0.jpeg';
    const msg = historyMessage({
      content: '',
      embeds: [{ image: { url, content_type: 'image/jpeg' } }],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));
    const fetchMock = vi
      .fn()
      .mockResolvedValue(imageResponse(JPEG_BYTES, 'image/jpeg'));
    vi.stubGlobal('fetch', fetchMock);
    const onImageLoaded = vi.fn();

    try {
      const result = await readChannelHistory(trigger, {
        limit: 1,
        before: null,
        inspectImage: { messageId: msg.id, url },
        onImageLoaded,
      });

      if ('error' in result) throw new Error('expected history');
      expect(result.inspected_image).toMatchObject({
        message_id: msg.id,
        url,
        source: 'embed_image',
        content_type: 'image/jpeg',
        loaded: true,
      });
      expect(onImageLoaded).toHaveBeenCalledWith({
        url,
        source: 'embed_image',
        contentType: 'image/jpeg',
        dataUrl: `data:image/jpeg;base64,${Buffer.from(JPEG_BYTES).toString('base64')}`,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports a load failure without pretending the image was seen', async () => {
    const url = 'https://cdn.discordapp.com/attachments/c/m/missing.png';
    const msg = historyMessage({
      content: '',
      embeds: [{ image: { url, content_type: 'image/png' } }],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
      }),
    );
    const onImageLoaded = vi.fn();

    try {
      const result = await readChannelHistory(trigger, {
        limit: 1,
        before: null,
        inspectImage: { messageId: msg.id, url },
        onImageLoaded,
      });

      if ('error' in result) throw new Error('expected history');
      expect(onImageLoaded).not.toHaveBeenCalled();
      expect(result.inspected_image).toMatchObject({
        url,
        loaded: false,
      });
      expect(result.inspected_image?.error).toContain('404');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses to inspect a URL that is not on the selected message', async () => {
    const msg = historyMessage({
      content: '',
      embeds: [
        {
          image: {
            url: 'https://cdn.example/real.png',
            content_type: 'image/png',
          },
        },
      ],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    try {
      const result = await readChannelHistory(trigger, {
        limit: 1,
        before: null,
        inspectImage: {
          messageId: msg.id,
          url: 'https://evil.example/other.png',
        },
      });

      expect(result).toEqual({
        error:
          'Selected image URL was not found on that message in this history output.',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not fetch image bytes while only listing history', async () => {
    const msg = historyMessage({
      content: '',
      embeds: [
        {
          image: {
            url: 'https://cdn.discordapp.com/attachments/c/m/shot.jpeg',
            content_type: 'image/jpeg',
          },
        },
      ],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    try {
      const result = await readChannelHistory(trigger, {
        limit: 1,
        before: null,
      });

      if ('error' in result) throw new Error('expected history');
      expect(result.messages[0]!.images).toHaveLength(1);
      expect(result.inspected_image).toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not fetch when the selected message is outside this history page', async () => {
    const msg = historyMessage({
      content: '',
      embeds: [
        {
          image: {
            url: 'https://cdn.discordapp.com/attachments/c/m/shot.jpeg',
          },
        },
      ],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    try {
      const result = await readChannelHistory(trigger, {
        limit: 1,
        before: null,
        inspectImage: {
          messageId: '222222222222222222',
          url: 'https://cdn.discordapp.com/attachments/c/m/shot.jpeg',
        },
      });

      expect(result).toEqual({
        error:
          'Selected message is not in this history page. Fetch it with read_channel_history first; the same channel and fetch limits apply.',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fetches Discord proxy URLs for external embed images', async () => {
    const origin = 'https://evil.example/pic.png';
    const proxy =
      'https://images-ext-1.discordapp.net/external/hash/https/evil.example/pic.png';
    const msg = historyMessage({
      content: '',
      embeds: [{ image: { url: origin, proxyURL: proxy } }],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));
    const fetchMock = vi
      .fn()
      .mockResolvedValue(imageResponse(PNG_BYTES, 'image/png'));
    vi.stubGlobal('fetch', fetchMock);
    const onImageLoaded = vi.fn();

    try {
      const result = await readChannelHistory(trigger, {
        limit: 1,
        before: null,
        inspectImage: { messageId: msg.id, url: origin },
        onImageLoaded,
      });

      if ('error' in result) throw new Error('expected history');
      expect(fetchMock).toHaveBeenCalledWith(
        proxy,
        expect.objectContaining({ redirect: 'manual' }),
      );
      expect(result.inspected_image).toMatchObject({
        url: origin,
        loaded: true,
        content_type: 'image/png',
      });
      expect(onImageLoaded).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses to fetch a non-Discord image URL even when it is on the message', async () => {
    const url = 'https://evil.example/internal.png';
    const msg = historyMessage({
      content: '',
      embeds: [{ image: { url, content_type: 'image/png' } }],
    });
    const trigger = guildTrigger(async () => new Collection([[msg.id, msg]]));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onImageLoaded = vi.fn();

    try {
      const result = await readChannelHistory(trigger, {
        limit: 1,
        before: null,
        inspectImage: { messageId: msg.id, url },
        onImageLoaded,
      });

      if ('error' in result) throw new Error('expected history');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(onImageLoaded).not.toHaveBeenCalled();
      expect(result.inspected_image).toMatchObject({
        url,
        loaded: false,
        error: 'Image URL is not a Discord media URL.',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('orders same-millisecond messages by snowflake id', async () => {
    const older = historyMessage({
      id: '111111111111111111',
      content: 'older',
      createdTimestamp: 1_000,
    });
    const newer = historyMessage({
      id: '222222222222222222',
      content: 'newer',
      createdTimestamp: 1_000,
    });
    // Discord returns newest first.
    const fetched = new Collection([
      [newer.id, newer],
      [older.id, older],
    ]);
    const trigger = guildTrigger(async () => fetched);

    const result = await readChannelHistory(trigger, {
      limit: 2,
      before: null,
    });

    if ('error' in result) throw new Error('expected history');
    expect(result.messages.map((m) => m.content)).toEqual(['older', 'newer']);
    expect(result.next_before).toBe('111111111111111111');
  });

  it('truncates long message content', async () => {
    const long = 'x'.repeat(CHANNEL_HISTORY_CONTENT_MAX_LENGTH + 25);
    const msg = historyMessage({ content: long });
    const fetched = new Collection([[msg.id, msg]]);
    const trigger = guildTrigger(async () => fetched);

    const result = await readChannelHistory(trigger, {
      limit: 1,
      before: null,
    });

    if ('error' in result) throw new Error('expected history');
    expect(result.messages[0]!.content.endsWith('…')).toBe(true);
    expect(result.messages[0]!.content.length).toBeLessThanOrEqual(
      CHANNEL_HISTORY_CONTENT_MAX_LENGTH + 1,
    );
  });

  it('pages further back when before is a message id', async () => {
    const trigger = guildTrigger(async () => new Collection());

    await readChannelHistory(trigger, {
      limit: 10,
      before: '111111111111111111',
    });

    expect(trigger.channel.messages.fetch).toHaveBeenCalledWith({
      limit: 10,
      before: '111111111111111111',
    });
  });

  it('refuses to fetch when the requester cannot read history', async () => {
    const trigger = guildTrigger(async () => new Collection(), {
      requesterHas: false,
    });

    const result = await readChannelHistory(trigger, {
      limit: 10,
      before: null,
    });

    expect(result).toEqual({
      error:
        'You do not have permission to read message history in this channel.',
    });
    expect(trigger.channel.messages.fetch).not.toHaveBeenCalled();
  });

  it('refuses to fetch when the bot cannot read history', async () => {
    const trigger = guildTrigger(async () => new Collection(), {
      botHas: false,
    });

    const result = await readChannelHistory(trigger, {
      limit: 10,
      before: null,
    });

    expect(result).toEqual({
      error:
        'I do not have permission to read message history in this channel.',
    });
    expect(trigger.channel.messages.fetch).not.toHaveBeenCalled();
  });

  it('rejects a malformed before cursor without fetching', async () => {
    const trigger = guildTrigger(async () => new Collection());

    const result = await readChannelHistory(trigger, {
      limit: 10,
      before: 'not-a-snowflake',
    });

    expect(result).toEqual({
      error: 'before must be a Discord message id, or null.',
    });
    expect(trigger.channel.messages.fetch).not.toHaveBeenCalled();
  });

  it('reads a DM without guild permission checks', async () => {
    const msg = historyMessage({ content: 'dm note' });
    const fetched = new Collection([[msg.id, msg]]);
    const trigger = createMockMessage({
      id: '999999999999999999',
      guild: null,
      member: null,
      channel: {
        id: 'dm-channel',
        isThread: () => false,
        isDMBased: () => true,
        isTextBased: () => true,
        messages: { fetch: vi.fn().mockResolvedValue(fetched) },
      },
    });

    const result = await readChannelHistory(trigger, {
      limit: 5,
      before: null,
    });

    if ('error' in result) throw new Error('expected history');
    expect(result.channel.kind).toBe('dm');
    expect(result.messages[0]!.content).toBe('dm note');
  });
});

describe('loadImageForVision', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects http and non-Discord hosts before fetching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      loadImageForVision('http://cdn.discordapp.com/attachments/c/m/a.png'),
    ).rejects.toThrow('Discord media URL');
    await expect(
      loadImageForVision('https://127.0.0.1/secret.png'),
    ).rejects.toThrow('Discord media URL');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects redirects instead of following them', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 302,
        headers: new Headers({ location: 'https://evil.example/x.png' }),
      }),
    );

    await expect(
      loadImageForVision('https://cdn.discordapp.com/attachments/c/m/a.png'),
    ).rejects.toThrow('redirected');
  });

  it('enforces the size limit while streaming without Content-Length', async () => {
    const chunk = new Uint8Array(CHANNEL_HISTORY_MAX_IMAGE_BYTES + 1);
    chunk.set(PNG_BYTES);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk);
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(imageResponse(PNG_BYTES, 'image/png', { body })),
    );

    await expect(
      loadImageForVision('https://cdn.discordapp.com/attachments/c/m/a.png'),
    ).rejects.toThrow('too large');
  });

  it('rejects a mismatched or unsupported payload even with an image content type', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          imageResponse(Uint8Array.from([0x00, 0x01, 0x02]), 'image/png'),
        ),
    );

    await expect(
      loadImageForVision('https://cdn.discordapp.com/attachments/c/m/a.png'),
    ).rejects.toThrow('not a supported PNG, JPEG, or WebP');
  });

  it('accepts WebP bytes from a Discord media host', async () => {
    const webp = Uint8Array.from([
      0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(imageResponse(webp, 'image/webp')),
    );

    await expect(
      loadImageForVision('https://media.discordapp.net/attachments/c/m/a.webp'),
    ).resolves.toMatchObject({ contentType: 'image/webp' });
  });
});
