import amqp from 'amqplib';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class RabbitMQService extends BaseService {
  name = 'RabbitMQ';
  private host: string;
  private port: number;
  private user: string;
  private password: string;

  constructor() {
    super();
    this.host = process.env.RABBITMQ_HOST || 'rabbitmq';
    this.port = parseInt(process.env.RABBITMQ_PORT || '5672');
    this.user = process.env.RABBITMQ_USER || 'admin';
    this.password = process.env.RABBITMQ_PASSWORD || '';
  }

  async getStatus(): Promise<ServiceStatus> {
    let connection: amqp.ChannelModel | null = null;

    try {
      const { result, latency } = await this.measureLatency(async () => {
        const url = `amqp://${this.user}:${encodeURIComponent(this.password)}@${this.host}:${this.port}`;
        connection = await amqp.connect(url);
        const channel = await connection.createChannel();

        // Close channel
        await channel.close();

        return {
          connected: true,
          endpoint: `${this.host}:${this.port}`,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    } finally {
      if (connection) {
        await connection.close();
      }
    }
  }
}
