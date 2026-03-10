import axios, { AxiosInstance } from 'axios';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { jsonSchema } from '../utils/schema.js';

export class OllamaService extends BaseService {
  id = 'ollama';
  name = 'Ollama';
  description = 'Catalogo de modelos, embeddings, generate, chat e administracao basica.';
  category = 'ai' as const;
  private api: AxiosInstance;

  constructor() {
    super();
    const endpoint = process.env.OLLAMA_ENDPOINT || 'http://ollama:11434';
    this.api = axios.create({
      baseURL: endpoint,
      timeout: 30000,
    });

    this.setOperations([
      {
        id: 'listModels',
        capability: 'models',
        title: 'List Models',
        description: 'Lista modelos instalados.',
        handler: async () => (await this.api.get('/api/tags')).data,
      },
      {
        id: 'showModel',
        capability: 'models',
        title: 'Show Model',
        description: 'Retorna informacoes detalhadas de um modelo.',
        input: {
          fields: [{ name: 'model', label: 'Model', type: 'select', required: true, options: [{ label: 'llama3.2:3b', value: 'llama3.2:3b' }, { label: 'nomic-embed-text', value: 'nomic-embed-text' }] }],
        },
        schema: z.object({
          model: z.string().min(1),
        }),
        handler: async ({ body }) => (await this.api.post('/api/show', { name: body.model })).data,
      },
      {
        id: 'pullModel',
        capability: 'models',
        title: 'Pull Model',
        description: 'Baixa um modelo do registry.',
        dangerous: true,
        input: {
          fields: [
            { name: 'model', label: 'Model', type: 'text', required: true, placeholder: 'llama3.2:3b' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          model: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => (await this.api.post('/api/pull', { name: body.model, stream: false })).data,
      },
      {
        id: 'deleteModel',
        capability: 'models',
        title: 'Delete Model',
        description: 'Remove um modelo instalado.',
        dangerous: true,
        input: {
          fields: [
            { name: 'model', label: 'Model', type: 'select', required: true, options: [{ label: 'llama3.2:3b', value: 'llama3.2:3b' }, { label: 'nomic-embed-text', value: 'nomic-embed-text' }] },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          model: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => (await this.api.delete('/api/delete', { data: { name: body.model } })).data,
      },
      {
        id: 'generate',
        capability: 'models',
        title: 'Generate',
        description: 'Executa uma geracao nao-streaming.',
        dangerous: true,
        input: {
          fields: [
            { name: 'model', label: 'Model', type: 'select', required: true, options: [{ label: 'llama3.2:3b', value: 'llama3.2:3b' }, { label: 'nomic-embed-text', value: 'nomic-embed-text' }] },
            { name: 'prompt', label: 'Prompt', type: 'textarea', required: true },
            { name: 'system', label: 'System', type: 'textarea' },
            { name: 'options', label: 'Options JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          model: z.string().min(1),
          prompt: z.string().min(1),
          system: z.string().optional(),
          options: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          (
            await this.api.post('/api/generate', {
              model: body.model,
              prompt: body.prompt,
              system: body.system,
              options: body.options,
              stream: false,
            })
          ).data,
      },
      {
        id: 'chat',
        capability: 'models',
        title: 'Chat',
        description: 'Executa uma conversa nao-streaming.',
        dangerous: true,
        input: {
          fields: [
            { name: 'model', label: 'Model', type: 'select', required: true, options: [{ label: 'llama3.2:3b', value: 'llama3.2:3b' }, { label: 'nomic-embed-text', value: 'nomic-embed-text' }] },
            { name: 'messages', label: 'Messages JSON', type: 'json', required: true, placeholder: '[{"role":"user","content":"hello"}]' },
            { name: 'options', label: 'Options JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          model: z.string().min(1),
          messages: jsonSchema(
            z.array(
              z.object({
                role: z.string(),
                content: z.string(),
              })
            ).min(1)
          ),
          options: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          (
            await this.api.post('/api/chat', {
              model: body.model,
              messages: body.messages,
              options: body.options,
              stream: false,
            })
          ).data,
      },
      {
        id: 'embed',
        capability: 'models',
        title: 'Embed',
        description: 'Gera embeddings para um texto.',
        dangerous: true,
        input: {
          fields: [
            { name: 'model', label: 'Model', type: 'select', required: true, options: [{ label: 'llama3.2:3b', value: 'llama3.2:3b' }, { label: 'nomic-embed-text', value: 'nomic-embed-text' }] },
            { name: 'input', label: 'Input', type: 'textarea', required: true },
            { name: 'truncate', label: 'Truncate', type: 'boolean', defaultValue: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          model: z.string().min(1),
          input: z.string().min(1),
          truncate: z.boolean().optional().default(true),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          (
            await this.api.post('/api/embed', {
              model: body.model,
              input: body.input,
              truncate: body.truncate,
            })
          ).data,
      },
      {
        id: 'runningModels',
        capability: 'diagnostics',
        title: 'Running Models',
        description: 'Lista modelos em memoria atualmente.',
        handler: async () => (await this.api.get('/api/ps')).data,
      },
      {
        id: 'rawApiRequest',
        capability: 'diagnostics',
        title: 'Raw API Request',
        description: 'Executa uma chamada arbitraria contra a API do Ollama para cobrir endpoints adicionais.',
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
                { label: 'PUT', value: 'put' },
                { label: 'DELETE', value: 'delete' },
              ],
              defaultValue: 'get',
            },
            { name: 'path', label: 'API Path', type: 'text', required: true, placeholder: '/api/version' },
            { name: 'body', label: 'Body JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          method: z.enum(['get', 'post', 'put', 'delete']).default('get'),
          path: z.string().min(1),
          body: jsonSchema(z.unknown()).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const response = await this.api.request({
            method: body.method as 'get' | 'post' | 'put' | 'delete',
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
        const [modelsRes, versionRes] = await Promise.all([
          this.api.get('/api/tags'),
          this.api.get('/api/version'),
        ]);
        return {
          models: modelsRes.data.models?.map((model: { name: string; size: number }) => ({
            name: model.name,
            size: model.size,
          })) || [],
          version: versionRes.data.version,
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
}
