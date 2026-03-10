import { Pool } from 'pg';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { numberish } from '../utils/schema.js';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/;

function safeIdentifier(value: string, label: string) {
  if (!IDENTIFIER.test(value)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return value;
}

export class PostgresService extends BaseService {
  id = 'postgres';
  name = 'PostgreSQL';
  description = 'Ferramentas operacionais para esquema, consultas SQL, explain plans e execucao controlada.';
  category = 'database' as const;
  private pool: Pool;

  constructor() {
    super();
    this.pool = new Pool({
      host: process.env.POSTGRES_HOST || 'postgres',
      port: parseInt(process.env.POSTGRES_PORT || '5432', 10),
      user: process.env.POSTGRES_USER || 'app',
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB || 'app',
      connectionTimeoutMillis: 5000,
    });

    this.setOperations([
      {
        id: 'listSchemas',
        capability: 'schema',
        title: 'List Schemas',
        description: 'Lista os schemas disponiveis no banco atual.',
        handler: async () => {
          const rows = await this.query(
            `SELECT schema_name
             FROM information_schema.schemata
             WHERE schema_name NOT IN ('information_schema', 'pg_catalog')
             ORDER BY schema_name`
          );
          return { schemas: rows.map((row) => row.schema_name) };
        },
      },
      {
        id: 'listTables',
        capability: 'schema',
        title: 'List Tables',
        description: 'Lista as tabelas de um schema.',
        input: {
          fields: [
            {
              name: 'schema',
              label: 'Schema',
              type: 'text',
              defaultValue: 'public',
            },
          ],
        },
        schema: z.object({
          schema: z.string().default('public'),
        }),
        handler: async ({ body }) => {
          const schema = safeIdentifier((body.schema as string) || 'public', 'schema');
          const rows = await this.query(
            `SELECT table_name
             FROM information_schema.tables
             WHERE table_schema = $1
             ORDER BY table_name`,
            [schema]
          );
          return { schema, tables: rows.map((row) => row.table_name) };
        },
      },
      {
        id: 'describeTable',
        capability: 'schema',
        title: 'Describe Table',
        description: 'Detalha colunas, tipos e nulabilidade de uma tabela.',
        input: {
          fields: [
            { name: 'schema', label: 'Schema', type: 'text', defaultValue: 'public', required: true },
            { name: 'table', label: 'Table', type: 'text', required: true },
          ],
        },
        schema: z.object({
          schema: z.string().default('public'),
          table: z.string().min(1),
        }),
        handler: async ({ body }) => {
          const schema = safeIdentifier((body.schema as string) || 'public', 'schema');
          const table = safeIdentifier(body.table as string, 'table');
          const rows = await this.query(
            `SELECT column_name, data_type, is_nullable, column_default, ordinal_position
             FROM information_schema.columns
             WHERE table_schema = $1 AND table_name = $2
             ORDER BY ordinal_position`,
            [schema, table]
          );
          return { schema, table, columns: rows };
        },
      },
      {
        id: 'query',
        capability: 'query',
        title: 'Run Query',
        description: 'Executa consultas SQL com limite de linhas.',
        input: {
          fields: [
            { name: 'sql', label: 'SQL', type: 'textarea', required: true, placeholder: 'SELECT * FROM users' },
            { name: 'limit', label: 'Limit', type: 'number', defaultValue: 100 },
          ],
        },
        schema: z.object({
          sql: z.string().min(1),
          limit: numberish(1, 1000).optional().default(100),
        }),
        handler: async ({ body }) => {
          const sql = body.sql as string;
          const limit = (body.limit as number) || 100;
          const boundedSql = `SELECT * FROM (${sql}) AS services_demo_query LIMIT ${Math.min(limit, 1000)}`;
          const result = await this.rawQuery(boundedSql);
          return {
            rowCount: result.rowCount,
            fields: result.fields.map((field) => field.name),
            rows: result.rows,
          };
        },
      },
      {
        id: 'execute',
        capability: 'query',
        title: 'Execute Statement',
        description: 'Executa instrucoes SQL mutantes.',
        dangerous: true,
        input: {
          fields: [
            { name: 'sql', label: 'SQL', type: 'textarea', required: true, placeholder: 'UPDATE users SET active = true' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          sql: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const result = await this.rawQuery(body.sql as string);
          return {
            command: result.command,
            rowCount: result.rowCount,
          };
        },
      },
      {
        id: 'explain',
        capability: 'query',
        title: 'Explain Query',
        description: 'Executa EXPLAIN FORMAT JSON em uma consulta SQL.',
        input: {
          fields: [
            { name: 'sql', label: 'SQL', type: 'textarea', required: true, placeholder: 'SELECT * FROM users' },
          ],
        },
        schema: z.object({
          sql: z.string().min(1),
        }),
        handler: async ({ body }) => {
          const result = await this.rawQuery(`EXPLAIN (FORMAT JSON) ${body.sql as string}`);
          return {
            plan: result.rows[0]['QUERY PLAN'],
          };
        },
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [tablesRes, versionRes] = await Promise.all([
          this.query(
            `SELECT table_name
             FROM information_schema.tables
             WHERE table_schema = 'public'
             ORDER BY table_name`
          ),
          this.query('SELECT version()'),
        ]);

        return {
          tables: tablesRes.map((row) => row.table_name),
          version: versionRes[0]?.version,
        };
      });

      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private async query(sql: string, params: unknown[] = []) {
    const client = await this.pool.connect();
    try {
      const result = await client.query(sql, params);
      return result.rows;
    } finally {
      client.release();
    }
  }

  private async rawQuery(sql: string) {
    const client = await this.pool.connect();
    try {
      return await client.query(sql);
    } finally {
      client.release();
    }
  }
}
