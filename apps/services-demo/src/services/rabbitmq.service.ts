import axios, { AxiosInstance } from 'axios';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { jsonSchema, numberish } from '../utils/schema.js';

function encodePath(value: string) {
  return encodeURIComponent(value);
}

export class RabbitMQService extends BaseService {
  id = 'rabbitmq';
  name = 'RabbitMQ';
  description = 'Operacoes de management para filas, exchanges, publicacao e inspecao de mensagens.';
  category = 'messaging' as const;
  private api: AxiosInstance;
  private vhost: string;

  constructor() {
    super();
    const host = process.env.RABBITMQ_HOST || 'rabbitmq';
    const managementPort = parseInt(process.env.RABBITMQ_MANAGEMENT_PORT || '15672', 10);
    const user = process.env.RABBITMQ_USER || 'admin';
    const password = process.env.RABBITMQ_PASSWORD || '';
    this.vhost = process.env.RABBITMQ_VHOST || '/';

    this.api = axios.create({
      baseURL: `http://${host}:${managementPort}/api`,
      timeout: 5000,
      auth: {
        username: user,
        password,
      },
    });

    this.setOperations([
      {
        id: 'overview',
        capability: 'diagnostics',
        title: 'Overview',
        description: 'Retorna a visao geral do broker RabbitMQ.',
        handler: async () => this.request('get', '/overview'),
      },
      {
        id: 'listQueues',
        capability: 'messaging',
        title: 'List Queues',
        description: 'Lista as filas do vhost configurado.',
        handler: async () => this.request('get', `/queues/${encodePath(this.vhost)}`),
      },
      {
        id: 'getQueue',
        capability: 'messaging',
        title: 'Get Queue',
        description: 'Retorna detalhes de uma fila.',
        input: {
          fields: [{ name: 'queue', label: 'Queue', type: 'text', required: true }],
        },
        schema: z.object({
          queue: z.string().min(1),
        }),
        handler: async ({ body }) =>
          this.request('get', `/queues/${encodePath(this.vhost)}/${encodePath(body.queue as string)}`),
      },
      {
        id: 'createQueue',
        capability: 'messaging',
        title: 'Create Queue',
        description: 'Cria ou atualiza uma fila no broker.',
        dangerous: true,
        input: {
          fields: [
            { name: 'queue', label: 'Queue', type: 'text', required: true },
            { name: 'durable', label: 'Durable', type: 'boolean', defaultValue: true },
            { name: 'autoDelete', label: 'Auto Delete', type: 'boolean', defaultValue: false },
            { name: 'arguments', label: 'Arguments JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          queue: z.string().min(1),
          durable: z.boolean().optional().default(true),
          autoDelete: z.boolean().optional().default(false),
          arguments: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.request('put', `/queues/${encodePath(this.vhost)}/${encodePath(body.queue as string)}`, {
            durable: body.durable,
            auto_delete: body.autoDelete,
            arguments: body.arguments,
          });
          return { ok: true, queue: body.queue };
        },
      },
      {
        id: 'deleteQueue',
        capability: 'messaging',
        title: 'Delete Queue',
        description: 'Remove uma fila.',
        dangerous: true,
        input: {
          fields: [
            { name: 'queue', label: 'Queue', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          queue: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.request('delete', `/queues/${encodePath(this.vhost)}/${encodePath(body.queue as string)}`);
          return { ok: true, queue: body.queue };
        },
      },
      {
        id: 'purgeQueue',
        capability: 'messaging',
        title: 'Purge Queue',
        description: 'Remove todas as mensagens de uma fila.',
        dangerous: true,
        input: {
          fields: [
            { name: 'queue', label: 'Queue', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          queue: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.request(
            'delete',
            `/queues/${encodePath(this.vhost)}/${encodePath(body.queue as string)}/contents`
          );
          return { ok: true, queue: body.queue };
        },
      },
      {
        id: 'getMessages',
        capability: 'messaging',
        title: 'Get Messages',
        description: 'Busca mensagens da fila sem consumi-las permanentemente.',
        input: {
          fields: [
            { name: 'queue', label: 'Queue', type: 'text', required: true },
            { name: 'count', label: 'Count', type: 'number', defaultValue: 10 },
          ],
        },
        schema: z.object({
          queue: z.string().min(1),
          count: numberish(1, 50).optional().default(10),
        }),
        handler: async ({ body }) =>
          this.request(
            'post',
            `/queues/${encodePath(this.vhost)}/${encodePath(body.queue as string)}/get`,
            {
              count: body.count,
              ackmode: 'ack_requeue_true',
              encoding: 'auto',
              truncate: 50000,
            }
          ),
      },
      {
        id: 'publishMessage',
        capability: 'messaging',
        title: 'Publish Message',
        description: 'Publica uma mensagem em uma exchange.',
        dangerous: true,
        input: {
          fields: [
            { name: 'exchange', label: 'Exchange', type: 'text', defaultValue: '' },
            { name: 'routingKey', label: 'Routing Key', type: 'text', defaultValue: '' },
            { name: 'payload', label: 'Payload', type: 'textarea', required: true },
            { name: 'properties', label: 'Properties JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          exchange: z.string().default(''),
          routingKey: z.string().default(''),
          payload: z.string().min(1),
          properties: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.request(
            'post',
            `/exchanges/${encodePath(this.vhost)}/${encodePath(body.exchange as string)}/publish`,
            {
              properties: body.properties,
              routing_key: body.routingKey,
              payload: body.payload,
              payload_encoding: 'string',
            }
          ),
      },
      {
        id: 'listExchanges',
        capability: 'messaging',
        title: 'List Exchanges',
        description: 'Lista exchanges do vhost.',
        handler: async () => this.request('get', `/exchanges/${encodePath(this.vhost)}`),
      },
      {
        id: 'createExchange',
        capability: 'messaging',
        title: 'Create Exchange',
        description: 'Cria ou atualiza uma exchange.',
        dangerous: true,
        input: {
          fields: [
            { name: 'exchange', label: 'Exchange', type: 'text', required: true },
            {
              name: 'type',
              label: 'Type',
              type: 'select',
              required: true,
              options: [
                { label: 'direct', value: 'direct' },
                { label: 'fanout', value: 'fanout' },
                { label: 'topic', value: 'topic' },
                { label: 'headers', value: 'headers' },
              ],
              defaultValue: 'direct',
            },
            { name: 'durable', label: 'Durable', type: 'boolean', defaultValue: true },
            { name: 'autoDelete', label: 'Auto Delete', type: 'boolean', defaultValue: false },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          exchange: z.string().min(1),
          type: z.enum(['direct', 'fanout', 'topic', 'headers']).default('direct'),
          durable: z.boolean().optional().default(true),
          autoDelete: z.boolean().optional().default(false),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.request(
            'put',
            `/exchanges/${encodePath(this.vhost)}/${encodePath(body.exchange as string)}`,
            {
              type: body.type,
              durable: body.durable,
              auto_delete: body.autoDelete,
            }
          );
          return { ok: true, exchange: body.exchange };
        },
      },
      {
        id: 'deleteExchange',
        capability: 'messaging',
        title: 'Delete Exchange',
        description: 'Remove uma exchange.',
        dangerous: true,
        input: {
          fields: [
            { name: 'exchange', label: 'Exchange', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          exchange: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.request('delete', `/exchanges/${encodePath(this.vhost)}/${encodePath(body.exchange as string)}`);
          return { ok: true, exchange: body.exchange };
        },
      },
      {
        id: 'bindQueue',
        capability: 'messaging',
        title: 'Bind Queue',
        description: 'Cria binding entre exchange e fila.',
        dangerous: true,
        input: {
          fields: [
            { name: 'exchange', label: 'Exchange', type: 'text', required: true },
            { name: 'queue', label: 'Queue', type: 'text', required: true },
            { name: 'routingKey', label: 'Routing Key', type: 'text', defaultValue: '' },
            { name: 'arguments', label: 'Arguments JSON', type: 'json', defaultValue: '{}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          exchange: z.string().min(1),
          queue: z.string().min(1),
          routingKey: z.string().default(''),
          arguments: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) =>
          this.request(
            'post',
            `/bindings/${encodePath(this.vhost)}/e/${encodePath(body.exchange as string)}/q/${encodePath(body.queue as string)}`,
            {
              routing_key: body.routingKey,
              arguments: body.arguments,
            }
          ),
      },
      {
        id: 'unbindQueue',
        capability: 'messaging',
        title: 'Unbind Queue',
        description: 'Remove um binding existente usando routing key e properties key.',
        dangerous: true,
        input: {
          fields: [
            { name: 'exchange', label: 'Exchange', type: 'text', required: true },
            { name: 'queue', label: 'Queue', type: 'text', required: true },
            { name: 'propertiesKey', label: 'Properties Key', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          exchange: z.string().min(1),
          queue: z.string().min(1),
          propertiesKey: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.request(
            'delete',
            `/bindings/${encodePath(this.vhost)}/e/${encodePath(body.exchange as string)}/q/${encodePath(
              body.queue as string
            )}/${encodePath(body.propertiesKey as string)}`
          );
          return { ok: true };
        },
      },
      {
        id: 'rawApiRequest',
        capability: 'diagnostics',
        title: 'Raw Management API Request',
        description: 'Executa uma chamada arbitraria contra a RabbitMQ Management API para cobrir endpoints nao mapeados.',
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
            { name: 'path', label: 'API Path', type: 'text', required: true, placeholder: '/connections' },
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
          const path = String(body.path).startsWith('/') ? String(body.path) : `/${String(body.path)}`;
          return this.request(body.method as 'get' | 'post' | 'put' | 'delete', path, body.body);
        },
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const overview = await this.request('get', '/overview');
        return {
          connected: true,
          endpoint: this.api.defaults.baseURL,
          queueTotals: overview.queue_totals,
          objectTotals: overview.object_totals,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }

  private async request(method: 'get' | 'put' | 'post' | 'delete', url: string, data?: unknown) {
    try {
      const response = await this.api.request({
        method,
        url,
        data,
      });
      return response.data;
    } catch (error) {
      throw this.failureToServiceError(error);
    }
  }
}
