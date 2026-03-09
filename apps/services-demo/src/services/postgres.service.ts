import { Pool } from 'pg';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class PostgresService extends BaseService {
  name = 'PostgreSQL';
  private pool: Pool;

  constructor() {
    super();
    this.pool = new Pool({
      host: process.env.POSTGRES_HOST || 'postgres',
      port: parseInt(process.env.POSTGRES_PORT || '5432'),
      user: process.env.POSTGRES_USER || 'app',
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB || 'app',
      connectionTimeoutMillis: 5000,
    });
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const client = await this.pool.connect();
        try {
          const tablesRes = await client.query(`
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public'
            ORDER BY table_name
          `);
          const versionRes = await client.query('SELECT version()');
          return {
            tables: tablesRes.rows.map((r) => r.table_name),
            version: versionRes.rows[0].version,
          };
        } finally {
          client.release();
        }
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : 'Unknown error');
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
