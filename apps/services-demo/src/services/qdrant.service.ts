import axios, { AxiosInstance } from 'axios';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { jsonSchema, numberish } from '../utils/schema.js';

export class QdrantService extends BaseService {
  id = 'qdrant';
  name = 'Qdrant';
  description = 'Collections vetoriais, insercao de pontos, busca, scroll e contagem.';
  category = 'vector' as const;
  private api: AxiosInstance;

  constructor() {
    super();
    const endpoint = process.env.QDRANT_ENDPOINT || 'http://qdrant:6333';
    this.api = axios.create({
      baseURL: endpoint,
      timeout: 5000,
    });

    this.setOperations([
      {
        id: 'listCollections',
        capability: 'vector',
        title: 'List Collections',
        description: 'Lista collections vetoriais.',
        handler: async () => this.unwrap(await this.api.get('/collections')),
      },
      {
        id: 'getCollection',
        capability: 'vector',
        title: 'Get Collection',
        description: 'Retorna detalhes de uma collection.',
        input: {
          fields: [{ name: 'collection', label: 'Collection', type: 'text', required: true }],
        },
        schema: z.object({
          collection: z.string().min(1),
        }),
        handler: async ({ body }) =>
          this.unwrap(await this.api.get(`/collections/${encodeURIComponent(body.collection as string)}`)),
      },
      {
        id: 'createCollection',
        capability: 'vector',
        title: 'Create Collection',
        description: 'Cria uma collection com configuracao de vetores.',
        dangerous: true,
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            {
              name: 'vectors',
              label: 'Vectors JSON',
              type: 'json',
              required: true,
              placeholder: '{"size":384,"distance":"Cosine"}',
            },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          vectors: jsonSchema(z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())])),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.unwrap(
            await this.api.put(`/collections/${encodeURIComponent(body.collection as string)}`, {
              vectors: body.vectors,
            })
          ),
      },
      {
        id: 'deleteCollection',
        capability: 'vector',
        title: 'Delete Collection',
        description: 'Remove uma collection vetorial.',
        dangerous: true,
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.unwrap(await this.api.delete(`/collections/${encodeURIComponent(body.collection as string)}`)),
      },
      {
        id: 'upsertPoints',
        capability: 'vector',
        title: 'Upsert Points',
        description: 'Insere ou atualiza pontos em uma collection.',
        dangerous: true,
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'points', label: 'Points JSON', type: 'json', required: true, placeholder: '[{"id":1,"vector":[0.1,0.2]}]' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          points: jsonSchema(z.array(z.record(z.string(), z.unknown())).min(1)),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.unwrap(
            await this.api.put(`/collections/${encodeURIComponent(body.collection as string)}/points`, {
              points: body.points,
            })
          ),
      },
      {
        id: 'deletePoints',
        capability: 'vector',
        title: 'Delete Points',
        description: 'Remove pontos por ids ou filtro.',
        dangerous: true,
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'selector', label: 'Selector JSON', type: 'json', required: true, placeholder: '{"points":[1,2]}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          selector: jsonSchema(z.record(z.string(), z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.unwrap(
            await this.api.post(`/collections/${encodeURIComponent(body.collection as string)}/points/delete`, body.selector)
          ),
      },
      {
        id: 'search',
        capability: 'vector',
        title: 'Search',
        description: 'Executa busca vetorial por similaridade.',
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'vector', label: 'Vector JSON', type: 'json', required: true, placeholder: '[0.1,0.2,0.3]' },
            { name: 'limit', label: 'Limit', type: 'number', defaultValue: 10 },
            { name: 'filter', label: 'Filter JSON', type: 'json', defaultValue: '{}' },
            { name: 'withPayload', label: 'With Payload', type: 'boolean', defaultValue: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          vector: jsonSchema(z.array(z.number()).min(1)),
          limit: numberish(1, 100).optional().default(10),
          filter: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          withPayload: z.boolean().optional().default(true),
        }),
        handler: async ({ body }) =>
          this.unwrap(
            await this.api.post(`/collections/${encodeURIComponent(body.collection as string)}/points/search`, {
              vector: body.vector,
              limit: body.limit,
              filter: Object.keys((body.filter as Record<string, unknown>) || {}).length ? body.filter : undefined,
              with_payload: body.withPayload,
            })
          ),
      },
      {
        id: 'scroll',
        capability: 'vector',
        title: 'Scroll',
        description: 'Paginas pontos de uma collection.',
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'limit', label: 'Limit', type: 'number', defaultValue: 10 },
            { name: 'filter', label: 'Filter JSON', type: 'json', defaultValue: '{}' },
            { name: 'withPayload', label: 'With Payload', type: 'boolean', defaultValue: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          limit: numberish(1, 100).optional().default(10),
          filter: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          withPayload: z.boolean().optional().default(true),
        }),
        handler: async ({ body }) =>
          this.unwrap(
            await this.api.post(`/collections/${encodeURIComponent(body.collection as string)}/points/scroll`, {
              limit: body.limit,
              filter: Object.keys((body.filter as Record<string, unknown>) || {}).length ? body.filter : undefined,
              with_payload: body.withPayload,
            })
          ),
      },
      {
        id: 'count',
        capability: 'vector',
        title: 'Count',
        description: 'Conta pontos de uma collection.',
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'filter', label: 'Filter JSON', type: 'json', defaultValue: '{}' },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          filter: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
        }),
        handler: async ({ body }) =>
          this.unwrap(
            await this.api.post(`/collections/${encodeURIComponent(body.collection as string)}/points/count`, {
              filter: Object.keys((body.filter as Record<string, unknown>) || {}).length ? body.filter : undefined,
            })
          ),
      },
      {
        id: 'rawApiRequest',
        capability: 'diagnostics',
        title: 'Raw API Request',
        description: 'Executa uma chamada arbitraria contra a API HTTP do Qdrant para cobrir endpoints nao catalogados.',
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
                { label: 'PATCH', value: 'patch' },
              ],
              defaultValue: 'get',
            },
            { name: 'path', label: 'API Path', type: 'text', required: true, placeholder: '/collections' },
            { name: 'body', label: 'Body JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          method: z.enum(['get', 'post', 'put', 'delete', 'patch']).default('get'),
          path: z.string().min(1),
          body: jsonSchema(z.unknown()).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const response = await this.api.request({
            method: body.method as 'get' | 'post' | 'put' | 'delete' | 'patch',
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
        const collections = this.unwrap(await this.api.get('/collections'));
        return {
          collections: Array.isArray(collections.collections)
            ? collections.collections.map((entry: { name: string }) => entry.name)
            : [],
          endpoint: this.api.defaults.baseURL,
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }

  private unwrap(payload: { data: { result?: unknown; status?: string } } | { result?: unknown }) {
    if ('data' in payload) {
      return (payload.data.result || payload.data) as Record<string, unknown>;
    }
    return (payload.result || payload) as Record<string, unknown>;
  }
}
