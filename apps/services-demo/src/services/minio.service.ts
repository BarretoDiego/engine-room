import { Client as MinioClient } from 'minio';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class MinioService extends BaseService {
  name = 'MinIO';
  private client: MinioClient;

  constructor() {
    super();
    this.client = new MinioClient({
      endPoint: process.env.MINIO_HOST || 'minio',
      port: parseInt(process.env.MINIO_PORT || '9000'),
      useSSL: process.env.MINIO_USE_SSL === 'true',
      accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
      secretKey: process.env.MINIO_SECRET_KEY || '',
    });
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const buckets = await this.client.listBuckets();

        const bucketDetails = await Promise.all(
          buckets.map(async (bucket) => {
            try {
              const objectsList = await new Promise<{ name: string; size: number }[]>((resolve, reject) => {
                const items: { name: string; size: number }[] = [];
                const stream = this.client.listObjects(bucket.name, '', true);
                stream.on('data', (obj) => items.push({ name: obj.name, size: obj.size }));
                stream.on('error', reject);
                stream.on('end', () => resolve(items));
              });

              return {
                name: bucket.name,
                creationDate: bucket.creationDate,
                objectCount: objectsList.length,
              };
            } catch {
              return { name: bucket.name, creationDate: bucket.creationDate, objectCount: 0 };
            }
          })
        );

        return {
          buckets: bucketDetails,
          bucketCount: buckets.length,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }
}
