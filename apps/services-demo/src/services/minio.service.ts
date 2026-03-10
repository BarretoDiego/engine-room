import { Client as MinioClient } from 'minio';
import { z } from 'zod';
import { BaseService, ServiceInvocationError } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { jsonSchema } from '../utils/schema.js';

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
            { name: 'region', label: 'Region', type: 'select', defaultValue: 'us-east-1', options: [{ label: 'us-east-1', value: 'us-east-1' }, { label: 'us-west-2', value: 'us-west-2' }, { label: 'eu-west-1', value: 'eu-west-1' }, { label: 'sa-east-1', value: 'sa-east-1' }, { label: 'ap-southeast-1', value: 'ap-southeast-1' }] },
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
      {
        id: 'presignedGetObject',
        capability: 'storage',
        title: 'Presigned Get URL',
        description: 'Gera uma URL assinada para download de objeto.',
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'key', label: 'Object Key', type: 'text', required: true },
            { name: 'expirySeconds', label: 'Expiry Seconds', type: 'number', defaultValue: 3600 },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          key: z.string().min(1),
          expirySeconds: z.preprocess((value) => Number(value || 3600), z.number().min(1).max(604800)).optional().default(3600),
        }),
        handler: async ({ body }) => ({
          bucket: body.bucket,
          key: body.key,
          url: await this.client.presignedGetObject(
            body.bucket as string,
            body.key as string,
            body.expirySeconds as number
          ),
        }),
      },
      {
        id: 'presignedPutObject',
        capability: 'storage',
        title: 'Presigned Put URL',
        description: 'Gera uma URL assinada para upload direto de objeto.',
        dangerous: true,
        input: {
          fields: [
            { name: 'bucket', label: 'Bucket', type: 'text', required: true },
            { name: 'key', label: 'Object Key', type: 'text', required: true },
            { name: 'expirySeconds', label: 'Expiry Seconds', type: 'number', defaultValue: 3600 },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          bucket: z.string().min(3),
          key: z.string().min(1),
          expirySeconds: z.preprocess((value) => Number(value || 3600), z.number().min(1).max(604800)).optional().default(3600),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => ({
          bucket: body.bucket,
          key: body.key,
          url: await this.client.presignedPutObject(
            body.bucket as string,
            body.key as string,
            body.expirySeconds as number
          ),
        }),
      },
      {
        id: 'clientMethod',
        capability: 'storage',
        title: 'Native Client Method',
        description: 'Executa um metodo nativo do client MinIO para cobrir funcionalidades fora do catalogo curado.',
        dangerous: true,
        responseKind: 'json',
        input: {
          contentType: 'multipart',
          fields: [
            { name: 'method', label: 'Client Method', type: 'text', required: true, placeholder: 'bucketExists' },
            {
              name: 'args',
              label: 'Args JSON',
              type: 'json',
              required: true,
              placeholder: '["bucket-name"]'
            },
            { name: 'file', label: 'Optional File', type: 'file', accept: '*/*' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          method: z.string().min(1),
          args: jsonSchema(z.array(z.unknown())),
          confirm: z.boolean(),
        }),
        handler: async ({ body, files }) => {
          const methodName = body.method as string;
          const fn = (this.client as unknown as Record<string, unknown>)[methodName];
          if (typeof fn !== 'function') {
            throw new ServiceInvocationError('validation_error', `Unknown MinIO client method '${methodName}'`, 400);
          }

          const file = files.file?.[0];
          const args = (body.args as unknown[]).map((arg) => {
            if (arg === '__file_buffer__') return file?.buffer;
            if (arg === '__file_size__') return file?.size;
            if (arg === '__file_name__') return file?.originalname;
            if (arg === '__file_mime__') return file?.mimetype;
            return arg;
          });

          const result = await (fn as (...args: unknown[]) => Promise<unknown>).apply(this.client, args);

          if (result && typeof result === 'object' && 'on' in result && typeof result.on === 'function') {
            return this.binary(await streamToBuffer(result as NodeJS.ReadableStream), 'application/octet-stream');
          }

          return {
            method: methodName,
            args,
            result,
          };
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
