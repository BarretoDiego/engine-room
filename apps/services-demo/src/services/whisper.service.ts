import axios from 'axios';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class WhisperService extends BaseService {
  name = 'Whisper ASR';
  private endpoint: string;

  constructor() {
    super();
    this.endpoint = process.env.WHISPER_ENDPOINT || 'http://whisper-asr:9000';
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        // Check if the ASR service is responsive
        const healthRes = await axios.get(`${this.endpoint}/health`, {
          timeout: 5000,
          validateStatus: () => true,
        });

        // Try to get available models if possible
        let models: string[] = [];
        try {
          const modelsRes = await axios.get(`${this.endpoint}/asr/models`, { timeout: 5000 });
          models = modelsRes.data || [];
        } catch {
          // Models endpoint might not exist
        }

        return {
          healthy: healthRes.status < 500,
          statusCode: healthRes.status,
          models,
          docsUrl: `${this.endpoint}/docs`,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }
}
