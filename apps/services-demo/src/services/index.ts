export { BaseService, ServiceInvocationError } from './base.service.js';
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

import { ServiceDescriptor, ServiceInfo, ServiceStatus } from '../types/index.js';
import { BaseService } from './base.service.js';
import { LocalstackService } from './localstack.service.js';
import { MinioService } from './minio.service.js';
import { MongoService } from './mongo.service.js';
import { MySqlService } from './mysql.service.js';
import { OllamaService } from './ollama.service.js';
import { PostgresService } from './postgres.service.js';
import { QdrantService } from './qdrant.service.js';
import { RabbitMQService } from './rabbitmq.service.js';
import { RedisService } from './redis.service.js';
import { TTSService } from './tts.service.js';
import { WhisperService } from './whisper.service.js';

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
} satisfies Record<string, BaseService>;

export type ServiceRegistry = typeof services;
export const allServices = Object.values(services);

export function getServiceList(registry: BaseService[] = allServices): ServiceInfo[] {
  return registry.map((service) => service.getInfo());
}

export function getService(serviceName: string, registry: BaseService[] = allServices): BaseService | undefined {
  return registry.find((service) => service.id === serviceName);
}

export function getServiceDescriptor(
  serviceName: string,
  registry: BaseService[] = allServices
): ServiceDescriptor | undefined {
  return getService(serviceName, registry)?.getDescriptor();
}

export async function getAllStatus(registry: BaseService[] = allServices): Promise<ServiceStatus[]> {
  return Promise.all(registry.map((service) => service.getStatus()));
}

export async function disposeServices(registry: BaseService[] = allServices): Promise<void> {
  await Promise.all(registry.map((service) => service.close()));
}
