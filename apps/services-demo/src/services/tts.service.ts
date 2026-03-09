import axios from 'axios';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class TTSService extends BaseService {
  name = 'OpenAI Edge TTS';
  private endpoint: string;
  private apiKey: string;

  constructor() {
    super();
    this.endpoint = process.env.TTS_ENDPOINT || 'http://openai-edge-tts:5050';
    this.apiKey = process.env.TTS_API_KEY || 'your_api_key_here';
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        // Get available models (usually doesn't require auth)
        const modelsRes = await axios.get(`${this.endpoint}/v1/models`, {
          timeout: 5000,
        });

        // Try to get voices
        let voices: string[] = [];
        try {
          const voicesRes = await axios.get(`${this.endpoint}/v1/voices`, {
            headers: { Authorization: `Bearer ${this.apiKey}` },
            timeout: 5000,
          });
          voices = voicesRes.data?.voices?.map((v: { name: string }) => v.name) || [];
        } catch {
          // Voices might require auth
        }

        return {
          models: modelsRes.data?.data?.map((m: { id: string }) => m.id) || [],
          voices,
          endpoint: this.endpoint,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }
}
