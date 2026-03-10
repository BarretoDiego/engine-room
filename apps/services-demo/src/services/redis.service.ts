import { RedisClientType, createClient } from 'redis';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { jsonValue, numberish } from '../utils/schema.js';

function decodeRedisValue(value: string | null) {
  if (value === null) {
    return null;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export class RedisService extends BaseService {
  id = 'redis';
  name = 'Redis';
  description = 'Inspecao de chaves, leitura e escrita de strings, hashes, listas e publish.';
  category = 'cache' as const;
  private client: RedisClientType;

  constructor() {
    super();
    const host = process.env.REDIS_HOST || 'redis';
    const port = parseInt(process.env.REDIS_PORT || '6379', 10);
    const password = process.env.REDIS_PASSWORD;

    this.client = createClient({
      socket: {
        host,
        port,
        connectTimeout: 5000,
      },
      password,
    });

    this.setOperations([
      {
        id: 'ping',
        capability: 'diagnostics',
        title: 'Ping',
        description: 'Executa PING no Redis.',
        handler: async () => ({ pong: await this.withClient((client) => client.ping()) }),
      },
      {
        id: 'info',
        capability: 'diagnostics',
        title: 'Info',
        description: 'Retorna as secoes INFO do Redis.',
        input: {
          fields: [{
            name: 'section', label: 'Section', type: 'select', defaultValue: 'server',
            options: [
              { label: 'server', value: 'server' },
              { label: 'clients', value: 'clients' },
              { label: 'memory', value: 'memory' },
              { label: 'stats', value: 'stats' },
              { label: 'replication', value: 'replication' },
              { label: 'cpu', value: 'cpu' },
              { label: 'keyspace', value: 'keyspace' },
              { label: 'all', value: 'all' },
            ],
          }],
        },
        schema: z.object({
          section: z.string().default('server'),
        }),
        handler: async ({ body }) => {
          const section = body.section as string;
          const raw = await this.withClient((client) => client.info(section));
          return {
            section,
            raw,
          };
        },
      },
      {
        id: 'scanKeys',
        capability: 'cache',
        title: 'Scan Keys',
        description: 'Varre chaves por padrao com limite controlado.',
        input: {
          fields: [
            { name: 'pattern', label: 'Pattern', type: 'text', defaultValue: '*' },
            { name: 'count', label: 'Count', type: 'number', defaultValue: 100 },
          ],
        },
        schema: z.object({
          pattern: z.string().default('*'),
          count: numberish(1, 500).optional().default(100),
        }),
        handler: async ({ body }) => {
          const count = (body.count as number) || 100;
          const pattern = (body.pattern as string) || '*';
          return this.withClient(async (client) => {
            let cursor = 0;
            const keys: string[] = [];

            do {
              const response = await client.scan(cursor, {
                MATCH: pattern,
                COUNT: Math.min(count, 500),
              });
              cursor = response.cursor;
              keys.push(...response.keys);
            } while (cursor !== 0 && keys.length < count);

            return { pattern, keys: keys.slice(0, count), count: Math.min(keys.length, count) };
          });
        },
      },
      {
        id: 'getValue',
        capability: 'cache',
        title: 'Get Value',
        description: 'Le o valor tipado de uma chave.',
        input: {
          fields: [{ name: 'key', label: 'Key', type: 'text', required: true }],
        },
        schema: z.object({
          key: z.string().min(1),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => {
            const key = body.key as string;
            const type = await client.type(key);

            if (type === 'hash') {
              return { key, type, value: await client.hGetAll(key) };
            }

            if (type === 'list') {
              return { key, type, value: await client.lRange(key, 0, -1) };
            }

            const value = await client.get(key);
            return { key, type, value: decodeRedisValue(value) };
          }),
      },
      {
        id: 'setValue',
        capability: 'cache',
        title: 'Set Value',
        description: 'Grava uma string ou JSON serializado em uma chave.',
        dangerous: true,
        input: {
          fields: [
            { name: 'key', label: 'Key', type: 'text', required: true },
            { name: 'value', label: 'Value', type: 'json', required: true },
            { name: 'ttlSeconds', label: 'TTL Seconds', type: 'number' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          key: z.string().min(1),
          value: jsonValue,
          ttlSeconds: numberish(1).optional(),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => {
            const serialized =
              typeof body.value === 'string' ? body.value : JSON.stringify(body.value);
            if (body.ttlSeconds) {
              await client.set(body.key as string, serialized, {
                EX: body.ttlSeconds as number,
              });
            } else {
              await client.set(body.key as string, serialized);
            }
            return { key: body.key, ttlSeconds: body.ttlSeconds ?? null };
          }),
      },
      {
        id: 'deleteKeys',
        capability: 'cache',
        title: 'Delete Keys',
        description: 'Remove uma ou mais chaves.',
        dangerous: true,
        input: {
          fields: [
            { name: 'keys', label: 'Keys JSON', type: 'json', required: true, placeholder: '["key-a","key-b"]' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          keys: z.preprocess(
            (value) => {
              if (Array.isArray(value)) {
                return value;
              }
              if (typeof value === 'string') {
                try {
                  return JSON.parse(value);
                } catch {
                  return value.split(',').map((entry) => entry.trim()).filter(Boolean);
                }
              }
              return value;
            },
            z.array(z.string()).min(1)
          ),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => {
            const deletedCount = await client.del(body.keys as string[]);
            return { deletedCount, keys: body.keys };
          }),
      },
      {
        id: 'hashGetAll',
        capability: 'cache',
        title: 'Hash Get All',
        description: 'Le todos os campos de um hash.',
        input: {
          fields: [{ name: 'key', label: 'Hash Key', type: 'text', required: true }],
        },
        schema: z.object({
          key: z.string().min(1),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => ({
            key: body.key,
            value: await client.hGetAll(body.key as string),
          })),
      },
      {
        id: 'hashSet',
        capability: 'cache',
        title: 'Hash Set',
        description: 'Define campos em um hash Redis.',
        dangerous: true,
        input: {
          fields: [
            { name: 'key', label: 'Hash Key', type: 'text', required: true },
            { name: 'values', label: 'Values JSON', type: 'json', required: true, placeholder: '{"field":"value"}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          key: z.string().min(1),
          values: z.preprocess((value) => (typeof value === 'string' ? JSON.parse(value) : value), z.record(z.string(), z.string())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => {
            const count = await client.hSet(body.key as string, body.values as Record<string, string>);
            return { updatedFields: count };
          }),
      },
      {
        id: 'listRange',
        capability: 'cache',
        title: 'List Range',
        description: 'Le itens de uma lista Redis.',
        input: {
          fields: [
            { name: 'key', label: 'List Key', type: 'text', required: true },
            { name: 'start', label: 'Start', type: 'number', defaultValue: 0 },
            { name: 'stop', label: 'Stop', type: 'number', defaultValue: -1 },
          ],
        },
        schema: z.object({
          key: z.string().min(1),
          start: numberish().optional().default(0),
          stop: numberish().optional().default(-1),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => ({
            key: body.key,
            items: await client.lRange(body.key as string, body.start as number, body.stop as number),
          })),
      },
      {
        id: 'listPush',
        capability: 'cache',
        title: 'List Push',
        description: 'Adiciona itens ao final de uma lista.',
        dangerous: true,
        input: {
          fields: [
            { name: 'key', label: 'List Key', type: 'text', required: true },
            { name: 'values', label: 'Values JSON', type: 'json', required: true, placeholder: '["one","two"]' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          key: z.string().min(1),
          values: z.preprocess((value) => (typeof value === 'string' ? JSON.parse(value) : value), z.array(z.string()).min(1)),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => ({
            key: body.key,
            length: await client.rPush(body.key as string, body.values as string[]),
          })),
      },
      {
        id: 'publish',
        capability: 'messaging',
        title: 'Publish',
        description: 'Publica uma mensagem em um canal Redis.',
        dangerous: true,
        input: {
          fields: [
            { name: 'channel', label: 'Channel', type: 'text', required: true },
            { name: 'message', label: 'Message', type: 'textarea', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          channel: z.string().min(1),
          message: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => ({
            channel: body.channel,
            receivers: await client.publish(body.channel as string, body.message as string),
          })),
      },
      {
        id: 'rawCommand',
        capability: 'diagnostics',
        title: 'Raw Command',
        description: 'Executa um comando Redis arbitrario.',
        dangerous: true,
        input: {
          fields: [
            { name: 'args', label: 'Args JSON', type: 'json', required: true, placeholder: '["TTL","key"]' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          args: z.preprocess((value) => (typeof value === 'string' ? JSON.parse(value) : value), z.array(z.string()).min(1)),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.withClient(async (client) => ({
            args: body.args,
            result: await client.sendCommand(body.args as string[]),
          })),
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () =>
        this.withClient(async (client) => {
          const info = await client.info('server');
          const dbsize = await client.dbSize();
          const versionMatch = info.match(/redis_version:([^\r\n]+)/);
          const version = versionMatch ? versionMatch[1] : 'unknown';
          return {
            keyCount: dbsize,
            version,
          };
        })
      );

      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }

  async close(): Promise<void> {
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }

  private async withClient<T>(fn: (client: RedisClientType) => Promise<T>) {
    if (!this.client.isOpen) {
      await this.client.connect();
    }

    return fn(this.client);
  }
}
