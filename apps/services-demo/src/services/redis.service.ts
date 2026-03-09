import { createClient } from 'redis';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class RedisService extends BaseService {
  name = 'Redis';
  private client: ReturnType<typeof createClient>;

  constructor() {
    super();
    const host = process.env.REDIS_HOST || 'redis';
    const port = parseInt(process.env.REDIS_PORT || '6379');
    const password = process.env.REDIS_PASSWORD;

    this.client = createClient({
      socket: {
        host,
        port,
        connectTimeout: 5000,
      },
      password,
    });
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        if (!this.client.isOpen) {
          await this.client.connect();
        }

        const info = await this.client.info('server');
        const dbsize = await this.client.dbSize();

        // Parse Redis version from INFO
        const versionMatch = info.match(/redis_version:([^\r\n]+)/);
        const version = versionMatch ? versionMatch[1] : 'unknown';

        return {
          keyCount: dbsize,
          version,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }

  async close(): Promise<void> {
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }
}
