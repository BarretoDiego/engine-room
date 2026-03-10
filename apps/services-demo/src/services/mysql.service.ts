import mysql from 'mysql2/promise';
import { z } from 'zod';
import { BaseService } from './base.service.js';
import { ServiceStatus } from '../types/index.js';
import { numberish } from '../utils/schema.js';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/;

function safeIdentifier(value: string, label: string) {
  if (!IDENTIFIER.test(value)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return `\`${value}\``;
}

export class MySqlService extends BaseService {
  id = 'mysql';
  name = 'MySQL';
  description = 'Catalogo de schemas e tabelas, consultas SQL, explain e execucao controlada.';
  category = 'database' as const;
  private pool: mysql.Pool;

  constructor() {
    super();
    this.pool = mysql.createPool({
      host: process.env.MYSQL_HOST || 'mysql',
      port: parseInt(process.env.MYSQL_PORT || '3306', 10),
      user: process.env.MYSQL_USER || 'app',
      password: process.env.MYSQL_PASSWORD,
      database: process.env.MYSQL_DATABASE || 'app',
      connectionLimit: 5,
      connectTimeout: 5000,
    });

    this.setOperations([
      {
        id: 'listSchemas',
        capability: 'schema',
        title: 'List Schemas',
        description: 'Lista os schemas disponiveis no servidor MySQL.',
        handler: async () => {
          const rows = await this.query(
            `SELECT schema_name
             FROM information_schema.schemata
             WHERE schema_name NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
             ORDER BY schema_name`
          );
          return { schemas: rows.map((row) => row.schema_name || row.SCHEMA_NAME) };
        },
      },
      {
        id: 'listTables',
        capability: 'schema',
        title: 'List Tables',
        description: 'Lista tabelas de um schema.',
        input: {
          fields: [{ name: 'schema', label: 'Schema', type: 'text', defaultValue: process.env.MYSQL_DATABASE || 'app' }],
        },
        schema: z.object({
          schema: z.string().default(process.env.MYSQL_DATABASE || 'app'),
        }),
        handler: async ({ body }) => {
          const schema = body.schema as string;
          const rows = await this.query(
            `SELECT table_name
             FROM information_schema.tables
             WHERE table_schema = ?
             ORDER BY table_name`,
            [schema]
          );
          return { schema, tables: rows.map((row) => row.table_name || row.TABLE_NAME) };
        },
      },
      {
        id: 'describeTable',
        capability: 'schema',
        title: 'Describe Table',
        description: 'Mostra definicao das colunas de uma tabela.',
        input: {
          fields: [
            { name: 'schema', label: 'Schema', type: 'text', defaultValue: process.env.MYSQL_DATABASE || 'app', required: true },
            { name: 'table', label: 'Table', type: 'text', required: true },
          ],
        },
        schema: z.object({
          schema: z.string().default(process.env.MYSQL_DATABASE || 'app'),
          table: z.string().min(1),
        }),
        handler: async ({ body }) => {
          const rows = await this.query(
            `SELECT column_name, data_type, is_nullable, column_default, ordinal_position
             FROM information_schema.columns
             WHERE table_schema = ? AND table_name = ?
             ORDER BY ordinal_position`,
            [body.schema as string, body.table as string]
          );
          return {
            schema: body.schema,
            table: body.table,
            columns: rows,
          };
        },
      },
      {
        id: 'query',
        capability: 'query',
        title: 'Run Query',
        description: 'Executa SELECTs em subquery com limite de linhas.',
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
          const [rows, fields] = await this.rawQuery(
            `SELECT * FROM (${sql}) AS services_demo_query LIMIT ${Math.min(limit, 1000)}`
          );
          return {
            rowCount: Array.isArray(rows) ? rows.length : 0,
            fields: Array.isArray(fields) ? fields.map((field) => field.name) : [],
            rows,
          };
        },
      },
      {
        id: 'execute',
        capability: 'query',
        title: 'Execute Statement',
        description: 'Executa comandos SQL mutantes.',
        dangerous: true,
        input: {
          fields: [
            { name: 'sql', label: 'SQL', type: 'textarea', required: true, placeholder: 'UPDATE users SET active = 1' },
            { name: 'confirm', label: 'Confirm', type: 'boolean', required: true },
          ],
        },
        schema: z.object({
          sql: z.string().min(1),
          confirm: z.boolean(),
        }),
        handler: async ({ body }) => {
          const [rows] = await this.rawQuery(body.sql as string);
          if (Array.isArray(rows)) {
            return { rowCount: rows.length };
          }
          return {
            affectedRows: rows.affectedRows,
            insertId: rows.insertId,
          };
        },
      },
      {
        id: 'explain',
        capability: 'query',
        title: 'Explain Query',
        description: 'Executa EXPLAIN FORMAT=JSON em uma consulta.',
        input: {
          fields: [{ name: 'sql', label: 'SQL', type: 'textarea', required: true }],
        },
        schema: z.object({
          sql: z.string().min(1),
        }),
        handler: async ({ body }) => {
          const [rows] = await this.rawQuery(`EXPLAIN FORMAT=JSON ${body.sql as string}`);
          return { plan: rows };
        },
      },
    ]);
  }

  async getStatus(): Promise<ServiceStatus> {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [tables, version] = await Promise.all([
          this.query(
            'SELECT table_name FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name',
            [process.env.MYSQL_DATABASE || 'app']
          ),
          this.query('SELECT version() AS version'),
        ]);

        return {
          tables: tables.map((row) => row.table_name || row.TABLE_NAME),
          version: version[0]?.version || version[0]?.VERSION,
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
    const [rows] = await this.pool.query(sql, params);
    return rows as mysql.RowDataPacket[];
  }

  private async rawQuery(sql: string) {
    return this.pool.query(sql);
  }
}
