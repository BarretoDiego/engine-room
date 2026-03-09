import axios from 'axios';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class OllamaService extends BaseService {
  name = 'Ollama';
  private endpoint: string;

  constructor() {
    super();
    this.endpoint = process.env.OLLAMA_ENDPOINT || 'http://ollama:11434';
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [modelsRes, versionRes] = await Promise.all([
          axios.get(`${this.endpoint}/api/tags`, { timeout: 5000 }),
          axios.get(`${this.endpoint}/api/version`, { timeout: 5000 }).catch(() => ({ data: { version: 'unknown' } })),
        ]);

        return {
          models: modelsRes.data.models?.map((m: { name: string; size: number }) => ({
            name: m.name,
            size: m.size,
          })) || [],
          version: versionRes.data.version,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }
}
