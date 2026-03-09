import { ServiceStatus } from '../types/index.js';

export abstract class BaseService {
  abstract name: string;

  abstract getStatus(): Promise<ServiceStatus>;

  protected async measureLatency<T>(
    fn: () => Promise<T>
  ): Promise<{ result: T; latency: number }> {
    const start = Date.now();
    const result = await fn();
    return { result, latency: Date.now() - start };
  }

  protected success(data?: Record<string, unknown>, latency?: number): ServiceStatus {
    return {
      name: this.name,
      status: 'ok',
      data,
      latency,
    };
  }

  protected error(message: string): ServiceStatus {
    return {
      name: this.name,
      status: 'error',
      message,
    };
  }

  protected unavailable(message: string): ServiceStatus {
    return {
      name: this.name,
      status: 'unavailable',
      message,
    };
  }
}
