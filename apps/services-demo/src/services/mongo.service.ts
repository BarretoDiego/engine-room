import { Document, MongoClient } from 'mongodb';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { jsonSchema, numberish } from '../utils/schema.js';

export class MongoService extends BaseService {
  id = 'mongo';
  name = 'MongoDB';
  description = 'Exploracao de collections, consultas, agregacoes e operacoes em lote.';
  category = 'database' as const;
  private client: MongoClient;
  private dbName: string;

  constructor() {
    super();
    const host = process.env.MONGO_HOST || 'mongo';
    const port = process.env.MONGO_PORT || '27017';
    const user = process.env.MONGO_USER || 'app';
    const password = process.env.MONGO_PASSWORD;
    this.dbName = process.env.MONGO_DB || 'app';
    const authSource = process.env.MONGO_AUTH_SOURCE || this.dbName;
    const uri = password
      ? `mongodb://${user}:${encodeURIComponent(password)}@${host}:${port}/${this.dbName}?authSource=${authSource}`
      : `mongodb://${host}:${port}/${this.dbName}`;

    this.client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
    });

    this.setOperations([
      {
        id: 'listCollections',
        capability: 'documents',
        title: 'List Collections',
        description: 'Lista as collections do banco configurado.',
        handler: async () => {
          const db = await this.getDb();
          const collections = await db.listCollections().toArray();
          return { database: this.dbName, collections: collections.map((collection) => collection.name) };
        },
      },
      {
        id: 'collectionStats',
        capability: 'documents',
        title: 'Collection Stats',
        description: 'Retorna estatisticas basicas de uma collection.',
        input: {
          fields: [{ name: 'collection', label: 'Collection', type: 'text', required: true }],
        },
        schema: z.object({
          collection: z.string().min(1),
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const stats = await db.command({ collStats: body.collection as string });
          return stats;
        },
      },
      {
        id: 'find',
        capability: 'documents',
        title: 'Find Documents',
        description: 'Executa um find com filtro e projecao.',
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'filter', label: 'Filter JSON', type: 'json', defaultValue: '{}' },
            { name: 'projection', label: 'Projection JSON', type: 'json', defaultValue: '{}' },
            { name: 'limit', label: 'Limit', type: 'number', defaultValue: 100 },
            { name: 'sort', label: 'Sort JSON', type: 'json', defaultValue: '{}' },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          filter: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          projection: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          sort: jsonSchema(z.record(z.string(), z.unknown())).optional().default({}),
          limit: numberish(1, 1000).optional().default(100),
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const collection = db.collection(body.collection as string);
          const cursor = collection
            .find(body.filter as Document, {
              projection: body.projection as Document,
            })
            .sort(body.sort as Document)
            .limit((body.limit as number) || 100);

          const rows = await cursor.toArray();
          return { count: rows.length, rows };
        },
      },
      {
        id: 'aggregate',
        capability: 'documents',
        title: 'Aggregate',
        description: 'Executa um pipeline de agregacao.',
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'pipeline', label: 'Pipeline JSON', type: 'json', required: true, placeholder: '[{"$match":{}}]' },
            { name: 'limit', label: 'Limit', type: 'number', defaultValue: 100 },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          pipeline: jsonSchema(z.array(z.record(z.string(), z.unknown()))),
          limit: numberish(1, 1000).optional().default(100),
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const rows = await db
            .collection(body.collection as string)
            .aggregate(body.pipeline as Document[])
            .limit((body.limit as number) || 100)
            .toArray();
          return { count: rows.length, rows };
        },
      },
      {
        id: 'insertMany',
        capability: 'documents',
        title: 'Insert Many',
        description: 'Insere varios documentos em uma collection.',
        dangerous: true,
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'documents', label: 'Documents JSON', type: 'json', required: true, placeholder: '[{"name":"Alice"}]' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          documents: jsonSchema(z.array(z.record(z.string(), z.unknown())).min(1)),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const result = await db.collection(body.collection as string).insertMany(body.documents as Document[]);
          return {
            insertedCount: result.insertedCount,
            insertedIds: result.insertedIds,
          };
        },
      },
      {
        id: 'updateMany',
        capability: 'documents',
        title: 'Update Many',
        description: 'Atualiza documentos usando filtro e update document.',
        dangerous: true,
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'filter', label: 'Filter JSON', type: 'json', required: true },
            { name: 'update', label: 'Update JSON', type: 'json', required: true, placeholder: '{"$set":{"active":true}}' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          filter: jsonSchema(z.record(z.string(), z.unknown())),
          update: jsonSchema(z.record(z.string(), z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const result = await db
            .collection(body.collection as string)
            .updateMany(body.filter as Document, body.update as Document);
          return {
            matchedCount: result.matchedCount,
            modifiedCount: result.modifiedCount,
            upsertedCount: result.upsertedCount,
          };
        },
      },
      {
        id: 'deleteMany',
        capability: 'documents',
        title: 'Delete Many',
        description: 'Remove documentos em lote.',
        dangerous: true,
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            { name: 'filter', label: 'Filter JSON', type: 'json', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          filter: jsonSchema(z.record(z.string(), z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const result = await db.collection(body.collection as string).deleteMany(body.filter as Document);
          return { deletedCount: result.deletedCount };
        },
      },
      {
        id: 'bulkWrite',
        capability: 'documents',
        title: 'Bulk Write',
        description: 'Executa operacoes nativas de bulkWrite para cobrir cenarios nao previstos no catalogo curado.',
        dangerous: true,
        input: {
          fields: [
            { name: 'collection', label: 'Collection', type: 'text', required: true },
            {
              name: 'operations',
              label: 'Operations JSON',
              type: 'json',
              required: true,
              placeholder: '[{"insertOne":{"document":{"name":"Alice"}}}]',
            },
            { name: 'ordered', label: 'Ordered', type: 'boolean', defaultValue: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          collection: z.string().min(1),
          operations: jsonSchema(z.array(z.record(z.string(), z.unknown())).min(1)),
          ordered: z.boolean().optional().default(true),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const result = await db.collection(body.collection as string).bulkWrite(body.operations as never[], {
            ordered: (body.ordered as boolean) ?? true,
          });
          return {
            insertedCount: result.insertedCount,
            matchedCount: result.matchedCount,
            modifiedCount: result.modifiedCount,
            deletedCount: result.deletedCount,
            upsertedCount: result.upsertedCount,
            upsertedIds: result.upsertedIds,
          };
        },
      },
      {
        id: 'command',
        capability: 'diagnostics',
        title: 'Run Command',
        description: 'Executa qualquer comando nativo do MongoDB no banco atual ou em outro database informado.',
        dangerous: true,
        input: {
          fields: [
            { name: 'command', label: 'Command JSON', type: 'json', required: true, placeholder: '{"buildInfo":1}' },
            { name: 'database', label: 'Database', type: 'text', defaultValue: this.dbName },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          command: jsonSchema(z.record(z.string(), z.unknown())),
          database: z.string().optional().default(this.dbName),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.client.connect();
          return this.client.db((body.database as string) || this.dbName).command(body.command as Document);
        },
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const db = await this.getDb();
        const collections = await db.listCollections().toArray();
        const serverInfo = await this.client.db('admin').command({ buildInfo: 1 });
        return {
          collections: collections.map((collection) => collection.name),
          version: serverInfo.version,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  private async getDb() {
    await this.client.connect();
    return this.client.db(this.dbName);
  }
}
