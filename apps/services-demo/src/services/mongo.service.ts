import { MongoClient } from 'mongodb';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class MongoService extends BaseService {
  name = 'MongoDB';
  private client: MongoClient;

  constructor() {
    super();
    const host = process.env.MONGO_HOST || 'mongo';
    const port = process.env.MONGO_PORT || '27017';
    const user = process.env.MONGO_USER || 'app';
    const password = process.env.MONGO_PASSWORD;
    const db = process.env.MONGO_DB || 'app';

    const authSource = process.env.MONGO_AUTH_SOURCE || 'app';
    const uri = password
      ? `mongodb://${user}:${encodeURIComponent(password)}@${host}:${port}/${db}?authSource=${authSource}`
      : `mongodb://${host}:${port}/${db}`;

    this.client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
    });
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        await this.client.connect();
        const db = this.client.db();
        const collections = await db.listCollections().toArray();
        const adminDb = this.client.db('admin');
        const serverInfo = await adminDb.command({ buildInfo: 1 });

        return {
          collections: collections.map((c) => c.name),
          version: serverInfo.version,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
