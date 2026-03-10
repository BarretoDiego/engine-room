import axios, { AxiosInstance } from 'axios';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { jsonSchema } from '../utils/schema.js';

export class TTSService extends BaseService {
  id = 'tts';
  name = 'OpenAI Edge TTS';
  description = 'Catalogo de modelos, vozes e sintese de audio via API compativel.';
  category = 'ai' as const;
  private endpoint: string;
  private apiKey: string;
  private api: AxiosInstance;

  constructor() {
    super();
    this.endpoint = process.env.TTS_ENDPOINT || 'http://openai-edge-tts:5050';
    this.apiKey = process.env.TTS_API_KEY || 'your_api_key_here';
    this.api = axios.create({
      baseURL: this.endpoint,
      timeout: 30000,
    });

    this.setOperations([
      {
        id: 'listModels',
        capability: 'models',
        title: 'List Models',
        description: 'Lista modelos disponiveis.',
        handler: async () => (await this.api.get('/v1/models')).data,
      },
      {
        id: 'listVoices',
        capability: 'audio',
        title: 'List Voices',
        description: 'Lista vozes expostas pela API.',
        handler: async () =>
          (
            await this.api.get('/v1/voices', {
              headers: { Authorization: `Bearer ${this.apiKey}` },
            })
          ).data,
      },
      {
        id: 'synthesizeSpeech',
        capability: 'audio',
        title: 'Synthesize Speech',
        description: 'Gera audio a partir de texto.',
        dangerous: true,
        responseKind: 'audio',
        input: {
          fields: [
            { name: 'model', label: 'Model', type: 'select', defaultValue: 'tts-1', options: [{ label: 'tts-1', value: 'tts-1' }, { label: 'tts-1-hd', value: 'tts-1-hd' }] },
            { name: 'voice', label: 'Voice', type: 'select', required: true, defaultValue: 'alloy', options: [{ label: 'alloy', value: 'alloy' }, { label: 'echo', value: 'echo' }, { label: 'fable', value: 'fable' }, { label: 'onyx', value: 'onyx' }, { label: 'nova', value: 'nova' }, { label: 'shimmer', value: 'shimmer' }, { label: 'pt-BR-FranciscaNeural', value: 'pt-BR-FranciscaNeural' }, { label: 'pt-BR-AntonioNeural', value: 'pt-BR-AntonioNeural' }, { label: 'en-US-AvaNeural', value: 'en-US-AvaNeural' }] },
            { name: 'input', label: 'Text', type: 'textarea', required: true },
            {
              name: 'response_format',
              label: 'Response Format',
              type: 'select',
              options: [
                { label: 'mp3', value: 'mp3' },
                { label: 'wav', value: 'wav' },
                { label: 'opus', value: 'opus' },
              ],
              defaultValue: 'mp3',
            },
            { name: 'speed', label: 'Speed', type: 'number', defaultValue: 1 },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          model: z.string().default('tts-1'),
          voice: z.string().min(1),
          input: z.string().min(1),
          response_format: z.enum(['mp3', 'wav', 'opus']).default('mp3'),
          speed: z.preprocess(
            (value) => {
              if (typeof value === 'string' && value.trim()) {
                return Number(value);
              }
              return value;
            },
            z.number().min(0.25).max(4).default(1)
          ),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const response = await this.api.post(
            '/v1/audio/speech',
            {
              model: body.model,
              voice: body.voice,
              input: body.input,
              response_format: body.response_format,
              speed: body.speed,
            },
            {
              responseType: 'arraybuffer',
              headers: {
                Authorization: `Bearer ${this.apiKey}`,
              },
            }
          );

          return this.binary(
            Buffer.from(response.data),
            `audio/${body.response_format}`,
            `speech.${body.response_format}`,
            'audio'
          );
        },
      },
      {
        id: 'rawApiRequest',
        capability: 'diagnostics',
        title: 'Raw API Request',
        description: 'Executa uma chamada arbitraria contra a API do TTS, incluindo respostas binarias quando necessario.',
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
            { name: 'path', label: 'API Path', type: 'text', required: true, placeholder: '/v1/models' },
            { name: 'body', label: 'Body JSON', type: 'json', defaultValue: '{}' },
            { name: 'useAuth', label: 'Use Bearer Auth', type: 'boolean', defaultValue: true },
            { name: 'expectBinary', label: 'Expect Binary', type: 'boolean', defaultValue: false },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          method: z.enum(['get', 'post']).default('get'),
          path: z.string().min(1),
          body: jsonSchema(z.unknown()).optional().default({}),
          useAuth: z.boolean().optional().default(true),
          expectBinary: z.boolean().optional().default(false),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const response = await this.api.request({
            method: body.method as 'get' | 'post',
            url: String(body.path).startsWith('/') ? String(body.path) : `/${String(body.path)}`,
            data: body.body,
            responseType: body.expectBinary ? 'arraybuffer' : 'json',
            headers: body.useAuth ? { Authorization: `Bearer ${this.apiKey}` } : undefined,
          });

          if (body.expectBinary) {
            const path = String(body.path);
            const extension = path.includes('audio') ? 'mp3' : 'bin';
            return this.binary(
              Buffer.from(response.data),
              response.headers['content-type'] || 'application/octet-stream',
              `tts-response.${extension}`,
              response.headers['content-type']?.startsWith('audio/') ? 'audio' : 'binary'
            );
          }

          return response.data;
        },
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const modelsRes = await this.api.get('/v1/models');
        let voices: string[] = [];
        try {
          const voicesRes = await this.api.get('/v1/voices', {
            headers: { Authorization: `Bearer ${this.apiKey}` },
          });
          voices = voicesRes.data?.voices?.map((voice: { name: string }) => voice.name) || [];
        } catch {
          voices = [];
        }

        return {
          models: modelsRes.data?.data?.map((model: { id: string }) => model.id) || [],
          voices,
          endpoint: this.endpoint,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
}
