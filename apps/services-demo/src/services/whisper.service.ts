import axios, { AxiosInstance } from 'axios';
import { z } from 'zod';
import { BaseService, ServiceInvocationError } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class WhisperService extends BaseService {
  id = 'whisper';
  name = 'Whisper ASR';
  description = 'Health, transcricao e traducao de audio via upload multipart.';
  category = 'ai' as const;
  private api: AxiosInstance;
  private endpoint: string;

  constructor() {
    super();
    this.endpoint = process.env.WHISPER_ENDPOINT || 'http://whisper-asr:9000';
    this.api = axios.create({
      baseURL: this.endpoint,
      timeout: 30000,
    });

    this.setOperations([
      {
        id: 'health',
        capability: 'diagnostics',
        title: 'Health',
        description: 'Checa saude do servico e endpoint de docs.',
        handler: async () => {
          const response = await this.api.get('/health', { validateStatus: () => true });
          return {
            healthy: response.status < 500,
            statusCode: response.status,
            docsUrl: `${this.endpoint}/docs`,
          };
        },
      },
      {
        id: 'transcribe',
        capability: 'audio',
        title: 'Transcribe Audio',
        description: 'Envia audio para transcricao.',
        dangerous: true,
        input: {
          contentType: 'multipart',
          fields: [
            { name: 'audio_file', label: 'Audio File', type: 'file', required: true, accept: 'audio/*' },
            { name: 'language', label: 'Language', type: 'select', options: [{ label: 'Português', value: 'pt' }, { label: 'English', value: 'en' }, { label: 'Español', value: 'es' }, { label: 'Français', value: 'fr' }, { label: 'Deutsch', value: 'de' }, { label: 'Italiano', value: 'it' }, { label: '日本語', value: 'ja' }, { label: '中文', value: 'zh' }, { label: 'Auto-detect', value: '' }], defaultValue: 'pt' },
            { name: 'initial_prompt', label: 'Initial Prompt', type: 'textarea' },
            { name: 'word_timestamps', label: 'Word Timestamps', type: 'boolean', defaultValue: false },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          language: z.string().optional(),
          initial_prompt: z.string().optional(),
          word_timestamps: z.boolean().optional().default(false),
          confirm: z.boolean(),
        }),
        handler: async ({ body, files }) => this.submitAudio('transcribe', body, files.audio_file?.[0]),
      },
      {
        id: 'translate',
        capability: 'audio',
        title: 'Translate Audio',
        description: 'Envia audio para traducao/transcricao para ingles.',
        dangerous: true,
        input: {
          contentType: 'multipart',
          fields: [
            { name: 'audio_file', label: 'Audio File', type: 'file', required: true, accept: 'audio/*' },
            { name: 'initial_prompt', label: 'Initial Prompt', type: 'textarea' },
            { name: 'word_timestamps', label: 'Word Timestamps', type: 'boolean', defaultValue: false },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          initial_prompt: z.string().optional(),
          word_timestamps: z.boolean().optional().default(false),
          confirm: z.boolean(),
        }),
        handler: async ({ body, files }) => this.submitAudio('translate', body, files.audio_file?.[0]),
      },
      {
        id: 'rawApiRequest',
        capability: 'diagnostics',
        title: 'Raw API Request',
        description: 'Executa uma chamada arbitraria na API HTTP do Whisper para cobrir rotas nao modeladas.',
        dangerous: true,
        input: {
          fields: [
            {
              name: 'method',
              label: 'HTTP Method',
              type: 'select',
              options: [
                { label: 'GET', value: 'get' },
                { label: 'POST', value: 'post' },
              ],
              defaultValue: 'get',
            },
            { name: 'path', label: 'API Path', type: 'text', required: true, placeholder: '/health' },
            { name: 'body', label: 'Body JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          method: z.enum(['get', 'post']).default('get'),
          path: z.string().min(1),
          body: z.preprocess((value) => {
            if (typeof value !== 'string') return value;
            if (!value.trim()) return {};
            try {
              return JSON.parse(value);
            } catch {
              return value;
            }
          }, z.unknown()).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const response = await this.api.request({
            method: body.method as 'get' | 'post',
            url: String(body.path).startsWith('/') ? String(body.path) : `/${String(body.path)}`,
            data: body.body,
          });
          return response.data;
        },
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const healthRes = await this.api.get('/health', {
          validateStatus: () => true,
        });

        let models: unknown[] = [];
        try {
          const modelsRes = await this.api.get('/asr/models');
          models = modelsRes.data;
        } catch {
          models = [];
        }

        return {
          healthy: healthRes.status < 500,
          statusCode: healthRes.status,
          models,
          docsUrl: `${this.endpoint}/docs`,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }

  private async submitAudio(task: 'transcribe' | 'translate', body: Record<string, unknown>, file?: { originalname: string; mimetype: string; buffer: Buffer; size: number }) {
    if (!file) {
      throw new ServiceInvocationError('validation_error', 'Missing multipart file field "audio_file"', 400);
    }

    if (file.size > 25 * 1024 * 1024) {
      throw new ServiceInvocationError('validation_error', 'Audio file exceeds 25MB limit', 400);
    }

    const form = new FormData();
    form.append(
      'audio_file',
      new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
      file.originalname
    );
    form.append('task', task);
    form.append('output', 'json');

    if (body.language) {
      form.append('language', String(body.language));
    }
    if (body.initial_prompt) {
      form.append('initial_prompt', String(body.initial_prompt));
    }
    if (body.word_timestamps) {
      form.append('word_timestamps', String(body.word_timestamps));
    }

    const response = await this.api.post('/asr', form, {
      headers: {
        Accept: 'application/json',
      },
    });

    return response.data;
  }
}
