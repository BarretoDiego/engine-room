import axios, { AxiosInstance } from 'axios';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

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
            { name: 'model', label: 'Model', type: 'text', defaultValue: 'tts-1' },
            { name: 'voice', label: 'Voice', type: 'text', required: true, defaultValue: 'alloy' },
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
