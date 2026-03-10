import { Client as MinioClient } from 'minio';
import { z } from 'zod';
import { BaseService, ServiceInvocationError } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export class MinioService extends BaseService {
  id = 'minio';
  name = 'MinIO';
  description = 'Gerenciamento de buckets e objetos, incluindo upload, download e policies.';
  category = 'storage' as const;
  private client: MinioClient;
  private host: string;
  private port: number;

  constructor() {
    super();
    this.host = process.env.MINIO_HOST || 'minio';
    this.port = parseInt(process.env.MINIO_PORT || '9000', 10);
    this.client = new MinioClient({
      endPoint: this.host,
      port: this.port,
      useSSL: process.env.MINIO_USE_SSL === 'true',
      accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
      secretKey: process.env.MINIO_SECRET_KEY || '',
    });

    this.setOperations([
      {
        id: 'listBuckets',
        capability: 'storage',
        title: 'List Buckets',
        description: 'Lista buckets e contagem resumida de objetos.',
        handler: async () => {
          const buckets = await this.client.listBuckets();
          const details = await Promise.all(
            buckets.map(async (bucket) => ({
              name: bucket.name,
              creationDate: bucket.creationDate,
              objectCount: await this.countObjects(bucket.name),
            }))
          );
          return { buckets: details };
        },
      },
      {
        id: 'createBucket',
        capability: 'storage',
        title: 'Create Bucket',
        description: 'Cria um novo bucket.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'region', label: 'Region', type: 'text', defaultValue: 'us-east-1' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          region: z.string().default('us-east-1'),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.client.makeBucket(body.bucket as string, body.region as string);
          return { ok: true, bucket: body.bucket, region: body.region };
        },
      },
      {
        id: 'deleteBucket',
        capability: 'storage',
        title: 'Delete Bucket',
        description: 'Remove um bucket vazio.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.client.removeBucket(body.bucket as string);
          return { ok: true, bucket: body.bucket };
        },
      },
      {
        id: 'listObjects',
        capability: 'storage',
        title: 'List Objects',
        description: 'Lista objetos de um bucket com prefixo opcional.',
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'prefix', label: 'Prefix', type: 'text' },
            { name: 'recursive', label: 'Recursive', type: 'boolean', defaultValue: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          prefix: z.string().optional(),
          recursive: z.boolean().optional().default(true),
        }),
        handler: async ({ body }) => ({
          bucket: body.bucket,
          objects: await this.listObjects(body.bucket as string, (body.prefix as string) || '', (body.recursive as boolean) ?? true),
        }),
      },
      {
        id: 'statObject',
        capability: 'storage',
        title: 'Stat Object',
        description: 'Retorna metadados de um objeto.',
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'key', label: 'Object Key', type: 'text', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          key: z.string().min(1),
        }),
        handler: async ({ body }) => {
          const stat = await this.client.statObject(body.bucket as string, body.key as string);
          return { bucket: body.bucket, key: body.key, stat };
        },
      },
      {
        id: 'downloadObject',
        capability: 'storage',
        title: 'Download Object',
        description: 'Baixa um objeto e responde em binario.',
        responseKind: 'binary',
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'key', label: 'Object Key', type: 'text', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          key: z.string().min(1),
        }),
        handler: async ({ body }) => {
          const stream = await this.client.getObject(body.bucket as string, body.key as string);
          const stat = await this.client.statObject(body.bucket as string, body.key as string);
          return this.binary(
            await streamToBuffer(stream),
            stat.metaData?.['content-type'] || 'application/octet-stream',
            (body.key as string).split('/').pop()
          );
        },
      },
      {
        id: 'uploadObject',
        capability: 'storage',
        title: 'Upload Object',
        description: 'Faz upload multipart para um bucket.',
        dangerous: true,
        input: {
          contentType: 'multipart',
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'key', label: 'Object Key', type: 'text', required: true },
            { name: 'file', label: 'File', type: 'file', required: true, accept: '*/*' },
            { name: 'contentType', label: 'Content Type', type: 'text' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          key: z.string().min(1),
          contentType: z.string().optional(),
          confirm: z.boolean(),
        }),
        handler: async ({ body, files }) => {
          const file = files.file?.[0];
          if (!file) {
            throw new ServiceInvocationError('validation_error', 'Missing multipart file field "file"', 400);
          }
          await this.client.putObject(body.bucket as string, body.key as string, file.buffer, file.size, {
            'Content-Type': (body.contentType as string) || file.mimetype || 'application/octet-stream',
          });
          return {
            ok: true,
            bucket: body.bucket,
            key: body.key,
            size: file.size,
            fileName: file.originalname,
          };
        },
      },
      {
        id: 'deleteObject',
        capability: 'storage',
        title: 'Delete Object',
        description: 'Remove um objeto de um bucket.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'key', label: 'Object Key', type: 'text', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          key: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.client.removeObject(body.bucket as string, body.key as string);
          return { ok: true, bucket: body.bucket, key: body.key };
        },
      },
      {
        id: 'getBucketPolicy',
        capability: 'storage',
        title: 'Get Bucket Policy',
        description: 'Le a policy JSON de um bucket.',
        input: {
          fields: [{ name: 'bucket', label: 'Bucket', type: 'text', required: true }],
        },
        schema: z.object({
          bucket: z.string().min(3),
        }),
        handler: async ({ body }) => {
          const rawPolicy = await this.client.getBucketPolicy(body.bucket as string);
          return {
            bucket: body.bucket,
            policy: rawPolicy ? JSON.parse(rawPolicy) : null,
          };
        },
      },
      {
        id: 'setBucketPolicy',
        capability: 'storage',
        title: 'Set Bucket Policy',
        description: 'Atualiza a policy JSON de um bucket.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'policy', label: 'Policy JSON', type: 'json', required: true },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          policy: z.preprocess((value) => (typeof value === 'string' ? JSON.parse(value) : value), z.record(z.string(), z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          await this.client.setBucketPolicy(body.bucket as string, JSON.stringify(body.policy));
          return { ok: true, bucket: body.bucket };
        },
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const buckets = await this.client.listBuckets();
        return {
          buckets: await Promise.all(
            buckets.map(async (bucket) => ({
              name: bucket.name,
              creationDate: bucket.creationDate,
              objectCount: await this.countObjects(bucket.name),
            }))
          ),
          bucketCount: buckets.length,
          endpoint: `http://${this.host}:${this.port}`,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }

  private async countObjects(bucketName: string) {
    const objects = await this.listObjects(bucketName, '', true);
    return objects.length;
  }

  private async listObjects(bucketName: string, prefix: string, recursive: boolean) {
    return new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
      const items: Array<Record<string, unknown>> = [];
      const stream = this.client.listObjects(bucketName, prefix, recursive);
      stream.on('data', (entry) => {
        items.push({
          name: entry.name,
          size: entry.size,
          lastModified: entry.lastModified,
          etag: entry.etag,
        });
      });
      stream.on('error', reject);
      stream.on('end', () => resolve(items));
    });
  }
}
