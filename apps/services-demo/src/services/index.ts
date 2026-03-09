export { BaseService } from './base.service.js';
export { PostgresService } from './postgres.service.js';
export { MySqlService } from './mysql.service.js';
export { MongoService } from './mongo.service.js';
export { RedisService } from './redis.service.js';
export { RabbitMQService } from './rabbitmq.service.js';
export { MinioService } from './minio.service.js';
export { LocalstackService } from './localstack.service.js';
export { QdrantService } from './qdrant.service.js';
export { OllamaService } from './ollama.service.js';
export { WhisperService } from './whisper.service.js';
export { TTSService } from './tts.service.js';

import { PostgresService } from './postgres.service.js';
import { MySqlService } from './mysql.service.js';
import { MongoService } from './mongo.service.js';
import { RedisService } from './redis.service.js';
import { RabbitMQService } from './rabbitmq.service.js';
import { MinioService } from './minio.service.js';
import { LocalstackService } from './localstack.service.js';
import { QdrantService } from './qdrant.service.js';
import { OllamaService } from './ollama.service.js';
import { WhisperService } from './whisper.service.js';
import { TTSService } from './tts.service.js';
import { ServiceStatus, ServiceInfo } from '../types/index.js';

export const services = {
  postgres: new PostgresService(),
  mysql: new MySqlService(),
  mongo: new MongoService(),
  redis: new RedisService(),
  rabbitmq: new RabbitMQService(),
  minio: new MinioService(),
  localstack: new LocalstackService(),
  qdrant: new QdrantService(),
  ollama: new OllamaService(),
  whisper: new WhisperService(),
  tts: new TTSService(),
};

export const allServices = Object.values(services);

export function getServiceList(): ServiceInfo[] {
  return Object.keys(services).map((key) => ({
    id: key,
    name: services[key as keyof typeof services].name,
    endpoint: `/api/status/${key}`,
  }));
}

export async function getAllStatus(): Promise<ServiceStatus[]> {
  return Promise.all(allServices.map((service) => service.getStatus()));
}
