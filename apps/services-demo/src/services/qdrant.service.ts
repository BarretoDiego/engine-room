import axios from 'axios';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class QdrantService extends BaseService {
  name = 'Qdrant';
  private endpoint: string;

  constructor() {
    super();
    this.endpoint = process.env.QDRANT_ENDPOINT || 'http://qdrant:6333';
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [collectionsRes, healthRes] = await Promise.all([
          axios.get(`${this.endpoint}/collections`, { timeout: 5000 }),
          axios.get(`${this.endpoint}/health`, { timeout: 5000 }),
        ]);

        return {
          collections: collectionsRes.data.result?.collections?.map((c: { name: string }) => c.name) || [],
          status: healthRes.data.status || 'ok',
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }
}
