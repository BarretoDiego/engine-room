import mysql from 'mysql2/promise';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';

export class MySqlService extends BaseService {
  name = 'MySQL';
  private pool: mysql.Pool;

  constructor() {
    super();
    this.pool = mysql.createPool({
      host: process.env.MYSQL_HOST || 'mysql',
      port: parseInt(process.env.MYSQL_PORT || '3306'),
      user: process.env.MYSQL_USER || 'app',
      password: process.env.MYSQL_PASSWORD,
      database: process.env.MYSQL_DATABASE || 'app',
      connectionLimit: 5,
      connectTimeout: 5000,
    });
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const connection = await this.pool.getConnection();
        try {
          const [tables] = await connection.query(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = ?",
            [process.env.MYSQL_DATABASE || 'app']
          );
          const [version] = await connection.query('SELECT version() as v');
          return {
            tables: (tables as mysql.RowDataPacket[]).map((r) => r.table_name || r.TABLE_NAME),
            version: (version as mysql.RowDataPacket[])[0].v,
          };
        } finally {
          connection.release();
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
