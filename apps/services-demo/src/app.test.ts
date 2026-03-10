import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from './app.js';
import { BaseService } from './services/base.service.js';
import { ServiceStatus } from './types/index.js';

class FakeService extends BaseService {
  id = 'fake';
  name = 'Fake Service';
  description = 'Test fixture service';
  category = 'ai' as const;

  constructor() {
    super();
    this.setOperations([
      {
        id: 'echo',
        capability: 'diagnostics',
        title: 'Echo',
        description: 'Returns the payload',
        schema: z.object({
          value: z.string(),
        }),
        input: {
          fields: [{ name: 'value', label: 'Value', type: 'text', required: true }],
        },
        handler: async ({ body }) => ({ echoed: body.value }),
      },
      {
        id: 'danger',
        capability: 'models',
        title: 'Danger',
        description: 'Requires confirmation',
        dangerous: true,
        schema: z.object({
          confirm: z.boolean(),
        }),
        input: {
          fields: [{ name: 'confirm', label: 'Confirm', type: 'boolean', required: true }],
        },
        handler: async () => ({ ok: true }),
      },
      {
        id: 'audio',
        capability: 'audio',
        title: 'Audio',
        description: 'Returns audio bytes',
        responseKind: 'audio',
        handler: async () => this.binary(Buffer.from('sound'), 'audio/mp3', 'sound.mp3', 'audio'),
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    return this.success({ healthy: true }, 3);
  }
}

describe('createApp', () => {
  const app = createApp([new FakeService()]);

  it('lists service descriptors', async () => {
    const response = await request(app).get('/api/services');

    expect(response.status).toBe(200);
    expect(response.body.services).toHaveLength(1);
    expect(response.body.services[0].id).toBe('fake');
    expect(response.body.services[0].operationCount).toBe(3);
  });

  it('returns full descriptor with status', async () => {
    const response = await request(app).get('/api/services/fake');

    expect(response.status).toBe(200);
    expect(response.body.id).toBe('fake');
    expect(response.body.operations).toHaveLength(3);
    expect(response.body.status.status).toBe('ok');
  });

  it('invokes a normal operation', async () => {
    const response = await request(app).post('/api/services/fake/operations/echo').send({ value: 'hello' });

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(response.body.data.echoed).toBe('hello');
  });

  it('rejects dangerous operation without confirm', async () => {
    const response = await request(app).post('/api/services/fake/operations/danger').send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
  });

  it('serves binary/audio responses', async () => {
    const response = await request(app).post('/api/services/fake/operations/audio').buffer(true);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('audio/mp3');
    expect(Buffer.isBuffer(response.body)).toBe(true);
    expect(response.body.toString('utf-8')).toBe('sound');
  });

  it('keeps legacy status endpoint working', async () => {
    const response = await request(app).get('/api/status/fake');

    expect(response.status).toBe(200);
    expect(response.body.id).toBe('fake');
    expect(response.body.status).toBe('ok');
  });
});
