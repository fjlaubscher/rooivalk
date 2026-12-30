import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from 'vitest';

import OpenAIService from './index.ts';
import { MOCK_CONFIG } from '../../test-utils/mock.ts';
import type { AttachmentForPrompt } from '../../types.ts';

const responsesCreateMock = vi.fn();
const imagesGenerateMock = vi.fn();

vi.mock('openai', () => {
  class OpenAIErrorMock extends Error {}
  class APIErrorMock extends OpenAIErrorMock {
    status: number;
    error: unknown;
    constructor(status: number, errorBody: unknown, message: string) {
      super(message);
      this.status = status;
      this.error = errorBody;
    }
  }
  class OpenAIMock {
    responses = { create: responsesCreateMock };
    images = { generate: imagesGenerateMock };
    static OpenAIError = OpenAIErrorMock;
    static APIError = APIErrorMock;
  }
  return { default: OpenAIMock };
});

import OpenAI from 'openai';

let service: OpenAIService;
let errorSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  errorSpy.mockRestore();
  logSpy.mockRestore();
});

beforeEach(() => {
  vi.clearAllMocks();
  responsesCreateMock.mockReset();
  imagesGenerateMock.mockReset();
  vi.stubGlobal('process', {
    env: {
      OPENAI_API_KEY: 'key',
      OPENAI_MODEL: 'model',
      OPENAI_IMAGE_MODEL: 'image',
    },
  });
  service = new OpenAIService(MOCK_CONFIG);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('OpenAIService', () => {
  describe('createResponse', () => {
    it('returns output text on success', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        id: 'resp-1',
        output_text: 'test response',
        output: [],
      });
      const result = await service.createResponse('test user', 'hi');
      expect(result).toMatchObject({
        type: 'text',
        content: 'test response',
        base64Images: [],
        responseId: 'resp-1',
        contextLost: false,
      });
    });

    it('strips web_search citation markers from output', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text:
          'Dungeons 3 runs on Windows, Mac, and Linux. 【cite_turn0search0】 Genres: Simulation. 【cite_turn0search1】',
        output: [],
      });
      const result = await service.createResponse('test user', 'hi');
      expect(result.content).toBe(
        'Dungeons 3 runs on Windows, Mac, and Linux. Genres: Simulation.',
      );
    });

    it('includes attachments in the request payload', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'test response',
        output: [],
      });

      const attachments: AttachmentForPrompt[] = [
        {
          url: 'https://example.com/image.png',
          kind: 'image',
          name: 'image.png',
          contentType: 'image/png',
        },
        {
          url: 'https://example.com/data.txt',
          kind: 'file',
          name: 'data.txt',
          contentType: 'text/plain',
        },
      ];

      await service.createResponse('test user', 'hi', null, attachments);

      expect(responsesCreateMock).toHaveBeenCalledTimes(1);
      const callArgs = responsesCreateMock.mock.calls[0]![0];
      const userEntry = callArgs.input.find(
        (entry: any) => entry.role === 'user',
      );

      expect(userEntry).toBeDefined();
      expect(userEntry.content).toEqual([
        { type: 'input_text', text: '[Discord message from test user]\nhi' },
        {
          type: 'input_image',
          image_url: 'https://example.com/image.png',
          detail: 'auto',
        },
        {
          type: 'input_text',
          text: 'Attachment (name=data.txt, type=text/plain): https://example.com/data.txt',
        },
      ]);
    });

    it('sends PDF attachments as input_file with file_url', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'test response',
        output: [],
      });

      const attachments: AttachmentForPrompt[] = [
        {
          url: 'https://cdn.discordapp.com/attachments/doc.pdf',
          kind: 'pdf',
          name: 'doc.pdf',
          contentType: 'application/pdf',
        },
      ];

      await service.createResponse('test user', 'read this', null, attachments);

      expect(responsesCreateMock).toHaveBeenCalledTimes(1);
      const callArgs = responsesCreateMock.mock.calls[0]![0];
      const userEntry = callArgs.input.find(
        (entry: any) => entry.role === 'user',
      );

      expect(userEntry.content).toEqual([
        {
          type: 'input_text',
          text: '[Discord message from test user]\nread this',
        },
        {
          type: 'input_file',
          file_url: 'https://cdn.discordapp.com/attachments/doc.pdf',
        },
        {
          type: 'input_text',
          text: 'PDF attachment name=doc.pdf',
        },
      ]);
    });

    it('feeds a generated image back to the model before it writes its reply', async () => {
      responsesCreateMock
        .mockResolvedValueOnce({
          id: 'resp-tool',
          output_text: '',
          output: [
            {
              type: 'function_call',
              name: 'generate_image',
              call_id: 'call-1',
              arguments: JSON.stringify({ prompt: 'a rooivalk at dawn' }),
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'resp-final',
          output_text: 'Here it is.',
          output: [],
        });

      const toolExecutor = Object.assign(
        vi.fn().mockResolvedValue({
          output: JSON.stringify({ status: 'ok' }),
          base64Image: 'BASE64DATA',
        }),
        { deniedMessage: () => null },
      );

      const result = await service.createResponse(
        'test user',
        'draw me something',
        null,
        null,
        toolExecutor as any,
      );

      expect(result.base64Images).toEqual(['BASE64DATA']);
      expect(responsesCreateMock).toHaveBeenCalledTimes(2);

      const followUpInput = responsesCreateMock.mock.calls[1]![0].input;
      expect(followUpInput).toContainEqual({
        type: 'function_call_output',
        call_id: 'call-1',
        output: JSON.stringify({ status: 'ok' }),
      });

      const imageTurn = followUpInput.find(
        (entry: any) => entry.role === 'user',
      );
      expect(imageTurn).toBeDefined();
      expect(imageTurn.content).toContainEqual({
        type: 'input_image',
        image_url: 'data:image/jpeg;base64,BASE64DATA',
        detail: 'low',
      });
    });

    it('feeds a tool-returned vision image into the follow-up turn', async () => {
      responsesCreateMock
        .mockResolvedValueOnce({
          id: 'resp-tool',
          output_text: '',
          output: [
            {
              type: 'function_call',
              name: 'read_channel_history',
              call_id: 'call-vision',
              arguments: JSON.stringify({
                limit: 1,
                before: null,
                inspect_message_id: '111111111111111111',
                inspect_image_url: 'https://cdn.example/history.png',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'resp-final',
          output_text: 'It shows a helicopter.',
          output: [],
        });

      const toolExecutor = Object.assign(
        vi.fn().mockResolvedValue({
          output: JSON.stringify({ inspected_image: { loaded: true } }),
          visionImages: [{ url: 'data:image/png;base64,SEEN', detail: 'auto' }],
        }),
        { deniedMessage: () => null },
      );

      await service.createResponse(
        'test user',
        'what was in that image?',
        null,
        null,
        toolExecutor as any,
      );

      const followUpInput = responsesCreateMock.mock.calls[1]![0].input;
      const visionTurn = followUpInput.find(
        (entry: any) => entry.role === 'user',
      );
      expect(visionTurn).toBeDefined();
      expect(visionTurn.content).toContainEqual({
        type: 'input_image',
        image_url: 'data:image/png;base64,SEEN',
        detail: 'auto',
      });
    });

    it('does not add a vision turn when history inspection failed to load', async () => {
      responsesCreateMock
        .mockResolvedValueOnce({
          id: 'resp-tool',
          output_text: '',
          output: [
            {
              type: 'function_call',
              name: 'read_channel_history',
              call_id: 'call-vision-fail',
              arguments: JSON.stringify({
                limit: 1,
                before: null,
                inspect_message_id: '111111111111111111',
                inspect_image_url: 'https://cdn.discordapp.com/missing.png',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'resp-final',
          output_text: 'I could not load that image.',
          output: [],
        });

      const toolExecutor = Object.assign(
        vi.fn().mockResolvedValue({
          output: JSON.stringify({
            inspected_image: { loaded: false, error: 'HTTP 404' },
          }),
        }),
        { deniedMessage: () => null },
      );

      await service.createResponse(
        'test user',
        'what was in that image?',
        null,
        null,
        toolExecutor as any,
      );

      const followUpInput = responsesCreateMock.mock.calls[1]![0].input;
      expect(followUpInput.some((entry: any) => entry.role === 'user')).toBe(
        false,
      );
    });

    it('does not add an image turn when no tool generated one', async () => {
      responsesCreateMock
        .mockResolvedValueOnce({
          id: 'resp-tool',
          output_text: '',
          output: [
            {
              type: 'function_call',
              name: 'get_weather',
              call_id: 'call-1',
              arguments: '{}',
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'resp-final',
          output_text: 'Sunny.',
          output: [],
        });

      const toolExecutor = Object.assign(
        vi.fn().mockResolvedValue({ output: '{"temp":21}' }),
        { deniedMessage: () => null },
      );

      await service.createResponse(
        'test user',
        'weather?',
        null,
        null,
        toolExecutor as any,
      );

      const followUpInput = responsesCreateMock.mock.calls[1]![0].input;
      expect(followUpInput.some((entry: any) => entry.role === 'user')).toBe(
        false,
      );
    });

    it('embeds the speaker identity in the user turn, not a system message', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'ok',
        output: [],
      });

      await service.createResponse('Alice', 'hi');

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      expect(callArgs.input.some((entry: any) => entry.role === 'system')).toBe(
        false,
      );
      const userEntry = callArgs.input.find(
        (entry: any) => entry.role === 'user',
      );
      expect(userEntry.content[0]).toEqual({
        type: 'input_text',
        text: '[Discord message from Alice]\nhi',
      });
    });

    it('does not tag rooivalk-authored prompts with a speaker line', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'ok',
        output: [],
      });

      await service.createResponse('rooivalk', 'generate the motd');

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      const userEntry = callArgs.input.find(
        (entry: any) => entry.role === 'user',
      );
      expect(userEntry.content[0]).toEqual({
        type: 'input_text',
        text: 'generate the motd',
      });
    });

    it('throws OpenAI error message', async () => {
      responsesCreateMock.mockRejectedValueOnce(
        new (OpenAI as any).OpenAIError('bad'),
      );
      await expect(service.createResponse('test user', 'hi')).rejects.toThrow(
        'bad',
      );
      expect(errorSpy).toHaveBeenCalled();
    });

    it('throws generic error', async () => {
      responsesCreateMock.mockRejectedValueOnce(new Error('fail'));
      await expect(service.createResponse('test user', 'hi')).rejects.toThrow(
        'Error creating chat completion',
      );
    });

    it('replaces date placeholder when building instructions', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-01-02T00:00:00Z'));
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'ok',
        output: [],
      });

      try {
        await service.createResponse('test user', 'hi');

        const callArgs = responsesCreateMock.mock.calls[0]![0];
        expect(callArgs.instructions).toContain('2025-01-02');
      } finally {
        vi.useRealTimers();
      }
    });

    it('passes previousResponseId through to the OpenAI client', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        id: 'resp-2',
        output_text: 'ok',
        output: [],
      });

      const result = await service.createResponse(
        'test user',
        'hi',
        'resp-prev',
      );

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      expect(callArgs.previous_response_id).toBe('resp-prev');
      expect(result.responseId).toBe('resp-2');
      expect(result.contextLost).toBe(false);
    });

    it('omits previous_response_id when none is provided', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        id: 'resp-1',
        output_text: 'ok',
        output: [],
      });

      await service.createResponse('test user', 'hi');

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      expect(callArgs.previous_response_id).toBeUndefined();
    });

    it('sends the explicit store policy on every chat and retry call', async () => {
      const apiError = new (OpenAI as any).APIError(
        404,
        { param: 'previous_response_id' },
        'not found',
      );
      responsesCreateMock.mockRejectedValueOnce(apiError);
      responsesCreateMock.mockResolvedValueOnce({
        id: 'resp-fresh',
        output_text: 'starting over',
        output: [],
      });

      await service.createResponse('test user', 'hi', 'gone');

      expect(responsesCreateMock).toHaveBeenCalledTimes(2);
      for (const call of responsesCreateMock.mock.calls) {
        expect(call[0].store).toBe(true);
      }
    });

    it('sends the explicit store policy on tool-loop follow-ups', async () => {
      responsesCreateMock
        .mockResolvedValueOnce({
          id: 'resp-tool',
          output_text: '',
          output: [
            {
              type: 'function_call',
              name: 'get_weather',
              call_id: 'call-1',
              arguments: '{}',
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'resp-final',
          output_text: 'Sunny.',
          output: [],
        });

      const toolExecutor = Object.assign(
        vi.fn().mockResolvedValue({ output: '{"temp":21}' }),
        { deniedMessage: () => null },
      );

      await service.createResponse(
        'test user',
        'weather?',
        null,
        null,
        toolExecutor as any,
      );

      expect(responsesCreateMock).toHaveBeenCalledTimes(2);
      for (const call of responsesCreateMock.mock.calls) {
        expect(call[0].store).toBe(true);
      }
    });

    it('retries without previous_response_id when the prior id is missing', async () => {
      const apiError = new (OpenAI as any).APIError(
        404,
        { param: 'previous_response_id' },
        'not found',
      );

      responsesCreateMock.mockRejectedValueOnce(apiError);
      responsesCreateMock.mockResolvedValueOnce({
        id: 'resp-fresh',
        output_text: 'starting over',
        output: [],
      });

      const result = await service.createResponse('test user', 'hi', 'gone');

      expect(responsesCreateMock).toHaveBeenCalledTimes(2);
      const retryArgs = responsesCreateMock.mock.calls[1]![0];
      expect(retryArgs.previous_response_id).toBeUndefined();
      expect(result.contextLost).toBe(true);
      expect(result.responseId).toBe('resp-fresh');
    });

    it('propagates reacted from a successful react tool call', async () => {
      responsesCreateMock
        .mockResolvedValueOnce({
          id: 'resp-tool',
          output_text: '',
          output: [
            {
              type: 'function_call',
              name: 'react',
              call_id: 'call-react',
              arguments: JSON.stringify({ emoji: '👍' }),
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'resp-final',
          output_text: '',
          output: [],
        });

      const toolExecutor = Object.assign(
        vi.fn().mockResolvedValue({
          output: JSON.stringify({ ok: true, emoji: '👍' }),
          reacted: true,
        }),
        { deniedMessage: () => null },
      );

      const result = await service.createResponse(
        'test user',
        'thanks',
        null,
        null,
        toolExecutor as any,
      );

      expect(result.reacted).toBe(true);
      expect(result.content).toBe('');
      expect(result.responseId).toBe('resp-final');
    });

    it('does not warn on empty output_text when reacted is true', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      responsesCreateMock
        .mockResolvedValueOnce({
          id: 'resp-tool',
          output_text: '',
          output: [
            {
              type: 'function_call',
              name: 'react',
              call_id: 'call-react',
              arguments: JSON.stringify({ emoji: '✅' }),
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'resp-final',
          output_text: '',
          output: [],
        });

      const toolExecutor = Object.assign(
        vi.fn().mockResolvedValue({
          output: JSON.stringify({ ok: true, emoji: '✅' }),
          reacted: true,
        }),
        { deniedMessage: () => null },
      );

      await service.createResponse(
        'test user',
        'done',
        null,
        null,
        toolExecutor as any,
      );

      expect(warnSpy).not.toHaveBeenCalledWith(
        '[OpenAIService] model returned empty output_text',
        expect.anything(),
      );
      warnSpy.mockRestore();
    });
  });

  describe('preferences injection', () => {
    it('appends preferences block to instructions when provided', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'ok',
        output: [],
      });

      await service.createResponse('test user', 'hi', null, null, undefined, [
        {
          id: 1,
          discord_user_id: 'u',
          content: 'call me Francois',
          kind: 'preference',
          created_at: 0,
        },
      ]);

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      expect(callArgs.instructions).toContain('[Speaker preferences');
      expect(callArgs.instructions).toContain('[id:1] call me Francois');
    });

    it('carries a preferred name in the assembled instructions', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'ok',
        output: [],
      });

      await service.createResponse('Francois', 'hi', null, null, undefined, [
        {
          id: 1,
          discord_user_id: 'u-francois',
          content: 'call me Francois',
          kind: 'preference',
          created_at: 0,
        },
      ]);

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      expect(callArgs.instructions).toContain('[id:1] call me Francois');
      const inputText = callArgs.input[0].content[0].text;
      expect(inputText).toContain('[Discord message from Francois]');
    });

    it('carries a prohibited nickname in the assembled instructions', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'ok',
        output: [],
      });

      await service.createResponse('Francois', 'hi', null, null, undefined, [
        {
          id: 2,
          discord_user_id: 'u-francois',
          content: 'never call me Rotor Fodder',
          kind: 'preference',
          created_at: 0,
        },
      ]);

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      expect(callArgs.instructions).toContain(
        '[id:2] never call me Rotor Fodder',
      );
    });

    it('scopes preferences to the current speaker across turns', async () => {
      responsesCreateMock.mockResolvedValue({
        output_text: 'ok',
        output: [],
      });

      await service.createResponse('Francois', 'hi', null, null, undefined, [
        {
          id: 1,
          discord_user_id: 'u-francois',
          content: 'call me Francois',
          kind: 'preference',
          created_at: 0,
        },
      ]);
      await service.createResponse('Chip', 'hi', null, null, undefined, [
        {
          id: 2,
          discord_user_id: 'u-chip',
          content: 'never call me Rotor Fodder',
          kind: 'preference',
          created_at: 0,
        },
      ]);

      const first = responsesCreateMock.mock.calls[0]![0];
      const second = responsesCreateMock.mock.calls[1]![0];
      expect(first.instructions).toContain('call me Francois');
      expect(first.instructions).not.toContain('never call me Rotor Fodder');
      expect(first.input[0].content[0].text).toContain(
        '[Discord message from Francois]',
      );
      expect(second.instructions).toContain('never call me Rotor Fodder');
      expect(second.instructions).not.toContain('call me Francois');
      expect(second.input[0].content[0].text).toContain(
        '[Discord message from Chip]',
      );
    });

    it('does not append preferences block when preferences is null', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'ok',
        output: [],
      });

      await service.createResponse(
        'test user',
        'hi',
        null,
        null,
        undefined,
        null,
      );

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      expect(callArgs.instructions).not.toContain('[Speaker preferences]');
    });

    it('does not append preferences block when preferences is empty', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'ok',
        output: [],
      });

      await service.createResponse(
        'test user',
        'hi',
        null,
        null,
        undefined,
        [],
      );

      const callArgs = responsesCreateMock.mock.calls[0]![0];
      expect(callArgs.instructions).not.toContain('[Speaker preferences]');
    });
  });

  describe('createImage', () => {
    it('returns base64 image on success', async () => {
      imagesGenerateMock.mockResolvedValueOnce({ data: [{ b64_json: 'img' }] });
      await expect(service.createImage('cat')).resolves.toBe('img');
    });

    it('throws OpenAI error message', async () => {
      imagesGenerateMock.mockRejectedValueOnce(
        new (OpenAI as any).OpenAIError('img fail'),
      );
      await expect(service.createImage('cat')).rejects.toThrow('img fail');
    });

    it('throws generic error', async () => {
      imagesGenerateMock.mockRejectedValueOnce(new Error('fail'));
      await expect(service.createImage('cat')).rejects.toThrow(
        'Error creating image',
      );
    });
  });

  describe('generateThreadName', () => {
    it('returns thread name on success', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'Test Topic',
        output: [],
      });
      const result = await service.generateThreadName('prompt');
      expect(result).toBe('Test Topic');
    });

    it('sends the explicit store policy on the one-shot call', async () => {
      responsesCreateMock.mockResolvedValueOnce({
        output_text: 'Test Topic',
        output: [],
      });
      await service.generateThreadName('prompt');
      expect(responsesCreateMock.mock.calls[0]![0].store).toBe(true);
    });

    it('throws OpenAI error message', async () => {
      responsesCreateMock.mockRejectedValueOnce(
        new (OpenAI as any).OpenAIError('bad'),
      );
      await expect(service.generateThreadName('prompt')).rejects.toThrow('bad');
    });

    it('throws generic error', async () => {
      responsesCreateMock.mockRejectedValueOnce(new Error('fail'));
      await expect(service.generateThreadName('prompt')).rejects.toThrow(
        'Error creating thread name',
      );
    });
  });
});
