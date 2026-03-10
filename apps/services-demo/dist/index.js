// src/app.ts
import express from "express";
import multer from "multer";
import path from "path";
import { fileURLToPath } from "url";

// src/services/base.service.ts
import { ZodError } from "zod";
var ServiceInvocationError = class extends Error {
  statusCode;
  code;
  details;
  constructor(code, message, statusCode = 400, details) {
    super(message);
    this.name = "ServiceInvocationError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
};
var BaseService = class {
  operations = [];
  getCapabilities() {
    return [...new Set(this.operations.map((operation) => operation.capability))];
  }
  getOperations() {
    return this.operations.map(({ schema: _schema, handler: _handler, ...operation }) => operation);
  }
  getInfo() {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      description: this.description,
      endpoint: `/api/services/${this.id}`,
      statusEndpoint: `/api/status/${this.id}`,
      operationsEndpoint: `/api/services/${this.id}/operations`,
      invokeEndpointTemplate: `/api/services/${this.id}/operations/{operation}`,
      capabilityCount: this.getCapabilities().length,
      operationCount: this.operations.length,
      capabilities: this.getCapabilities()
    };
  }
  getDescriptor() {
    return {
      ...this.getInfo(),
      operations: this.getOperations()
    };
  }
  setOperations(operations) {
    this.operations = operations;
  }
  async invoke(operationId, context) {
    const operation = this.operations.find((candidate) => candidate.id === operationId);
    if (!operation) {
      throw new ServiceInvocationError(
        "operation_not_found",
        `Operation '${operationId}' not found for service '${this.id}'`,
        404
      );
    }
    const startedAt = Date.now();
    try {
      const nextBody = operation.schema ? await operation.schema.parseAsync(context.body) : context.body;
      if (operation.dangerous && nextBody.confirm !== true) {
        throw new ServiceInvocationError(
          "confirmation_required",
          `Operation '${operationId}' requires confirm=true`,
          400
        );
      }
      const execution = await operation.handler({
        ...context,
        body: nextBody
      });
      if (this.isExecutionObject(execution)) {
        return {
          ok: true,
          service: this.id,
          operation: operation.id,
          durationMs: Date.now() - startedAt,
          responseKind: execution.responseKind || operation.responseKind || "json",
          data: execution.data,
          binary: execution.binary,
          contentType: execution.contentType,
          fileName: execution.fileName
        };
      }
      return {
        ok: true,
        service: this.id,
        operation: operation.id,
        durationMs: Date.now() - startedAt,
        responseKind: operation.responseKind || "json",
        data: execution
      };
    } catch (error) {
      if (error instanceof ZodError) {
        throw new ServiceInvocationError("validation_error", "Invalid operation payload", 400, error.flatten());
      }
      throw error;
    }
  }
  async close() {
  }
  async measureLatency(fn) {
    const start = Date.now();
    const result = await fn();
    return { result, latency: Date.now() - start };
  }
  success(data, latency) {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      status: "ok",
      data,
      latency,
      capabilityCount: this.getCapabilities().length,
      operationCount: this.operations.length
    };
  }
  error(message) {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      status: "error",
      message,
      capabilityCount: this.getCapabilities().length,
      operationCount: this.operations.length
    };
  }
  unavailable(message) {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      status: "unavailable",
      message,
      capabilityCount: this.getCapabilities().length,
      operationCount: this.operations.length
    };
  }
  binary(binary, contentType, fileName, responseKind = "binary") {
    return {
      responseKind,
      binary,
      contentType,
      fileName
    };
  }
  failureToServiceError(error) {
    if (error instanceof ServiceInvocationError) {
      return error;
    }
    const message = error instanceof Error ? error.message : "Unknown error";
    const lower = message.toLowerCase();
    const upstreamUnavailable = lower.includes("econnrefused") || lower.includes("connect") || lower.includes("timeout") || lower.includes("socket hang up") || lower.includes("not found") || lower.includes("unavailable");
    return new ServiceInvocationError(
      upstreamUnavailable ? "upstream_unavailable" : "service_error",
      message,
      upstreamUnavailable ? 503 : 500
    );
  }
  isExecutionObject(value) {
    return typeof value === "object" && value !== null && ("data" in value || "binary" in value || "responseKind" in value || "contentType" in value);
  }
};

// src/services/postgres.service.ts
import { Pool } from "pg";
import { z as z2 } from "zod";

// src/utils/schema.ts
import { z } from "zod";
function parseJsonString(value) {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}
var jsonValue = z.preprocess(parseJsonString, z.unknown());
function jsonSchema(schema) {
  return z.preprocess(parseJsonString, schema);
}
var booleanish = z.preprocess((value) => {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) {
      return true;
    }
    if (["false", "0", "no", "off", ""].includes(normalized)) {
      return false;
    }
  }
  return value;
}, z.boolean());
var optionalBooleanish = booleanish.optional();
function numberish(min, max) {
  let inner = z.number();
  if (typeof min === "number") {
    inner = inner.min(min);
  }
  if (typeof max === "number") {
    inner = inner.max(max);
  }
  return z.preprocess((value) => {
    if (typeof value === "number") {
      return value;
    }
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) {
        return void 0;
      }
      const parsed = Number(trimmed);
      return Number.isNaN(parsed) ? value : parsed;
    }
    return value;
  }, inner);
}
var optionalStringArray = z.preprocess((value) => {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = parseJsonString(value);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return value;
}, z.array(z.string()).optional());
var recordOfStrings = jsonSchema(z.record(z.string(), z.string()));

// src/services/postgres.service.ts
var IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/;
function safeIdentifier(value, label) {
  if (!IDENTIFIER.test(value)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return value;
}
var PostgresService = class extends BaseService {
  id = "postgres";
  name = "PostgreSQL";
  description = "Ferramentas operacionais para esquema, consultas SQL, explain plans e execucao controlada.";
  category = "database";
  pool;
  constructor() {
    super();
    this.pool = new Pool({
      host: process.env.POSTGRES_HOST || "postgres",
      port: parseInt(process.env.POSTGRES_PORT || "5432", 10),
      user: process.env.POSTGRES_USER || "app",
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB || "app",
      connectionTimeoutMillis: 5e3
    });
    this.setOperations([
      {
        id: "listSchemas",
        capability: "schema",
        title: "List Schemas",
        description: "Lista os schemas disponiveis no banco atual.",
        handler: async () => {
          const rows = await this.query(
            `SELECT schema_name
             FROM information_schema.schemata
             WHERE schema_name NOT IN ('information_schema', 'pg_catalog')
             ORDER BY schema_name`
          );
          return { schemas: rows.map((row) => row.schema_name) };
        }
      },
      {
        id: "listTables",
        capability: "schema",
        title: "List Tables",
        description: "Lista as tabelas de um schema.",
        input: {
          fields: [
            {
              name: "schema",
              label: "Schema",
              type: "text",
              defaultValue: "public"
            }
          ]
        },
        schema: z2.object({
          schema: z2.string().default("public")
        }),
        handler: async ({ body }) => {
          const schema = safeIdentifier(body.schema || "public", "schema");
          const rows = await this.query(
            `SELECT table_name
             FROM information_schema.tables
             WHERE table_schema = $1
             ORDER BY table_name`,
            [schema]
          );
          return { schema, tables: rows.map((row) => row.table_name) };
        }
      },
      {
        id: "describeTable",
        capability: "schema",
        title: "Describe Table",
        description: "Detalha colunas, tipos e nulabilidade de uma tabela.",
        input: {
          fields: [
            { name: "schema", label: "Schema", type: "text", defaultValue: "public", required: true },
            { name: "table", label: "Table", type: "text", required: true }
          ]
        },
        schema: z2.object({
          schema: z2.string().default("public"),
          table: z2.string().min(1)
        }),
        handler: async ({ body }) => {
          const schema = safeIdentifier(body.schema || "public", "schema");
          const table = safeIdentifier(body.table, "table");
          const rows = await this.query(
            `SELECT column_name, data_type, is_nullable, column_default, ordinal_position
             FROM information_schema.columns
             WHERE table_schema = $1 AND table_name = $2
             ORDER BY ordinal_position`,
            [schema, table]
          );
          return { schema, table, columns: rows };
        }
      },
      {
        id: "query",
        capability: "query",
        title: "Run Query",
        description: "Executa consultas SQL com limite de linhas.",
        input: {
          fields: [
            { name: "sql", label: "SQL", type: "textarea", required: true, placeholder: "SELECT * FROM users" },
            { name: "limit", label: "Limit", type: "number", defaultValue: 100 }
          ]
        },
        schema: z2.object({
          sql: z2.string().min(1),
          limit: numberish(1, 1e3).optional().default(100)
        }),
        handler: async ({ body }) => {
          const sql = body.sql;
          const limit = body.limit || 100;
          const boundedSql = `SELECT * FROM (${sql}) AS services_demo_query LIMIT ${Math.min(limit, 1e3)}`;
          const result = await this.rawQuery(boundedSql);
          return {
            rowCount: result.rowCount,
            fields: result.fields.map((field) => field.name),
            rows: result.rows
          };
        }
      },
      {
        id: "execute",
        capability: "query",
        title: "Execute Statement",
        description: "Executa instrucoes SQL mutantes.",
        dangerous: true,
        input: {
          fields: [
            { name: "sql", label: "SQL", type: "textarea", required: true, placeholder: "UPDATE users SET active = true" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z2.object({
          sql: z2.string().min(1),
          confirm: z2.boolean()
        }),
        handler: async ({ body }) => {
          const result = await this.rawQuery(body.sql);
          return {
            command: result.command,
            rowCount: result.rowCount
          };
        }
      },
      {
        id: "explain",
        capability: "query",
        title: "Explain Query",
        description: "Executa EXPLAIN FORMAT JSON em uma consulta SQL.",
        input: {
          fields: [
            { name: "sql", label: "SQL", type: "textarea", required: true, placeholder: "SELECT * FROM users" }
          ]
        },
        schema: z2.object({
          sql: z2.string().min(1)
        }),
        handler: async ({ body }) => {
          const result = await this.rawQuery(`EXPLAIN (FORMAT JSON) ${body.sql}`);
          return {
            plan: result.rows[0]["QUERY PLAN"]
          };
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [tablesRes, versionRes] = await Promise.all([
          this.query(
            `SELECT table_name
             FROM information_schema.tables
             WHERE table_schema = 'public'
             ORDER BY table_name`
          ),
          this.query("SELECT version()")
        ]);
        return {
          tables: tablesRes.map((row) => row.table_name),
          version: versionRes[0]?.version
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  async close() {
    await this.pool.end();
  }
  async query(sql, params = []) {
    const client = await this.pool.connect();
    try {
      const result = await client.query(sql, params);
      return result.rows;
    } finally {
      client.release();
    }
  }
  async rawQuery(sql) {
    const client = await this.pool.connect();
    try {
      return await client.query(sql);
    } finally {
      client.release();
    }
  }
};

// src/services/mysql.service.ts
import mysql from "mysql2/promise";
import { z as z3 } from "zod";
var MySqlService = class extends BaseService {
  id = "mysql";
  name = "MySQL";
  description = "Catalogo de schemas e tabelas, consultas SQL, explain e execucao controlada.";
  category = "database";
  pool;
  constructor() {
    super();
    this.pool = mysql.createPool({
      host: process.env.MYSQL_HOST || "mysql",
      port: parseInt(process.env.MYSQL_PORT || "3306", 10),
      user: process.env.MYSQL_USER || "app",
      password: process.env.MYSQL_PASSWORD,
      database: process.env.MYSQL_DATABASE || "app",
      connectionLimit: 5,
      connectTimeout: 5e3
    });
    this.setOperations([
      {
        id: "listSchemas",
        capability: "schema",
        title: "List Schemas",
        description: "Lista os schemas disponiveis no servidor MySQL.",
        handler: async () => {
          const rows = await this.query(
            `SELECT schema_name
             FROM information_schema.schemata
             WHERE schema_name NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
             ORDER BY schema_name`
          );
          return { schemas: rows.map((row) => row.schema_name || row.SCHEMA_NAME) };
        }
      },
      {
        id: "listTables",
        capability: "schema",
        title: "List Tables",
        description: "Lista tabelas de um schema.",
        input: {
          fields: [{ name: "schema", label: "Schema", type: "text", defaultValue: process.env.MYSQL_DATABASE || "app" }]
        },
        schema: z3.object({
          schema: z3.string().default(process.env.MYSQL_DATABASE || "app")
        }),
        handler: async ({ body }) => {
          const schema = body.schema;
          const rows = await this.query(
            `SELECT table_name
             FROM information_schema.tables
             WHERE table_schema = ?
             ORDER BY table_name`,
            [schema]
          );
          return { schema, tables: rows.map((row) => row.table_name || row.TABLE_NAME) };
        }
      },
      {
        id: "describeTable",
        capability: "schema",
        title: "Describe Table",
        description: "Mostra definicao das colunas de uma tabela.",
        input: {
          fields: [
            { name: "schema", label: "Schema", type: "text", defaultValue: process.env.MYSQL_DATABASE || "app", required: true },
            { name: "table", label: "Table", type: "text", required: true }
          ]
        },
        schema: z3.object({
          schema: z3.string().default(process.env.MYSQL_DATABASE || "app"),
          table: z3.string().min(1)
        }),
        handler: async ({ body }) => {
          const rows = await this.query(
            `SELECT column_name, data_type, is_nullable, column_default, ordinal_position
             FROM information_schema.columns
             WHERE table_schema = ? AND table_name = ?
             ORDER BY ordinal_position`,
            [body.schema, body.table]
          );
          return {
            schema: body.schema,
            table: body.table,
            columns: rows
          };
        }
      },
      {
        id: "query",
        capability: "query",
        title: "Run Query",
        description: "Executa SELECTs em subquery com limite de linhas.",
        input: {
          fields: [
            { name: "sql", label: "SQL", type: "textarea", required: true, placeholder: "SELECT * FROM users" },
            { name: "limit", label: "Limit", type: "number", defaultValue: 100 }
          ]
        },
        schema: z3.object({
          sql: z3.string().min(1),
          limit: numberish(1, 1e3).optional().default(100)
        }),
        handler: async ({ body }) => {
          const sql = body.sql;
          const limit = body.limit || 100;
          const [rows, fields] = await this.rawQuery(
            `SELECT * FROM (${sql}) AS services_demo_query LIMIT ${Math.min(limit, 1e3)}`
          );
          return {
            rowCount: Array.isArray(rows) ? rows.length : 0,
            fields: Array.isArray(fields) ? fields.map((field) => field.name) : [],
            rows
          };
        }
      },
      {
        id: "execute",
        capability: "query",
        title: "Execute Statement",
        description: "Executa comandos SQL mutantes.",
        dangerous: true,
        input: {
          fields: [
            { name: "sql", label: "SQL", type: "textarea", required: true, placeholder: "UPDATE users SET active = 1" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z3.object({
          sql: z3.string().min(1),
          confirm: z3.boolean()
        }),
        handler: async ({ body }) => {
          const [rows] = await this.rawQuery(body.sql);
          if (Array.isArray(rows)) {
            return { rowCount: rows.length };
          }
          return {
            affectedRows: rows.affectedRows,
            insertId: rows.insertId
          };
        }
      },
      {
        id: "explain",
        capability: "query",
        title: "Explain Query",
        description: "Executa EXPLAIN FORMAT=JSON em uma consulta.",
        input: {
          fields: [{ name: "sql", label: "SQL", type: "textarea", required: true }]
        },
        schema: z3.object({
          sql: z3.string().min(1)
        }),
        handler: async ({ body }) => {
          const [rows] = await this.rawQuery(`EXPLAIN FORMAT=JSON ${body.sql}`);
          return { plan: rows };
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [tables, version] = await Promise.all([
          this.query(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name",
            [process.env.MYSQL_DATABASE || "app"]
          ),
          this.query("SELECT version() AS version")
        ]);
        return {
          tables: tables.map((row) => row.table_name || row.TABLE_NAME),
          version: version[0]?.version || version[0]?.VERSION
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  async close() {
    await this.pool.end();
  }
  async query(sql, params = []) {
    const [rows] = await this.pool.query(sql, params);
    return rows;
  }
  async rawQuery(sql) {
    return this.pool.query(sql);
  }
};

// src/services/mongo.service.ts
import { MongoClient } from "mongodb";
import { z as z4 } from "zod";
var MongoService = class extends BaseService {
  id = "mongo";
  name = "MongoDB";
  description = "Exploracao de collections, consultas, agregacoes e operacoes em lote.";
  category = "database";
  client;
  dbName;
  constructor() {
    super();
    const host = process.env.MONGO_HOST || "mongo";
    const port = process.env.MONGO_PORT || "27017";
    const user = process.env.MONGO_USER || "app";
    const password = process.env.MONGO_PASSWORD;
    this.dbName = process.env.MONGO_DB || "app";
    const authSource = process.env.MONGO_AUTH_SOURCE || this.dbName;
    const uri = password ? `mongodb://${user}:${encodeURIComponent(password)}@${host}:${port}/${this.dbName}?authSource=${authSource}` : `mongodb://${host}:${port}/${this.dbName}`;
    this.client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5e3
    });
    this.setOperations([
      {
        id: "listCollections",
        capability: "documents",
        title: "List Collections",
        description: "Lista as collections do banco configurado.",
        handler: async () => {
          const db = await this.getDb();
          const collections = await db.listCollections().toArray();
          return { database: this.dbName, collections: collections.map((collection) => collection.name) };
        }
      },
      {
        id: "collectionStats",
        capability: "documents",
        title: "Collection Stats",
        description: "Retorna estatisticas basicas de uma collection.",
        input: {
          fields: [{ name: "collection", label: "Collection", type: "text", required: true }]
        },
        schema: z4.object({
          collection: z4.string().min(1)
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const stats = await db.command({ collStats: body.collection });
          return stats;
        }
      },
      {
        id: "find",
        capability: "documents",
        title: "Find Documents",
        description: "Executa um find com filtro e projecao.",
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "filter", label: "Filter JSON", type: "json", defaultValue: "{}" },
            { name: "projection", label: "Projection JSON", type: "json", defaultValue: "{}" },
            { name: "limit", label: "Limit", type: "number", defaultValue: 100 },
            { name: "sort", label: "Sort JSON", type: "json", defaultValue: "{}" }
          ]
        },
        schema: z4.object({
          collection: z4.string().min(1),
          filter: jsonSchema(z4.record(z4.string(), z4.unknown())).optional().default({}),
          projection: jsonSchema(z4.record(z4.string(), z4.unknown())).optional().default({}),
          sort: jsonSchema(z4.record(z4.string(), z4.unknown())).optional().default({}),
          limit: numberish(1, 1e3).optional().default(100)
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const collection = db.collection(body.collection);
          const cursor = collection.find(body.filter, {
            projection: body.projection
          }).sort(body.sort).limit(body.limit || 100);
          const rows = await cursor.toArray();
          return { count: rows.length, rows };
        }
      },
      {
        id: "aggregate",
        capability: "documents",
        title: "Aggregate",
        description: "Executa um pipeline de agregacao.",
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "pipeline", label: "Pipeline JSON", type: "json", required: true, placeholder: '[{"$match":{}}]' },
            { name: "limit", label: "Limit", type: "number", defaultValue: 100 }
          ]
        },
        schema: z4.object({
          collection: z4.string().min(1),
          pipeline: jsonSchema(z4.array(z4.record(z4.string(), z4.unknown()))),
          limit: numberish(1, 1e3).optional().default(100)
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const rows = await db.collection(body.collection).aggregate(body.pipeline).limit(body.limit || 100).toArray();
          return { count: rows.length, rows };
        }
      },
      {
        id: "insertMany",
        capability: "documents",
        title: "Insert Many",
        description: "Insere varios documentos em uma collection.",
        dangerous: true,
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "documents", label: "Documents JSON", type: "json", required: true, placeholder: '[{"name":"Alice"}]' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z4.object({
          collection: z4.string().min(1),
          documents: jsonSchema(z4.array(z4.record(z4.string(), z4.unknown())).min(1)),
          confirm: z4.boolean()
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const result = await db.collection(body.collection).insertMany(body.documents);
          return {
            insertedCount: result.insertedCount,
            insertedIds: result.insertedIds
          };
        }
      },
      {
        id: "updateMany",
        capability: "documents",
        title: "Update Many",
        description: "Atualiza documentos usando filtro e update document.",
        dangerous: true,
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "filter", label: "Filter JSON", type: "json", required: true },
            { name: "update", label: "Update JSON", type: "json", required: true, placeholder: '{"$set":{"active":true}}' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z4.object({
          collection: z4.string().min(1),
          filter: jsonSchema(z4.record(z4.string(), z4.unknown())),
          update: jsonSchema(z4.record(z4.string(), z4.unknown())),
          confirm: z4.boolean()
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const result = await db.collection(body.collection).updateMany(body.filter, body.update);
          return {
            matchedCount: result.matchedCount,
            modifiedCount: result.modifiedCount,
            upsertedCount: result.upsertedCount
          };
        }
      },
      {
        id: "deleteMany",
        capability: "documents",
        title: "Delete Many",
        description: "Remove documentos em lote.",
        dangerous: true,
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "filter", label: "Filter JSON", type: "json", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z4.object({
          collection: z4.string().min(1),
          filter: jsonSchema(z4.record(z4.string(), z4.unknown())),
          confirm: z4.boolean()
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const result = await db.collection(body.collection).deleteMany(body.filter);
          return { deletedCount: result.deletedCount };
        }
      },
      {
        id: "bulkWrite",
        capability: "documents",
        title: "Bulk Write",
        description: "Executa operacoes nativas de bulkWrite para cobrir cenarios nao previstos no catalogo curado.",
        dangerous: true,
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            {
              name: "operations",
              label: "Operations JSON",
              type: "json",
              required: true,
              placeholder: '[{"insertOne":{"document":{"name":"Alice"}}}]'
            },
            { name: "ordered", label: "Ordered", type: "boolean", defaultValue: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z4.object({
          collection: z4.string().min(1),
          operations: jsonSchema(z4.array(z4.record(z4.string(), z4.unknown())).min(1)),
          ordered: z4.boolean().optional().default(true),
          confirm: z4.boolean()
        }),
        handler: async ({ body }) => {
          const db = await this.getDb();
          const result = await db.collection(body.collection).bulkWrite(body.operations, {
            ordered: body.ordered ?? true
          });
          return {
            insertedCount: result.insertedCount,
            matchedCount: result.matchedCount,
            modifiedCount: result.modifiedCount,
            deletedCount: result.deletedCount,
            upsertedCount: result.upsertedCount,
            upsertedIds: result.upsertedIds
          };
        }
      },
      {
        id: "command",
        capability: "diagnostics",
        title: "Run Command",
        description: "Executa qualquer comando nativo do MongoDB no banco atual ou em outro database informado.",
        dangerous: true,
        input: {
          fields: [
            { name: "command", label: "Command JSON", type: "json", required: true, placeholder: '{"buildInfo":1}' },
            { name: "database", label: "Database", type: "text", defaultValue: this.dbName },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z4.object({
          command: jsonSchema(z4.record(z4.string(), z4.unknown())),
          database: z4.string().optional().default(this.dbName),
          confirm: z4.boolean()
        }),
        handler: async ({ body }) => {
          await this.client.connect();
          return this.client.db(body.database || this.dbName).command(body.command);
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const db = await this.getDb();
        const collections = await db.listCollections().toArray();
        const serverInfo = await this.client.db("admin").command({ buildInfo: 1 });
        return {
          collections: collections.map((collection) => collection.name),
          version: serverInfo.version
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  async close() {
    await this.client.close();
  }
  async getDb() {
    await this.client.connect();
    return this.client.db(this.dbName);
  }
};

// src/services/redis.service.ts
import { createClient } from "redis";
import { z as z5 } from "zod";
function decodeRedisValue(value) {
  if (value === null) {
    return null;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
var RedisService = class extends BaseService {
  id = "redis";
  name = "Redis";
  description = "Inspecao de chaves, leitura e escrita de strings, hashes, listas e publish.";
  category = "cache";
  client;
  constructor() {
    super();
    const host = process.env.REDIS_HOST || "redis";
    const port = parseInt(process.env.REDIS_PORT || "6379", 10);
    const password = process.env.REDIS_PASSWORD;
    this.client = createClient({
      socket: {
        host,
        port,
        connectTimeout: 5e3
      },
      password
    });
    this.setOperations([
      {
        id: "ping",
        capability: "diagnostics",
        title: "Ping",
        description: "Executa PING no Redis.",
        handler: async () => ({ pong: await this.withClient((client) => client.ping()) })
      },
      {
        id: "info",
        capability: "diagnostics",
        title: "Info",
        description: "Retorna as secoes INFO do Redis.",
        input: {
          fields: [{ name: "section", label: "Section", type: "text", defaultValue: "server" }]
        },
        schema: z5.object({
          section: z5.string().default("server")
        }),
        handler: async ({ body }) => {
          const section = body.section;
          const raw = await this.withClient((client) => client.info(section));
          return {
            section,
            raw
          };
        }
      },
      {
        id: "scanKeys",
        capability: "cache",
        title: "Scan Keys",
        description: "Varre chaves por padrao com limite controlado.",
        input: {
          fields: [
            { name: "pattern", label: "Pattern", type: "text", defaultValue: "*" },
            { name: "count", label: "Count", type: "number", defaultValue: 100 }
          ]
        },
        schema: z5.object({
          pattern: z5.string().default("*"),
          count: numberish(1, 500).optional().default(100)
        }),
        handler: async ({ body }) => {
          const count = body.count || 100;
          const pattern = body.pattern || "*";
          return this.withClient(async (client) => {
            let cursor = 0;
            const keys = [];
            do {
              const response = await client.scan(cursor, {
                MATCH: pattern,
                COUNT: Math.min(count, 500)
              });
              cursor = response.cursor;
              keys.push(...response.keys);
            } while (cursor !== 0 && keys.length < count);
            return { pattern, keys: keys.slice(0, count), count: Math.min(keys.length, count) };
          });
        }
      },
      {
        id: "getValue",
        capability: "cache",
        title: "Get Value",
        description: "Le o valor tipado de uma chave.",
        input: {
          fields: [{ name: "key", label: "Key", type: "text", required: true }]
        },
        schema: z5.object({
          key: z5.string().min(1)
        }),
        handler: async ({ body }) => this.withClient(async (client) => {
          const key = body.key;
          const type = await client.type(key);
          if (type === "hash") {
            return { key, type, value: await client.hGetAll(key) };
          }
          if (type === "list") {
            return { key, type, value: await client.lRange(key, 0, -1) };
          }
          const value = await client.get(key);
          return { key, type, value: decodeRedisValue(value) };
        })
      },
      {
        id: "setValue",
        capability: "cache",
        title: "Set Value",
        description: "Grava uma string ou JSON serializado em uma chave.",
        dangerous: true,
        input: {
          fields: [
            { name: "key", label: "Key", type: "text", required: true },
            { name: "value", label: "Value", type: "json", required: true },
            { name: "ttlSeconds", label: "TTL Seconds", type: "number" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z5.object({
          key: z5.string().min(1),
          value: jsonValue,
          ttlSeconds: numberish(1).optional(),
          confirm: z5.boolean()
        }),
        handler: async ({ body }) => this.withClient(async (client) => {
          const serialized = typeof body.value === "string" ? body.value : JSON.stringify(body.value);
          if (body.ttlSeconds) {
            await client.set(body.key, serialized, {
              EX: body.ttlSeconds
            });
          } else {
            await client.set(body.key, serialized);
          }
          return { key: body.key, ttlSeconds: body.ttlSeconds ?? null };
        })
      },
      {
        id: "deleteKeys",
        capability: "cache",
        title: "Delete Keys",
        description: "Remove uma ou mais chaves.",
        dangerous: true,
        input: {
          fields: [
            { name: "keys", label: "Keys JSON", type: "json", required: true, placeholder: '["key-a","key-b"]' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z5.object({
          keys: z5.preprocess(
            (value) => {
              if (Array.isArray(value)) {
                return value;
              }
              if (typeof value === "string") {
                try {
                  return JSON.parse(value);
                } catch {
                  return value.split(",").map((entry) => entry.trim()).filter(Boolean);
                }
              }
              return value;
            },
            z5.array(z5.string()).min(1)
          ),
          confirm: z5.boolean()
        }),
        handler: async ({ body }) => this.withClient(async (client) => {
          const deletedCount = await client.del(body.keys);
          return { deletedCount, keys: body.keys };
        })
      },
      {
        id: "hashGetAll",
        capability: "cache",
        title: "Hash Get All",
        description: "Le todos os campos de um hash.",
        input: {
          fields: [{ name: "key", label: "Hash Key", type: "text", required: true }]
        },
        schema: z5.object({
          key: z5.string().min(1)
        }),
        handler: async ({ body }) => this.withClient(async (client) => ({
          key: body.key,
          value: await client.hGetAll(body.key)
        }))
      },
      {
        id: "hashSet",
        capability: "cache",
        title: "Hash Set",
        description: "Define campos em um hash Redis.",
        dangerous: true,
        input: {
          fields: [
            { name: "key", label: "Hash Key", type: "text", required: true },
            { name: "values", label: "Values JSON", type: "json", required: true, placeholder: '{"field":"value"}' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z5.object({
          key: z5.string().min(1),
          values: z5.preprocess((value) => typeof value === "string" ? JSON.parse(value) : value, z5.record(z5.string(), z5.string())),
          confirm: z5.boolean()
        }),
        handler: async ({ body }) => this.withClient(async (client) => {
          const count = await client.hSet(body.key, body.values);
          return { updatedFields: count };
        })
      },
      {
        id: "listRange",
        capability: "cache",
        title: "List Range",
        description: "Le itens de uma lista Redis.",
        input: {
          fields: [
            { name: "key", label: "List Key", type: "text", required: true },
            { name: "start", label: "Start", type: "number", defaultValue: 0 },
            { name: "stop", label: "Stop", type: "number", defaultValue: -1 }
          ]
        },
        schema: z5.object({
          key: z5.string().min(1),
          start: numberish().optional().default(0),
          stop: numberish().optional().default(-1)
        }),
        handler: async ({ body }) => this.withClient(async (client) => ({
          key: body.key,
          items: await client.lRange(body.key, body.start, body.stop)
        }))
      },
      {
        id: "listPush",
        capability: "cache",
        title: "List Push",
        description: "Adiciona itens ao final de uma lista.",
        dangerous: true,
        input: {
          fields: [
            { name: "key", label: "List Key", type: "text", required: true },
            { name: "values", label: "Values JSON", type: "json", required: true, placeholder: '["one","two"]' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z5.object({
          key: z5.string().min(1),
          values: z5.preprocess((value) => typeof value === "string" ? JSON.parse(value) : value, z5.array(z5.string()).min(1)),
          confirm: z5.boolean()
        }),
        handler: async ({ body }) => this.withClient(async (client) => ({
          key: body.key,
          length: await client.rPush(body.key, body.values)
        }))
      },
      {
        id: "publish",
        capability: "messaging",
        title: "Publish",
        description: "Publica uma mensagem em um canal Redis.",
        dangerous: true,
        input: {
          fields: [
            { name: "channel", label: "Channel", type: "text", required: true },
            { name: "message", label: "Message", type: "textarea", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z5.object({
          channel: z5.string().min(1),
          message: z5.string().min(1),
          confirm: z5.boolean()
        }),
        handler: async ({ body }) => this.withClient(async (client) => ({
          channel: body.channel,
          receivers: await client.publish(body.channel, body.message)
        }))
      },
      {
        id: "rawCommand",
        capability: "diagnostics",
        title: "Raw Command",
        description: "Executa um comando Redis arbitrario.",
        dangerous: true,
        input: {
          fields: [
            { name: "args", label: "Args JSON", type: "json", required: true, placeholder: '["TTL","key"]' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z5.object({
          args: z5.preprocess((value) => typeof value === "string" ? JSON.parse(value) : value, z5.array(z5.string()).min(1)),
          confirm: z5.boolean()
        }),
        handler: async ({ body }) => this.withClient(async (client) => ({
          args: body.args,
          result: await client.sendCommand(body.args)
        }))
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(
        async () => this.withClient(async (client) => {
          const info = await client.info("server");
          const dbsize = await client.dbSize();
          const versionMatch = info.match(/redis_version:([^\r\n]+)/);
          const version = versionMatch ? versionMatch[1] : "unknown";
          return {
            keyCount: dbsize,
            version
          };
        })
      );
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  async close() {
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }
  async withClient(fn) {
    if (!this.client.isOpen) {
      await this.client.connect();
    }
    return fn(this.client);
  }
};

// src/services/rabbitmq.service.ts
import axios from "axios";
import { z as z6 } from "zod";
function encodePath(value) {
  return encodeURIComponent(value);
}
var RabbitMQService = class extends BaseService {
  id = "rabbitmq";
  name = "RabbitMQ";
  description = "Operacoes de management para filas, exchanges, publicacao e inspecao de mensagens.";
  category = "messaging";
  api;
  vhost;
  constructor() {
    super();
    const host = process.env.RABBITMQ_HOST || "rabbitmq";
    const managementPort = parseInt(process.env.RABBITMQ_MANAGEMENT_PORT || "15672", 10);
    const user = process.env.RABBITMQ_USER || "admin";
    const password = process.env.RABBITMQ_PASSWORD || "";
    this.vhost = process.env.RABBITMQ_VHOST || "/";
    this.api = axios.create({
      baseURL: `http://${host}:${managementPort}/api`,
      timeout: 5e3,
      auth: {
        username: user,
        password
      }
    });
    this.setOperations([
      {
        id: "overview",
        capability: "diagnostics",
        title: "Overview",
        description: "Retorna a visao geral do broker RabbitMQ.",
        handler: async () => this.request("get", "/overview")
      },
      {
        id: "listQueues",
        capability: "messaging",
        title: "List Queues",
        description: "Lista as filas do vhost configurado.",
        handler: async () => this.request("get", `/queues/${encodePath(this.vhost)}`)
      },
      {
        id: "getQueue",
        capability: "messaging",
        title: "Get Queue",
        description: "Retorna detalhes de uma fila.",
        input: {
          fields: [{ name: "queue", label: "Queue", type: "text", required: true }]
        },
        schema: z6.object({
          queue: z6.string().min(1)
        }),
        handler: async ({ body }) => this.request("get", `/queues/${encodePath(this.vhost)}/${encodePath(body.queue)}`)
      },
      {
        id: "createQueue",
        capability: "messaging",
        title: "Create Queue",
        description: "Cria ou atualiza uma fila no broker.",
        dangerous: true,
        input: {
          fields: [
            { name: "queue", label: "Queue", type: "text", required: true },
            { name: "durable", label: "Durable", type: "boolean", defaultValue: true },
            { name: "autoDelete", label: "Auto Delete", type: "boolean", defaultValue: false },
            { name: "arguments", label: "Arguments JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          queue: z6.string().min(1),
          durable: z6.boolean().optional().default(true),
          autoDelete: z6.boolean().optional().default(false),
          arguments: jsonSchema(z6.record(z6.string(), z6.unknown())).optional().default({}),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => {
          await this.request("put", `/queues/${encodePath(this.vhost)}/${encodePath(body.queue)}`, {
            durable: body.durable,
            auto_delete: body.autoDelete,
            arguments: body.arguments
          });
          return { ok: true, queue: body.queue };
        }
      },
      {
        id: "deleteQueue",
        capability: "messaging",
        title: "Delete Queue",
        description: "Remove uma fila.",
        dangerous: true,
        input: {
          fields: [
            { name: "queue", label: "Queue", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          queue: z6.string().min(1),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => {
          await this.request("delete", `/queues/${encodePath(this.vhost)}/${encodePath(body.queue)}`);
          return { ok: true, queue: body.queue };
        }
      },
      {
        id: "purgeQueue",
        capability: "messaging",
        title: "Purge Queue",
        description: "Remove todas as mensagens de uma fila.",
        dangerous: true,
        input: {
          fields: [
            { name: "queue", label: "Queue", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          queue: z6.string().min(1),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => {
          await this.request(
            "delete",
            `/queues/${encodePath(this.vhost)}/${encodePath(body.queue)}/contents`
          );
          return { ok: true, queue: body.queue };
        }
      },
      {
        id: "getMessages",
        capability: "messaging",
        title: "Get Messages",
        description: "Busca mensagens da fila sem consumi-las permanentemente.",
        input: {
          fields: [
            { name: "queue", label: "Queue", type: "text", required: true },
            { name: "count", label: "Count", type: "number", defaultValue: 10 }
          ]
        },
        schema: z6.object({
          queue: z6.string().min(1),
          count: numberish(1, 50).optional().default(10)
        }),
        handler: async ({ body }) => this.request(
          "post",
          `/queues/${encodePath(this.vhost)}/${encodePath(body.queue)}/get`,
          {
            count: body.count,
            ackmode: "ack_requeue_true",
            encoding: "auto",
            truncate: 5e4
          }
        )
      },
      {
        id: "publishMessage",
        capability: "messaging",
        title: "Publish Message",
        description: "Publica uma mensagem em uma exchange.",
        dangerous: true,
        input: {
          fields: [
            { name: "exchange", label: "Exchange", type: "text", defaultValue: "" },
            { name: "routingKey", label: "Routing Key", type: "text", defaultValue: "" },
            { name: "payload", label: "Payload", type: "textarea", required: true },
            { name: "properties", label: "Properties JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          exchange: z6.string().default(""),
          routingKey: z6.string().default(""),
          payload: z6.string().min(1),
          properties: jsonSchema(z6.record(z6.string(), z6.unknown())).optional().default({}),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => this.request(
          "post",
          `/exchanges/${encodePath(this.vhost)}/${encodePath(body.exchange)}/publish`,
          {
            properties: body.properties,
            routing_key: body.routingKey,
            payload: body.payload,
            payload_encoding: "string"
          }
        )
      },
      {
        id: "listExchanges",
        capability: "messaging",
        title: "List Exchanges",
        description: "Lista exchanges do vhost.",
        handler: async () => this.request("get", `/exchanges/${encodePath(this.vhost)}`)
      },
      {
        id: "createExchange",
        capability: "messaging",
        title: "Create Exchange",
        description: "Cria ou atualiza uma exchange.",
        dangerous: true,
        input: {
          fields: [
            { name: "exchange", label: "Exchange", type: "text", required: true },
            {
              name: "type",
              label: "Type",
              type: "select",
              required: true,
              options: [
                { label: "direct", value: "direct" },
                { label: "fanout", value: "fanout" },
                { label: "topic", value: "topic" },
                { label: "headers", value: "headers" }
              ],
              defaultValue: "direct"
            },
            { name: "durable", label: "Durable", type: "boolean", defaultValue: true },
            { name: "autoDelete", label: "Auto Delete", type: "boolean", defaultValue: false },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          exchange: z6.string().min(1),
          type: z6.enum(["direct", "fanout", "topic", "headers"]).default("direct"),
          durable: z6.boolean().optional().default(true),
          autoDelete: z6.boolean().optional().default(false),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => {
          await this.request(
            "put",
            `/exchanges/${encodePath(this.vhost)}/${encodePath(body.exchange)}`,
            {
              type: body.type,
              durable: body.durable,
              auto_delete: body.autoDelete
            }
          );
          return { ok: true, exchange: body.exchange };
        }
      },
      {
        id: "deleteExchange",
        capability: "messaging",
        title: "Delete Exchange",
        description: "Remove uma exchange.",
        dangerous: true,
        input: {
          fields: [
            { name: "exchange", label: "Exchange", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          exchange: z6.string().min(1),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => {
          await this.request("delete", `/exchanges/${encodePath(this.vhost)}/${encodePath(body.exchange)}`);
          return { ok: true, exchange: body.exchange };
        }
      },
      {
        id: "bindQueue",
        capability: "messaging",
        title: "Bind Queue",
        description: "Cria binding entre exchange e fila.",
        dangerous: true,
        input: {
          fields: [
            { name: "exchange", label: "Exchange", type: "text", required: true },
            { name: "queue", label: "Queue", type: "text", required: true },
            { name: "routingKey", label: "Routing Key", type: "text", defaultValue: "" },
            { name: "arguments", label: "Arguments JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          exchange: z6.string().min(1),
          queue: z6.string().min(1),
          routingKey: z6.string().default(""),
          arguments: jsonSchema(z6.record(z6.string(), z6.unknown())).optional().default({}),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => this.request(
          "post",
          `/bindings/${encodePath(this.vhost)}/e/${encodePath(body.exchange)}/q/${encodePath(body.queue)}`,
          {
            routing_key: body.routingKey,
            arguments: body.arguments
          }
        )
      },
      {
        id: "unbindQueue",
        capability: "messaging",
        title: "Unbind Queue",
        description: "Remove um binding existente usando routing key e properties key.",
        dangerous: true,
        input: {
          fields: [
            { name: "exchange", label: "Exchange", type: "text", required: true },
            { name: "queue", label: "Queue", type: "text", required: true },
            { name: "propertiesKey", label: "Properties Key", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          exchange: z6.string().min(1),
          queue: z6.string().min(1),
          propertiesKey: z6.string().min(1),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => {
          await this.request(
            "delete",
            `/bindings/${encodePath(this.vhost)}/e/${encodePath(body.exchange)}/q/${encodePath(
              body.queue
            )}/${encodePath(body.propertiesKey)}`
          );
          return { ok: true };
        }
      },
      {
        id: "rawApiRequest",
        capability: "diagnostics",
        title: "Raw Management API Request",
        description: "Executa uma chamada arbitraria contra a RabbitMQ Management API para cobrir endpoints nao mapeados.",
        dangerous: true,
        input: {
          fields: [
            {
              name: "method",
              label: "HTTP Method",
              type: "select",
              options: [
                { label: "GET", value: "get" },
                { label: "POST", value: "post" },
                { label: "PUT", value: "put" },
                { label: "DELETE", value: "delete" }
              ],
              defaultValue: "get"
            },
            { name: "path", label: "API Path", type: "text", required: true, placeholder: "/connections" },
            { name: "body", label: "Body JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z6.object({
          method: z6.enum(["get", "post", "put", "delete"]).default("get"),
          path: z6.string().min(1),
          body: jsonSchema(z6.unknown()).optional().default({}),
          confirm: z6.boolean()
        }),
        handler: async ({ body }) => {
          const path2 = String(body.path).startsWith("/") ? String(body.path) : `/${String(body.path)}`;
          return this.request(body.method, path2, body.body);
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const overview = await this.request("get", "/overview");
        return {
          connected: true,
          endpoint: this.api.defaults.baseURL,
          queueTotals: overview.queue_totals,
          objectTotals: overview.object_totals
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  async request(method, url, data) {
    try {
      const response = await this.api.request({
        method,
        url,
        data
      });
      return response.data;
    } catch (error) {
      throw this.failureToServiceError(error);
    }
  }
};

// src/services/minio.service.ts
import { Client as MinioClient } from "minio";
import { z as z7 } from "zod";
async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
var MinioService = class extends BaseService {
  id = "minio";
  name = "MinIO";
  description = "Gerenciamento de buckets e objetos, incluindo upload, download e policies.";
  category = "storage";
  client;
  host;
  port;
  constructor() {
    super();
    this.host = process.env.MINIO_HOST || "minio";
    this.port = parseInt(process.env.MINIO_PORT || "9000", 10);
    this.client = new MinioClient({
      endPoint: this.host,
      port: this.port,
      useSSL: process.env.MINIO_USE_SSL === "true",
      accessKey: process.env.MINIO_ACCESS_KEY || "minioadmin",
      secretKey: process.env.MINIO_SECRET_KEY || ""
    });
    this.setOperations([
      {
        id: "listBuckets",
        capability: "storage",
        title: "List Buckets",
        description: "Lista buckets e contagem resumida de objetos.",
        handler: async () => {
          const buckets = await this.client.listBuckets();
          const details = await Promise.all(
            buckets.map(async (bucket) => ({
              name: bucket.name,
              creationDate: bucket.creationDate,
              objectCount: await this.countObjects(bucket.name)
            }))
          );
          return { buckets: details };
        }
      },
      {
        id: "createBucket",
        capability: "storage",
        title: "Create Bucket",
        description: "Cria um novo bucket.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "region", label: "Region", type: "text", defaultValue: "us-east-1" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          region: z7.string().default("us-east-1"),
          confirm: z7.boolean()
        }),
        handler: async ({ body }) => {
          await this.client.makeBucket(body.bucket, body.region);
          return { ok: true, bucket: body.bucket, region: body.region };
        }
      },
      {
        id: "deleteBucket",
        capability: "storage",
        title: "Delete Bucket",
        description: "Remove um bucket vazio.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          confirm: z7.boolean()
        }),
        handler: async ({ body }) => {
          await this.client.removeBucket(body.bucket);
          return { ok: true, bucket: body.bucket };
        }
      },
      {
        id: "listObjects",
        capability: "storage",
        title: "List Objects",
        description: "Lista objetos de um bucket com prefixo opcional.",
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "prefix", label: "Prefix", type: "text" },
            { name: "recursive", label: "Recursive", type: "boolean", defaultValue: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          prefix: z7.string().optional(),
          recursive: z7.boolean().optional().default(true)
        }),
        handler: async ({ body }) => ({
          bucket: body.bucket,
          objects: await this.listObjects(body.bucket, body.prefix || "", body.recursive ?? true)
        })
      },
      {
        id: "statObject",
        capability: "storage",
        title: "Stat Object",
        description: "Retorna metadados de um objeto.",
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "key", label: "Object Key", type: "text", required: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          key: z7.string().min(1)
        }),
        handler: async ({ body }) => {
          const stat = await this.client.statObject(body.bucket, body.key);
          return { bucket: body.bucket, key: body.key, stat };
        }
      },
      {
        id: "downloadObject",
        capability: "storage",
        title: "Download Object",
        description: "Baixa um objeto e responde em binario.",
        responseKind: "binary",
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "key", label: "Object Key", type: "text", required: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          key: z7.string().min(1)
        }),
        handler: async ({ body }) => {
          const stream = await this.client.getObject(body.bucket, body.key);
          const stat = await this.client.statObject(body.bucket, body.key);
          return this.binary(
            await streamToBuffer(stream),
            stat.metaData?.["content-type"] || "application/octet-stream",
            body.key.split("/").pop()
          );
        }
      },
      {
        id: "uploadObject",
        capability: "storage",
        title: "Upload Object",
        description: "Faz upload multipart para um bucket.",
        dangerous: true,
        input: {
          contentType: "multipart",
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "key", label: "Object Key", type: "text", required: true },
            { name: "file", label: "File", type: "file", required: true, accept: "*/*" },
            { name: "contentType", label: "Content Type", type: "text" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          key: z7.string().min(1),
          contentType: z7.string().optional(),
          confirm: z7.boolean()
        }),
        handler: async ({ body, files }) => {
          const file = files.file?.[0];
          if (!file) {
            throw new ServiceInvocationError("validation_error", 'Missing multipart file field "file"', 400);
          }
          await this.client.putObject(body.bucket, body.key, file.buffer, file.size, {
            "Content-Type": body.contentType || file.mimetype || "application/octet-stream"
          });
          return {
            ok: true,
            bucket: body.bucket,
            key: body.key,
            size: file.size,
            fileName: file.originalname
          };
        }
      },
      {
        id: "deleteObject",
        capability: "storage",
        title: "Delete Object",
        description: "Remove um objeto de um bucket.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "key", label: "Object Key", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          key: z7.string().min(1),
          confirm: z7.boolean()
        }),
        handler: async ({ body }) => {
          await this.client.removeObject(body.bucket, body.key);
          return { ok: true, bucket: body.bucket, key: body.key };
        }
      },
      {
        id: "getBucketPolicy",
        capability: "storage",
        title: "Get Bucket Policy",
        description: "Le a policy JSON de um bucket.",
        input: {
          fields: [{ name: "bucket", label: "Bucket", type: "text", required: true }]
        },
        schema: z7.object({
          bucket: z7.string().min(3)
        }),
        handler: async ({ body }) => {
          const rawPolicy = await this.client.getBucketPolicy(body.bucket);
          return {
            bucket: body.bucket,
            policy: rawPolicy ? JSON.parse(rawPolicy) : null
          };
        }
      },
      {
        id: "setBucketPolicy",
        capability: "storage",
        title: "Set Bucket Policy",
        description: "Atualiza a policy JSON de um bucket.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "policy", label: "Policy JSON", type: "json", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          policy: z7.preprocess((value) => typeof value === "string" ? JSON.parse(value) : value, z7.record(z7.string(), z7.unknown())),
          confirm: z7.boolean()
        }),
        handler: async ({ body }) => {
          await this.client.setBucketPolicy(body.bucket, JSON.stringify(body.policy));
          return { ok: true, bucket: body.bucket };
        }
      },
      {
        id: "presignedGetObject",
        capability: "storage",
        title: "Presigned Get URL",
        description: "Gera uma URL assinada para download de objeto.",
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "key", label: "Object Key", type: "text", required: true },
            { name: "expirySeconds", label: "Expiry Seconds", type: "number", defaultValue: 3600 }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          key: z7.string().min(1),
          expirySeconds: z7.preprocess((value) => Number(value || 3600), z7.number().min(1).max(604800)).optional().default(3600)
        }),
        handler: async ({ body }) => ({
          bucket: body.bucket,
          key: body.key,
          url: await this.client.presignedGetObject(
            body.bucket,
            body.key,
            body.expirySeconds
          )
        })
      },
      {
        id: "presignedPutObject",
        capability: "storage",
        title: "Presigned Put URL",
        description: "Gera uma URL assinada para upload direto de objeto.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "key", label: "Object Key", type: "text", required: true },
            { name: "expirySeconds", label: "Expiry Seconds", type: "number", defaultValue: 3600 },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z7.object({
          bucket: z7.string().min(3),
          key: z7.string().min(1),
          expirySeconds: z7.preprocess((value) => Number(value || 3600), z7.number().min(1).max(604800)).optional().default(3600),
          confirm: z7.boolean()
        }),
        handler: async ({ body }) => ({
          bucket: body.bucket,
          key: body.key,
          url: await this.client.presignedPutObject(
            body.bucket,
            body.key,
            body.expirySeconds
          )
        })
      },
      {
        id: "clientMethod",
        capability: "storage",
        title: "Native Client Method",
        description: "Executa um metodo nativo do client MinIO para cobrir funcionalidades fora do catalogo curado.",
        dangerous: true,
        responseKind: "json",
        input: {
          contentType: "multipart",
          fields: [
            { name: "method", label: "Client Method", type: "text", required: true, placeholder: "bucketExists" },
            {
              name: "args",
              label: "Args JSON",
              type: "json",
              required: true,
              placeholder: '["bucket-name"]'
            },
            { name: "file", label: "Optional File", type: "file", accept: "*/*" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z7.object({
          method: z7.string().min(1),
          args: jsonSchema(z7.array(z7.unknown())),
          confirm: z7.boolean()
        }),
        handler: async ({ body, files }) => {
          const methodName = body.method;
          const fn = this.client[methodName];
          if (typeof fn !== "function") {
            throw new ServiceInvocationError("validation_error", `Unknown MinIO client method '${methodName}'`, 400);
          }
          const file = files.file?.[0];
          const args = body.args.map((arg) => {
            if (arg === "__file_buffer__") return file?.buffer;
            if (arg === "__file_size__") return file?.size;
            if (arg === "__file_name__") return file?.originalname;
            if (arg === "__file_mime__") return file?.mimetype;
            return arg;
          });
          const result = await fn.apply(this.client, args);
          if (result && typeof result === "object" && "on" in result && typeof result.on === "function") {
            return this.binary(await streamToBuffer(result), "application/octet-stream");
          }
          return {
            method: methodName,
            args,
            result
          };
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const buckets = await this.client.listBuckets();
        return {
          buckets: await Promise.all(
            buckets.map(async (bucket) => ({
              name: bucket.name,
              creationDate: bucket.creationDate,
              objectCount: await this.countObjects(bucket.name)
            }))
          ),
          bucketCount: buckets.length,
          endpoint: `http://${this.host}:${this.port}`
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  async countObjects(bucketName) {
    const objects = await this.listObjects(bucketName, "", true);
    return objects.length;
  }
  async listObjects(bucketName, prefix, recursive) {
    return new Promise((resolve, reject) => {
      const items = [];
      const stream = this.client.listObjects(bucketName, prefix, recursive);
      stream.on("data", (entry) => {
        items.push({
          name: entry.name,
          size: entry.size,
          lastModified: entry.lastModified,
          etag: entry.etag
        });
      });
      stream.on("error", reject);
      stream.on("end", () => resolve(items));
    });
  }
};

// src/services/localstack.service.ts
import axios2 from "axios";
import {
  APIGatewayClient,
  GetResourcesCommand,
  GetRestApisCommand,
  GetStagesCommand
} from "@aws-sdk/client-api-gateway";
import {
  CloudWatchLogsClient,
  DescribeLogGroupsCommand,
  DescribeLogStreamsCommand,
  FilterLogEventsCommand,
  GetLogEventsCommand
} from "@aws-sdk/client-cloudwatch-logs";
import {
  CreateTableCommand,
  DeleteItemCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ListTablesCommand,
  PutItemCommand,
  ScanCommand
} from "@aws-sdk/client-dynamodb";
import { CreateUserCommand, IAMClient, ListPoliciesCommand, ListRolesCommand, ListUsersCommand, CreateRoleCommand } from "@aws-sdk/client-iam";
import {
  GetFunctionCommand,
  GetFunctionConfigurationCommand,
  InvokeCommand,
  LambdaClient,
  ListFunctionsCommand,
  UpdateFunctionConfigurationCommand
} from "@aws-sdk/client-lambda";
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetBucketPolicyCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import {
  CreateTopicCommand,
  DeleteTopicCommand,
  ListSubscriptionsByTopicCommand,
  ListTopicsCommand,
  PublishCommand,
  SNSClient,
  SubscribeCommand
} from "@aws-sdk/client-sns";
import {
  CreateQueueCommand,
  DeleteQueueCommand,
  GetQueueAttributesCommand,
  ListQueuesCommand,
  PurgeQueueCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient
} from "@aws-sdk/client-sqs";
import { z as z8 } from "zod";
var LocalstackService = class extends BaseService {
  id = "localstack";
  name = "LocalStack";
  description = "Toolkit AWS local cobrindo S3, SQS, SNS, DynamoDB, Lambda, IAM, API Gateway e CloudWatch.";
  category = "aws";
  endpoint;
  region;
  constructor() {
    super();
    this.endpoint = process.env.LOCALSTACK_ENDPOINT || "http://localstack:4566";
    this.region = process.env.LOCALSTACK_REGION || "us-east-1";
    this.setOperations([
      {
        id: "health",
        capability: "diagnostics",
        title: "Health",
        description: "Retorna a saude interna do LocalStack.",
        handler: async () => (await axios2.get(`${this.endpoint}/_localstack/health`, { timeout: 5e3 })).data
      },
      {
        id: "s3.listBuckets",
        capability: "aws",
        title: "S3 List Buckets",
        description: "Lista buckets S3 do LocalStack.",
        handler: async () => {
          const result = await this.s3().send(new ListBucketsCommand({}));
          return { buckets: result.Buckets || [] };
        }
      },
      {
        id: "s3.createBucket",
        capability: "aws",
        title: "S3 Create Bucket",
        description: "Cria um bucket S3.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ bucket: z8.string().min(3), confirm: z8.boolean() }),
        handler: async ({ body }) => {
          await this.s3().send(new CreateBucketCommand({ Bucket: body.bucket }));
          return { ok: true, bucket: body.bucket };
        }
      },
      {
        id: "s3.deleteBucket",
        capability: "aws",
        title: "S3 Delete Bucket",
        description: "Remove um bucket vazio.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ bucket: z8.string().min(3), confirm: z8.boolean() }),
        handler: async ({ body }) => {
          await this.s3().send(new DeleteBucketCommand({ Bucket: body.bucket }));
          return { ok: true, bucket: body.bucket };
        }
      },
      {
        id: "s3.listObjects",
        capability: "aws",
        title: "S3 List Objects",
        description: "Lista objetos de um bucket S3.",
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "prefix", label: "Prefix", type: "text" }
          ]
        },
        schema: z8.object({ bucket: z8.string().min(3), prefix: z8.string().optional() }),
        handler: async ({ body }) => {
          const result = await this.s3().send(
            new ListObjectsV2Command({
              Bucket: body.bucket,
              Prefix: body.prefix
            })
          );
          return { bucket: body.bucket, objects: result.Contents || [] };
        }
      },
      {
        id: "s3.uploadObject",
        capability: "aws",
        title: "S3 Upload Object",
        description: "Faz upload de um objeto para um bucket S3.",
        dangerous: true,
        input: {
          contentType: "multipart",
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "key", label: "Object Key", type: "text", required: true },
            { name: "file", label: "File", type: "file", required: true },
            { name: "contentType", label: "Content Type", type: "text" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          bucket: z8.string().min(3),
          key: z8.string().min(1),
          contentType: z8.string().optional(),
          confirm: z8.boolean()
        }),
        handler: async ({ body, files }) => {
          const file = files.file?.[0];
          if (!file) {
            throw new ServiceInvocationError("validation_error", 'Missing multipart file field "file"', 400);
          }
          await this.s3().send(
            new PutObjectCommand({
              Bucket: body.bucket,
              Key: body.key,
              Body: file.buffer,
              ContentType: body.contentType || file.mimetype
            })
          );
          return { ok: true, bucket: body.bucket, key: body.key, size: file.size };
        }
      },
      {
        id: "s3.deleteObject",
        capability: "aws",
        title: "S3 Delete Object",
        description: "Remove um objeto S3.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "key", label: "Object Key", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ bucket: z8.string().min(3), key: z8.string().min(1), confirm: z8.boolean() }),
        handler: async ({ body }) => {
          await this.s3().send(new DeleteObjectCommand({ Bucket: body.bucket, Key: body.key }));
          return { ok: true, bucket: body.bucket, key: body.key };
        }
      },
      {
        id: "s3.getBucketPolicy",
        capability: "aws",
        title: "S3 Get Bucket Policy",
        description: "Le a policy de um bucket S3.",
        input: {
          fields: [{ name: "bucket", label: "Bucket", type: "text", required: true }]
        },
        schema: z8.object({ bucket: z8.string().min(3) }),
        handler: async ({ body }) => {
          const result = await this.s3().send(new GetBucketPolicyCommand({ Bucket: body.bucket }));
          return { bucket: body.bucket, policy: result.Policy ? JSON.parse(result.Policy) : null };
        }
      },
      {
        id: "s3.setBucketPolicy",
        capability: "aws",
        title: "S3 Set Bucket Policy",
        description: "Atualiza a policy de um bucket S3.",
        dangerous: true,
        input: {
          fields: [
            { name: "bucket", label: "Bucket", type: "text", required: true },
            { name: "policy", label: "Policy JSON", type: "json", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          bucket: z8.string().min(3),
          policy: jsonSchema(z8.record(z8.string(), z8.unknown())),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => {
          await this.s3().send(
            new PutBucketPolicyCommand({
              Bucket: body.bucket,
              Policy: JSON.stringify(body.policy)
            })
          );
          return { ok: true, bucket: body.bucket };
        }
      },
      {
        id: "sqs.listQueues",
        capability: "aws",
        title: "SQS List Queues",
        description: "Lista filas SQS.",
        handler: async () => this.sqs().send(new ListQueuesCommand({}))
      },
      {
        id: "sqs.createQueue",
        capability: "aws",
        title: "SQS Create Queue",
        description: "Cria uma fila SQS.",
        dangerous: true,
        input: {
          fields: [
            { name: "queue", label: "Queue Name", type: "text", required: true },
            { name: "attributes", label: "Attributes JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          queue: z8.string().min(1),
          attributes: jsonSchema(z8.record(z8.string(), z8.string())).optional().default({}),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.sqs().send(
          new CreateQueueCommand({
            QueueName: body.queue,
            Attributes: body.attributes
          })
        )
      },
      {
        id: "sqs.deleteQueue",
        capability: "aws",
        title: "SQS Delete Queue",
        description: "Remove uma fila SQS usando QueueUrl.",
        dangerous: true,
        input: {
          fields: [
            { name: "queueUrl", label: "Queue URL", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ queueUrl: z8.string().url(), confirm: z8.boolean() }),
        handler: async ({ body }) => this.sqs().send(new DeleteQueueCommand({ QueueUrl: body.queueUrl }))
      },
      {
        id: "sqs.getQueueAttributes",
        capability: "aws",
        title: "SQS Get Queue Attributes",
        description: "Retorna atributos de uma fila SQS.",
        input: {
          fields: [{ name: "queueUrl", label: "Queue URL", type: "text", required: true }]
        },
        schema: z8.object({ queueUrl: z8.string().url() }),
        handler: async ({ body }) => this.sqs().send(
          new GetQueueAttributesCommand({
            QueueUrl: body.queueUrl,
            AttributeNames: ["All"]
          })
        )
      },
      {
        id: "sqs.sendMessage",
        capability: "aws",
        title: "SQS Send Message",
        description: "Publica uma mensagem em uma fila.",
        dangerous: true,
        input: {
          fields: [
            { name: "queueUrl", label: "Queue URL", type: "text", required: true },
            { name: "body", label: "Message Body", type: "textarea", required: true },
            { name: "delaySeconds", label: "Delay Seconds", type: "number", defaultValue: 0 },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          queueUrl: z8.string().url(),
          body: z8.string().min(1),
          delaySeconds: numberish(0).optional().default(0),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.sqs().send(
          new SendMessageCommand({
            QueueUrl: body.queueUrl,
            MessageBody: body.body,
            DelaySeconds: body.delaySeconds
          })
        )
      },
      {
        id: "sqs.receiveMessages",
        capability: "aws",
        title: "SQS Receive Messages",
        description: "Le mensagens sem exclui-las.",
        input: {
          fields: [
            { name: "queueUrl", label: "Queue URL", type: "text", required: true },
            { name: "maxMessages", label: "Max Messages", type: "number", defaultValue: 10 }
          ]
        },
        schema: z8.object({
          queueUrl: z8.string().url(),
          maxMessages: numberish(1, 10).optional().default(10)
        }),
        handler: async ({ body }) => this.sqs().send(
          new ReceiveMessageCommand({
            QueueUrl: body.queueUrl,
            MaxNumberOfMessages: body.maxMessages,
            AttributeNames: ["All"],
            MessageAttributeNames: ["All"]
          })
        )
      },
      {
        id: "sqs.purgeQueue",
        capability: "aws",
        title: "SQS Purge Queue",
        description: "Limpa todas as mensagens da fila.",
        dangerous: true,
        input: {
          fields: [
            { name: "queueUrl", label: "Queue URL", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ queueUrl: z8.string().url(), confirm: z8.boolean() }),
        handler: async ({ body }) => this.sqs().send(new PurgeQueueCommand({ QueueUrl: body.queueUrl }))
      },
      {
        id: "sns.listTopics",
        capability: "aws",
        title: "SNS List Topics",
        description: "Lista topicos SNS.",
        handler: async () => this.sns().send(new ListTopicsCommand({}))
      },
      {
        id: "sns.createTopic",
        capability: "aws",
        title: "SNS Create Topic",
        description: "Cria um topico SNS.",
        dangerous: true,
        input: {
          fields: [
            { name: "name", label: "Topic Name", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ name: z8.string().min(1), confirm: z8.boolean() }),
        handler: async ({ body }) => this.sns().send(new CreateTopicCommand({ Name: body.name }))
      },
      {
        id: "sns.deleteTopic",
        capability: "aws",
        title: "SNS Delete Topic",
        description: "Remove um topico SNS.",
        dangerous: true,
        input: {
          fields: [
            { name: "topicArn", label: "Topic ARN", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ topicArn: z8.string().min(1), confirm: z8.boolean() }),
        handler: async ({ body }) => this.sns().send(new DeleteTopicCommand({ TopicArn: body.topicArn }))
      },
      {
        id: "sns.listSubscriptions",
        capability: "aws",
        title: "SNS List Subscriptions",
        description: "Lista subscriptions de um topico.",
        input: {
          fields: [{ name: "topicArn", label: "Topic ARN", type: "text", required: true }]
        },
        schema: z8.object({ topicArn: z8.string().min(1) }),
        handler: async ({ body }) => this.sns().send(new ListSubscriptionsByTopicCommand({ TopicArn: body.topicArn }))
      },
      {
        id: "sns.subscribe",
        capability: "aws",
        title: "SNS Subscribe",
        description: "Cria uma subscription em um topico SNS.",
        dangerous: true,
        input: {
          fields: [
            { name: "topicArn", label: "Topic ARN", type: "text", required: true },
            { name: "protocol", label: "Protocol", type: "text", required: true, defaultValue: "sqs" },
            { name: "endpoint", label: "Endpoint", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          topicArn: z8.string().min(1),
          protocol: z8.string().min(1),
          endpoint: z8.string().min(1),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.sns().send(
          new SubscribeCommand({
            TopicArn: body.topicArn,
            Protocol: body.protocol,
            Endpoint: body.endpoint,
            ReturnSubscriptionArn: true
          })
        )
      },
      {
        id: "sns.publish",
        capability: "aws",
        title: "SNS Publish",
        description: "Publica mensagem em um topico SNS.",
        dangerous: true,
        input: {
          fields: [
            { name: "topicArn", label: "Topic ARN", type: "text", required: true },
            { name: "message", label: "Message", type: "textarea", required: true },
            { name: "subject", label: "Subject", type: "text" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          topicArn: z8.string().min(1),
          message: z8.string().min(1),
          subject: z8.string().optional(),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.sns().send(
          new PublishCommand({
            TopicArn: body.topicArn,
            Message: body.message,
            Subject: body.subject
          })
        )
      },
      {
        id: "dynamodb.listTables",
        capability: "aws",
        title: "DynamoDB List Tables",
        description: "Lista tabelas DynamoDB.",
        handler: async () => this.dynamo().send(new ListTablesCommand({}))
      },
      {
        id: "dynamodb.describeTable",
        capability: "aws",
        title: "DynamoDB Describe Table",
        description: "Retorna detalhes de uma tabela.",
        input: {
          fields: [{ name: "tableName", label: "Table Name", type: "text", required: true }]
        },
        schema: z8.object({ tableName: z8.string().min(1) }),
        handler: async ({ body }) => this.dynamo().send(new DescribeTableCommand({ TableName: body.tableName }))
      },
      {
        id: "dynamodb.createTable",
        capability: "aws",
        title: "DynamoDB Create Table",
        description: "Cria tabela com chave primaria simples.",
        dangerous: true,
        input: {
          fields: [
            { name: "tableName", label: "Table Name", type: "text", required: true },
            { name: "partitionKey", label: "Partition Key", type: "text", required: true },
            {
              name: "partitionType",
              label: "Partition Type",
              type: "select",
              options: [
                { label: "S", value: "S" },
                { label: "N", value: "N" },
                { label: "B", value: "B" }
              ],
              defaultValue: "S"
            },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          tableName: z8.string().min(1),
          partitionKey: z8.string().min(1),
          partitionType: z8.enum(["S", "N", "B"]).default("S"),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.dynamo().send(
          new CreateTableCommand({
            TableName: body.tableName,
            AttributeDefinitions: [
              {
                AttributeName: body.partitionKey,
                AttributeType: body.partitionType
              }
            ],
            KeySchema: [
              {
                AttributeName: body.partitionKey,
                KeyType: "HASH"
              }
            ],
            BillingMode: "PAY_PER_REQUEST"
          })
        )
      },
      {
        id: "dynamodb.deleteTable",
        capability: "aws",
        title: "DynamoDB Delete Table",
        description: "Remove uma tabela DynamoDB.",
        dangerous: true,
        input: {
          fields: [
            { name: "tableName", label: "Table Name", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ tableName: z8.string().min(1), confirm: z8.boolean() }),
        handler: async ({ body }) => this.dynamo().send(new DeleteTableCommand({ TableName: body.tableName }))
      },
      {
        id: "dynamodb.scan",
        capability: "aws",
        title: "DynamoDB Scan",
        description: "Faz scan com limite controlado.",
        input: {
          fields: [
            { name: "tableName", label: "Table Name", type: "text", required: true },
            { name: "limit", label: "Limit", type: "number", defaultValue: 25 }
          ]
        },
        schema: z8.object({ tableName: z8.string().min(1), limit: numberish(1, 100).optional().default(25) }),
        handler: async ({ body }) => this.dynamo().send(
          new ScanCommand({
            TableName: body.tableName,
            Limit: body.limit
          })
        )
      },
      {
        id: "dynamodb.putItem",
        capability: "aws",
        title: "DynamoDB Put Item",
        description: "Insere ou substitui um item DynamoDB usando formato AttributeValue.",
        dangerous: true,
        input: {
          fields: [
            { name: "tableName", label: "Table Name", type: "text", required: true },
            { name: "item", label: "Item JSON", type: "json", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          tableName: z8.string().min(1),
          item: jsonSchema(z8.record(z8.string(), z8.unknown())),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.dynamo().send(
          new PutItemCommand({
            TableName: body.tableName,
            Item: body.item
          })
        )
      },
      {
        id: "dynamodb.deleteItem",
        capability: "aws",
        title: "DynamoDB Delete Item",
        description: "Remove um item DynamoDB usando a chave no formato AttributeValue.",
        dangerous: true,
        input: {
          fields: [
            { name: "tableName", label: "Table Name", type: "text", required: true },
            { name: "key", label: "Key JSON", type: "json", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          tableName: z8.string().min(1),
          key: jsonSchema(z8.record(z8.string(), z8.unknown())),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.dynamo().send(
          new DeleteItemCommand({
            TableName: body.tableName,
            Key: body.key
          })
        )
      },
      {
        id: "lambda.listFunctions",
        capability: "aws",
        title: "Lambda List Functions",
        description: "Lista funcoes Lambda.",
        handler: async () => this.lambda().send(new ListFunctionsCommand({}))
      },
      {
        id: "lambda.getFunction",
        capability: "aws",
        title: "Lambda Get Function",
        description: "Retorna detalhes de uma funcao Lambda.",
        input: {
          fields: [{ name: "functionName", label: "Function Name", type: "text", required: true }]
        },
        schema: z8.object({ functionName: z8.string().min(1) }),
        handler: async ({ body }) => this.lambda().send(new GetFunctionCommand({ FunctionName: body.functionName }))
      },
      {
        id: "lambda.invoke",
        capability: "aws",
        title: "Lambda Invoke",
        description: "Invoca uma funcao Lambda com payload opcional.",
        dangerous: true,
        input: {
          fields: [
            { name: "functionName", label: "Function Name", type: "text", required: true },
            { name: "payload", label: "Payload JSON", type: "json", defaultValue: "{}" },
            { name: "invocationType", label: "Invocation Type", type: "text", defaultValue: "RequestResponse" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          functionName: z8.string().min(1),
          payload: jsonSchema(z8.unknown()).optional().default({}),
          invocationType: z8.string().default("RequestResponse"),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => {
          const result = await this.lambda().send(
            new InvokeCommand({
              FunctionName: body.functionName,
              InvocationType: body.invocationType,
              Payload: Buffer.from(JSON.stringify(body.payload))
            })
          );
          return {
            statusCode: result.StatusCode,
            executedVersion: result.ExecutedVersion,
            functionError: result.FunctionError,
            payload: result.Payload ? Buffer.from(result.Payload).toString("utf-8") : null
          };
        }
      },
      {
        id: "lambda.getFunctionEnvironment",
        capability: "aws",
        title: "Lambda Get Function Environment",
        description: "Le o bloco de environment de uma funcao Lambda.",
        input: {
          fields: [{ name: "functionName", label: "Function Name", type: "text", required: true }]
        },
        schema: z8.object({ functionName: z8.string().min(1) }),
        handler: async ({ body }) => {
          const result = await this.lambda().send(
            new GetFunctionConfigurationCommand({ FunctionName: body.functionName })
          );
          return result.Environment || {};
        }
      },
      {
        id: "lambda.updateFunctionEnvironment",
        capability: "aws",
        title: "Lambda Update Function Environment",
        description: "Atualiza variaveis de ambiente da funcao Lambda.",
        dangerous: true,
        input: {
          fields: [
            { name: "functionName", label: "Function Name", type: "text", required: true },
            { name: "variables", label: "Variables JSON", type: "json", required: true, placeholder: '{"FOO":"bar"}' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          functionName: z8.string().min(1),
          variables: jsonSchema(z8.record(z8.string(), z8.string())),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.lambda().send(
          new UpdateFunctionConfigurationCommand({
            FunctionName: body.functionName,
            Environment: {
              Variables: body.variables
            }
          })
        )
      },
      {
        id: "iam.listRoles",
        capability: "aws",
        title: "IAM List Roles",
        description: "Lista roles IAM.",
        handler: async () => this.iam().send(new ListRolesCommand({}))
      },
      {
        id: "iam.createRole",
        capability: "aws",
        title: "IAM Create Role",
        description: "Cria uma role IAM.",
        dangerous: true,
        input: {
          fields: [
            { name: "roleName", label: "Role Name", type: "text", required: true },
            {
              name: "assumeRolePolicyDocument",
              label: "Assume Role Policy JSON",
              type: "json",
              required: true,
              placeholder: '{"Version":"2012-10-17","Statement":[]}'
            },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          roleName: z8.string().min(1),
          assumeRolePolicyDocument: jsonSchema(z8.record(z8.string(), z8.unknown())),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => this.iam().send(
          new CreateRoleCommand({
            RoleName: body.roleName,
            AssumeRolePolicyDocument: JSON.stringify(body.assumeRolePolicyDocument)
          })
        )
      },
      {
        id: "iam.listUsers",
        capability: "aws",
        title: "IAM List Users",
        description: "Lista usuarios IAM.",
        handler: async () => this.iam().send(new ListUsersCommand({}))
      },
      {
        id: "iam.createUser",
        capability: "aws",
        title: "IAM Create User",
        description: "Cria um usuario IAM.",
        dangerous: true,
        input: {
          fields: [
            { name: "userName", label: "User Name", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({ userName: z8.string().min(1), confirm: z8.boolean() }),
        handler: async ({ body }) => this.iam().send(new CreateUserCommand({ UserName: body.userName }))
      },
      {
        id: "iam.listPolicies",
        capability: "aws",
        title: "IAM List Policies",
        description: "Lista policies IAM.",
        handler: async () => this.iam().send(new ListPoliciesCommand({ Scope: "Local" }))
      },
      {
        id: "apigateway.listApis",
        capability: "aws",
        title: "API Gateway List APIs",
        description: "Lista REST APIs no API Gateway.",
        handler: async () => this.apiGateway().send(new GetRestApisCommand({}))
      },
      {
        id: "apigateway.getResources",
        capability: "aws",
        title: "API Gateway Get Resources",
        description: "Lista resources de uma API.",
        input: {
          fields: [{ name: "apiId", label: "API ID", type: "text", required: true }]
        },
        schema: z8.object({ apiId: z8.string().min(1) }),
        handler: async ({ body }) => this.apiGateway().send(new GetResourcesCommand({ restApiId: body.apiId }))
      },
      {
        id: "apigateway.getStages",
        capability: "aws",
        title: "API Gateway Get Stages",
        description: "Lista stages de uma API.",
        input: {
          fields: [{ name: "apiId", label: "API ID", type: "text", required: true }]
        },
        schema: z8.object({ apiId: z8.string().min(1) }),
        handler: async ({ body }) => this.apiGateway().send(new GetStagesCommand({ restApiId: body.apiId }))
      },
      {
        id: "cloudwatch.listLogGroups",
        capability: "aws",
        title: "CloudWatch List Log Groups",
        description: "Lista log groups do CloudWatch Logs.",
        input: {
          fields: [{ name: "prefix", label: "Prefix", type: "text" }]
        },
        schema: z8.object({ prefix: z8.string().optional() }),
        handler: async ({ body }) => this.logs().send(
          new DescribeLogGroupsCommand({
            logGroupNamePrefix: body.prefix
          })
        )
      },
      {
        id: "cloudwatch.listLogStreams",
        capability: "aws",
        title: "CloudWatch List Log Streams",
        description: "Lista streams de um log group.",
        input: {
          fields: [{ name: "groupName", label: "Group Name", type: "text", required: true }]
        },
        schema: z8.object({ groupName: z8.string().min(1) }),
        handler: async ({ body }) => this.logs().send(
          new DescribeLogStreamsCommand({
            logGroupName: body.groupName,
            descending: true,
            orderBy: "LastEventTime"
          })
        )
      },
      {
        id: "cloudwatch.getLogEvents",
        capability: "aws",
        title: "CloudWatch Get Log Events",
        description: "Le eventos de um log stream.",
        input: {
          fields: [
            { name: "groupName", label: "Group Name", type: "text", required: true },
            { name: "streamName", label: "Stream Name", type: "text", required: true },
            { name: "limit", label: "Limit", type: "number", defaultValue: 100 }
          ]
        },
        schema: z8.object({
          groupName: z8.string().min(1),
          streamName: z8.string().min(1),
          limit: numberish(1, 200).optional().default(100)
        }),
        handler: async ({ body }) => this.logs().send(
          new GetLogEventsCommand({
            logGroupName: body.groupName,
            logStreamName: body.streamName,
            limit: body.limit
          })
        )
      },
      {
        id: "cloudwatch.filterLogEvents",
        capability: "aws",
        title: "CloudWatch Filter Log Events",
        description: "Filtra eventos de um log group por pattern.",
        input: {
          fields: [
            { name: "groupName", label: "Group Name", type: "text", required: true },
            { name: "filterPattern", label: "Filter Pattern", type: "text" },
            { name: "limit", label: "Limit", type: "number", defaultValue: 100 }
          ]
        },
        schema: z8.object({
          groupName: z8.string().min(1),
          filterPattern: z8.string().optional(),
          limit: numberish(1, 200).optional().default(100)
        }),
        handler: async ({ body }) => this.logs().send(
          new FilterLogEventsCommand({
            logGroupName: body.groupName,
            filterPattern: body.filterPattern,
            limit: body.limit
          })
        )
      },
      {
        id: "rawHttpRequest",
        capability: "diagnostics",
        title: "Raw LocalStack HTTP Request",
        description: "Executa uma chamada HTTP arbitraria no endpoint do LocalStack para cobrir rotas nao modeladas no toolkit curado.",
        dangerous: true,
        input: {
          fields: [
            {
              name: "method",
              label: "HTTP Method",
              type: "select",
              options: [
                { label: "GET", value: "get" },
                { label: "POST", value: "post" },
                { label: "PUT", value: "put" },
                { label: "DELETE", value: "delete" }
              ],
              defaultValue: "get"
            },
            { name: "path", label: "Path", type: "text", required: true, placeholder: "/_localstack/health" },
            { name: "headers", label: "Headers JSON", type: "json", defaultValue: "{}" },
            { name: "body", label: "Body JSON/Text", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z8.object({
          method: z8.enum(["get", "post", "put", "delete"]).default("get"),
          path: z8.string().min(1),
          headers: jsonSchema(z8.record(z8.string(), z8.string())).optional().default({}),
          body: jsonSchema(z8.unknown()).optional().default({}),
          confirm: z8.boolean()
        }),
        handler: async ({ body }) => {
          const response = await axios2.request({
            method: body.method,
            url: `${this.endpoint}${String(body.path).startsWith("/") ? String(body.path) : `/${String(body.path)}`}`,
            headers: body.headers,
            data: body.body,
            timeout: 15e3,
            validateStatus: () => true
          });
          return {
            status: response.status,
            headers: response.headers,
            data: response.data
          };
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [health, s3, sqs, dynamodb] = await Promise.all([
          axios2.get(`${this.endpoint}/_localstack/health`, { timeout: 5e3 }),
          this.s3().send(new ListBucketsCommand({})),
          this.sqs().send(new ListQueuesCommand({})),
          this.dynamo().send(new ListTablesCommand({}))
        ]);
        return {
          endpoint: this.endpoint,
          services: health.data.services || {},
          s3: { buckets: s3.Buckets?.map((bucket) => bucket.Name) || [] },
          sqs: { queues: sqs.QueueUrls || [] },
          dynamodb: { tables: dynamodb.TableNames || [] }
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  config() {
    return {
      endpoint: this.endpoint,
      region: this.region,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || "test",
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "test"
      }
    };
  }
  s3() {
    return new S3Client(this.config());
  }
  sqs() {
    return new SQSClient(this.config());
  }
  sns() {
    return new SNSClient(this.config());
  }
  dynamo() {
    return new DynamoDBClient(this.config());
  }
  lambda() {
    return new LambdaClient(this.config());
  }
  iam() {
    return new IAMClient(this.config());
  }
  apiGateway() {
    return new APIGatewayClient(this.config());
  }
  logs() {
    return new CloudWatchLogsClient(this.config());
  }
};

// src/services/qdrant.service.ts
import axios3 from "axios";
import { z as z9 } from "zod";
var QdrantService = class extends BaseService {
  id = "qdrant";
  name = "Qdrant";
  description = "Collections vetoriais, insercao de pontos, busca, scroll e contagem.";
  category = "vector";
  api;
  constructor() {
    super();
    const endpoint = process.env.QDRANT_ENDPOINT || "http://qdrant:6333";
    this.api = axios3.create({
      baseURL: endpoint,
      timeout: 5e3
    });
    this.setOperations([
      {
        id: "listCollections",
        capability: "vector",
        title: "List Collections",
        description: "Lista collections vetoriais.",
        handler: async () => this.unwrap(await this.api.get("/collections"))
      },
      {
        id: "getCollection",
        capability: "vector",
        title: "Get Collection",
        description: "Retorna detalhes de uma collection.",
        input: {
          fields: [{ name: "collection", label: "Collection", type: "text", required: true }]
        },
        schema: z9.object({
          collection: z9.string().min(1)
        }),
        handler: async ({ body }) => this.unwrap(await this.api.get(`/collections/${encodeURIComponent(body.collection)}`))
      },
      {
        id: "createCollection",
        capability: "vector",
        title: "Create Collection",
        description: "Cria uma collection com configuracao de vetores.",
        dangerous: true,
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            {
              name: "vectors",
              label: "Vectors JSON",
              type: "json",
              required: true,
              placeholder: '{"size":384,"distance":"Cosine"}'
            },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z9.object({
          collection: z9.string().min(1),
          vectors: jsonSchema(z9.union([z9.record(z9.string(), z9.unknown()), z9.array(z9.unknown())])),
          confirm: z9.boolean()
        }),
        handler: async ({ body }) => this.unwrap(
          await this.api.put(`/collections/${encodeURIComponent(body.collection)}`, {
            vectors: body.vectors
          })
        )
      },
      {
        id: "deleteCollection",
        capability: "vector",
        title: "Delete Collection",
        description: "Remove uma collection vetorial.",
        dangerous: true,
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z9.object({
          collection: z9.string().min(1),
          confirm: z9.boolean()
        }),
        handler: async ({ body }) => this.unwrap(await this.api.delete(`/collections/${encodeURIComponent(body.collection)}`))
      },
      {
        id: "upsertPoints",
        capability: "vector",
        title: "Upsert Points",
        description: "Insere ou atualiza pontos em uma collection.",
        dangerous: true,
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "points", label: "Points JSON", type: "json", required: true, placeholder: '[{"id":1,"vector":[0.1,0.2]}]' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z9.object({
          collection: z9.string().min(1),
          points: jsonSchema(z9.array(z9.record(z9.string(), z9.unknown())).min(1)),
          confirm: z9.boolean()
        }),
        handler: async ({ body }) => this.unwrap(
          await this.api.put(`/collections/${encodeURIComponent(body.collection)}/points`, {
            points: body.points
          })
        )
      },
      {
        id: "deletePoints",
        capability: "vector",
        title: "Delete Points",
        description: "Remove pontos por ids ou filtro.",
        dangerous: true,
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "selector", label: "Selector JSON", type: "json", required: true, placeholder: '{"points":[1,2]}' },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z9.object({
          collection: z9.string().min(1),
          selector: jsonSchema(z9.record(z9.string(), z9.unknown())),
          confirm: z9.boolean()
        }),
        handler: async ({ body }) => this.unwrap(
          await this.api.post(`/collections/${encodeURIComponent(body.collection)}/points/delete`, body.selector)
        )
      },
      {
        id: "search",
        capability: "vector",
        title: "Search",
        description: "Executa busca vetorial por similaridade.",
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "vector", label: "Vector JSON", type: "json", required: true, placeholder: "[0.1,0.2,0.3]" },
            { name: "limit", label: "Limit", type: "number", defaultValue: 10 },
            { name: "filter", label: "Filter JSON", type: "json", defaultValue: "{}" },
            { name: "withPayload", label: "With Payload", type: "boolean", defaultValue: true }
          ]
        },
        schema: z9.object({
          collection: z9.string().min(1),
          vector: jsonSchema(z9.array(z9.number()).min(1)),
          limit: numberish(1, 100).optional().default(10),
          filter: jsonSchema(z9.record(z9.string(), z9.unknown())).optional().default({}),
          withPayload: z9.boolean().optional().default(true)
        }),
        handler: async ({ body }) => this.unwrap(
          await this.api.post(`/collections/${encodeURIComponent(body.collection)}/points/search`, {
            vector: body.vector,
            limit: body.limit,
            filter: Object.keys(body.filter || {}).length ? body.filter : void 0,
            with_payload: body.withPayload
          })
        )
      },
      {
        id: "scroll",
        capability: "vector",
        title: "Scroll",
        description: "Paginas pontos de uma collection.",
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "limit", label: "Limit", type: "number", defaultValue: 10 },
            { name: "filter", label: "Filter JSON", type: "json", defaultValue: "{}" },
            { name: "withPayload", label: "With Payload", type: "boolean", defaultValue: true }
          ]
        },
        schema: z9.object({
          collection: z9.string().min(1),
          limit: numberish(1, 100).optional().default(10),
          filter: jsonSchema(z9.record(z9.string(), z9.unknown())).optional().default({}),
          withPayload: z9.boolean().optional().default(true)
        }),
        handler: async ({ body }) => this.unwrap(
          await this.api.post(`/collections/${encodeURIComponent(body.collection)}/points/scroll`, {
            limit: body.limit,
            filter: Object.keys(body.filter || {}).length ? body.filter : void 0,
            with_payload: body.withPayload
          })
        )
      },
      {
        id: "count",
        capability: "vector",
        title: "Count",
        description: "Conta pontos de uma collection.",
        input: {
          fields: [
            { name: "collection", label: "Collection", type: "text", required: true },
            { name: "filter", label: "Filter JSON", type: "json", defaultValue: "{}" }
          ]
        },
        schema: z9.object({
          collection: z9.string().min(1),
          filter: jsonSchema(z9.record(z9.string(), z9.unknown())).optional().default({})
        }),
        handler: async ({ body }) => this.unwrap(
          await this.api.post(`/collections/${encodeURIComponent(body.collection)}/points/count`, {
            filter: Object.keys(body.filter || {}).length ? body.filter : void 0
          })
        )
      },
      {
        id: "rawApiRequest",
        capability: "diagnostics",
        title: "Raw API Request",
        description: "Executa uma chamada arbitraria contra a API HTTP do Qdrant para cobrir endpoints nao catalogados.",
        dangerous: true,
        input: {
          fields: [
            {
              name: "method",
              label: "HTTP Method",
              type: "select",
              options: [
                { label: "GET", value: "get" },
                { label: "POST", value: "post" },
                { label: "PUT", value: "put" },
                { label: "DELETE", value: "delete" },
                { label: "PATCH", value: "patch" }
              ],
              defaultValue: "get"
            },
            { name: "path", label: "API Path", type: "text", required: true, placeholder: "/collections" },
            { name: "body", label: "Body JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z9.object({
          method: z9.enum(["get", "post", "put", "delete", "patch"]).default("get"),
          path: z9.string().min(1),
          body: jsonSchema(z9.unknown()).optional().default({}),
          confirm: z9.boolean()
        }),
        handler: async ({ body }) => {
          const response = await this.api.request({
            method: body.method,
            url: String(body.path).startsWith("/") ? String(body.path) : `/${String(body.path)}`,
            data: body.body
          });
          return response.data;
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const collections = this.unwrap(await this.api.get("/collections"));
        return {
          collections: Array.isArray(collections.collections) ? collections.collections.map((entry) => entry.name) : [],
          endpoint: this.api.defaults.baseURL
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  unwrap(payload) {
    if ("data" in payload) {
      return payload.data.result || payload.data;
    }
    return payload.result || payload;
  }
};

// src/services/ollama.service.ts
import axios4 from "axios";
import { z as z10 } from "zod";
var OllamaService = class extends BaseService {
  id = "ollama";
  name = "Ollama";
  description = "Catalogo de modelos, embeddings, generate, chat e administracao basica.";
  category = "ai";
  api;
  constructor() {
    super();
    const endpoint = process.env.OLLAMA_ENDPOINT || "http://ollama:11434";
    this.api = axios4.create({
      baseURL: endpoint,
      timeout: 3e4
    });
    this.setOperations([
      {
        id: "listModels",
        capability: "models",
        title: "List Models",
        description: "Lista modelos instalados.",
        handler: async () => (await this.api.get("/api/tags")).data
      },
      {
        id: "showModel",
        capability: "models",
        title: "Show Model",
        description: "Retorna informacoes detalhadas de um modelo.",
        input: {
          fields: [{ name: "model", label: "Model", type: "text", required: true }]
        },
        schema: z10.object({
          model: z10.string().min(1)
        }),
        handler: async ({ body }) => (await this.api.post("/api/show", { name: body.model })).data
      },
      {
        id: "pullModel",
        capability: "models",
        title: "Pull Model",
        description: "Baixa um modelo do registry.",
        dangerous: true,
        input: {
          fields: [
            { name: "model", label: "Model", type: "text", required: true, placeholder: "llama3.2:3b" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z10.object({
          model: z10.string().min(1),
          confirm: z10.boolean()
        }),
        handler: async ({ body }) => (await this.api.post("/api/pull", { name: body.model, stream: false })).data
      },
      {
        id: "deleteModel",
        capability: "models",
        title: "Delete Model",
        description: "Remove um modelo instalado.",
        dangerous: true,
        input: {
          fields: [
            { name: "model", label: "Model", type: "text", required: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z10.object({
          model: z10.string().min(1),
          confirm: z10.boolean()
        }),
        handler: async ({ body }) => (await this.api.delete("/api/delete", { data: { name: body.model } })).data
      },
      {
        id: "generate",
        capability: "models",
        title: "Generate",
        description: "Executa uma geracao nao-streaming.",
        dangerous: true,
        input: {
          fields: [
            { name: "model", label: "Model", type: "text", required: true },
            { name: "prompt", label: "Prompt", type: "textarea", required: true },
            { name: "system", label: "System", type: "textarea" },
            { name: "options", label: "Options JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z10.object({
          model: z10.string().min(1),
          prompt: z10.string().min(1),
          system: z10.string().optional(),
          options: jsonSchema(z10.record(z10.string(), z10.unknown())).optional().default({}),
          confirm: z10.boolean()
        }),
        handler: async ({ body }) => (await this.api.post("/api/generate", {
          model: body.model,
          prompt: body.prompt,
          system: body.system,
          options: body.options,
          stream: false
        })).data
      },
      {
        id: "chat",
        capability: "models",
        title: "Chat",
        description: "Executa uma conversa nao-streaming.",
        dangerous: true,
        input: {
          fields: [
            { name: "model", label: "Model", type: "text", required: true },
            { name: "messages", label: "Messages JSON", type: "json", required: true, placeholder: '[{"role":"user","content":"hello"}]' },
            { name: "options", label: "Options JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z10.object({
          model: z10.string().min(1),
          messages: jsonSchema(
            z10.array(
              z10.object({
                role: z10.string(),
                content: z10.string()
              })
            ).min(1)
          ),
          options: jsonSchema(z10.record(z10.string(), z10.unknown())).optional().default({}),
          confirm: z10.boolean()
        }),
        handler: async ({ body }) => (await this.api.post("/api/chat", {
          model: body.model,
          messages: body.messages,
          options: body.options,
          stream: false
        })).data
      },
      {
        id: "embed",
        capability: "models",
        title: "Embed",
        description: "Gera embeddings para um texto.",
        dangerous: true,
        input: {
          fields: [
            { name: "model", label: "Model", type: "text", required: true },
            { name: "input", label: "Input", type: "textarea", required: true },
            { name: "truncate", label: "Truncate", type: "boolean", defaultValue: true },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z10.object({
          model: z10.string().min(1),
          input: z10.string().min(1),
          truncate: z10.boolean().optional().default(true),
          confirm: z10.boolean()
        }),
        handler: async ({ body }) => (await this.api.post("/api/embed", {
          model: body.model,
          input: body.input,
          truncate: body.truncate
        })).data
      },
      {
        id: "runningModels",
        capability: "diagnostics",
        title: "Running Models",
        description: "Lista modelos em memoria atualmente.",
        handler: async () => (await this.api.get("/api/ps")).data
      },
      {
        id: "rawApiRequest",
        capability: "diagnostics",
        title: "Raw API Request",
        description: "Executa uma chamada arbitraria contra a API do Ollama para cobrir endpoints adicionais.",
        dangerous: true,
        input: {
          fields: [
            {
              name: "method",
              label: "HTTP Method",
              type: "select",
              options: [
                { label: "GET", value: "get" },
                { label: "POST", value: "post" },
                { label: "PUT", value: "put" },
                { label: "DELETE", value: "delete" }
              ],
              defaultValue: "get"
            },
            { name: "path", label: "API Path", type: "text", required: true, placeholder: "/api/version" },
            { name: "body", label: "Body JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z10.object({
          method: z10.enum(["get", "post", "put", "delete"]).default("get"),
          path: z10.string().min(1),
          body: jsonSchema(z10.unknown()).optional().default({}),
          confirm: z10.boolean()
        }),
        handler: async ({ body }) => {
          const response = await this.api.request({
            method: body.method,
            url: String(body.path).startsWith("/") ? String(body.path) : `/${String(body.path)}`,
            data: body.body
          });
          return response.data;
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [modelsRes, versionRes] = await Promise.all([
          this.api.get("/api/tags"),
          this.api.get("/api/version")
        ]);
        return {
          models: modelsRes.data.models?.map((model) => ({
            name: model.name,
            size: model.size
          })) || [],
          version: versionRes.data.version
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
};

// src/services/whisper.service.ts
import axios5 from "axios";
import { z as z11 } from "zod";
var WhisperService = class extends BaseService {
  id = "whisper";
  name = "Whisper ASR";
  description = "Health, transcricao e traducao de audio via upload multipart.";
  category = "ai";
  api;
  endpoint;
  constructor() {
    super();
    this.endpoint = process.env.WHISPER_ENDPOINT || "http://whisper-asr:9000";
    this.api = axios5.create({
      baseURL: this.endpoint,
      timeout: 3e4
    });
    this.setOperations([
      {
        id: "health",
        capability: "diagnostics",
        title: "Health",
        description: "Checa saude do servico e endpoint de docs.",
        handler: async () => {
          const response = await this.api.get("/health", { validateStatus: () => true });
          return {
            healthy: response.status < 500,
            statusCode: response.status,
            docsUrl: `${this.endpoint}/docs`
          };
        }
      },
      {
        id: "transcribe",
        capability: "audio",
        title: "Transcribe Audio",
        description: "Envia audio para transcricao.",
        dangerous: true,
        input: {
          contentType: "multipart",
          fields: [
            { name: "audio_file", label: "Audio File", type: "file", required: true, accept: "audio/*" },
            { name: "language", label: "Language", type: "text" },
            { name: "initial_prompt", label: "Initial Prompt", type: "textarea" },
            { name: "word_timestamps", label: "Word Timestamps", type: "boolean", defaultValue: false },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z11.object({
          language: z11.string().optional(),
          initial_prompt: z11.string().optional(),
          word_timestamps: z11.boolean().optional().default(false),
          confirm: z11.boolean()
        }),
        handler: async ({ body, files }) => this.submitAudio("transcribe", body, files.audio_file?.[0])
      },
      {
        id: "translate",
        capability: "audio",
        title: "Translate Audio",
        description: "Envia audio para traducao/transcricao para ingles.",
        dangerous: true,
        input: {
          contentType: "multipart",
          fields: [
            { name: "audio_file", label: "Audio File", type: "file", required: true, accept: "audio/*" },
            { name: "initial_prompt", label: "Initial Prompt", type: "textarea" },
            { name: "word_timestamps", label: "Word Timestamps", type: "boolean", defaultValue: false },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z11.object({
          initial_prompt: z11.string().optional(),
          word_timestamps: z11.boolean().optional().default(false),
          confirm: z11.boolean()
        }),
        handler: async ({ body, files }) => this.submitAudio("translate", body, files.audio_file?.[0])
      },
      {
        id: "rawApiRequest",
        capability: "diagnostics",
        title: "Raw API Request",
        description: "Executa uma chamada arbitraria na API HTTP do Whisper para cobrir rotas nao modeladas.",
        dangerous: true,
        input: {
          fields: [
            {
              name: "method",
              label: "HTTP Method",
              type: "select",
              options: [
                { label: "GET", value: "get" },
                { label: "POST", value: "post" }
              ],
              defaultValue: "get"
            },
            { name: "path", label: "API Path", type: "text", required: true, placeholder: "/health" },
            { name: "body", label: "Body JSON", type: "json", defaultValue: "{}" },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z11.object({
          method: z11.enum(["get", "post"]).default("get"),
          path: z11.string().min(1),
          body: z11.preprocess((value) => {
            if (typeof value !== "string") return value;
            if (!value.trim()) return {};
            try {
              return JSON.parse(value);
            } catch {
              return value;
            }
          }, z11.unknown()).optional().default({}),
          confirm: z11.boolean()
        }),
        handler: async ({ body }) => {
          const response = await this.api.request({
            method: body.method,
            url: String(body.path).startsWith("/") ? String(body.path) : `/${String(body.path)}`,
            data: body.body
          });
          return response.data;
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const healthRes = await this.api.get("/health", {
          validateStatus: () => true
        });
        let models = [];
        try {
          const modelsRes = await this.api.get("/asr/models");
          models = modelsRes.data;
        } catch {
          models = [];
        }
        return {
          healthy: healthRes.status < 500,
          statusCode: healthRes.status,
          models,
          docsUrl: `${this.endpoint}/docs`
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
  async submitAudio(task, body, file) {
    if (!file) {
      throw new ServiceInvocationError("validation_error", 'Missing multipart file field "audio_file"', 400);
    }
    if (file.size > 25 * 1024 * 1024) {
      throw new ServiceInvocationError("validation_error", "Audio file exceeds 25MB limit", 400);
    }
    const form = new FormData();
    form.append(
      "audio_file",
      new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
      file.originalname
    );
    form.append("task", task);
    form.append("output", "json");
    if (body.language) {
      form.append("language", String(body.language));
    }
    if (body.initial_prompt) {
      form.append("initial_prompt", String(body.initial_prompt));
    }
    if (body.word_timestamps) {
      form.append("word_timestamps", String(body.word_timestamps));
    }
    const response = await this.api.post("/asr", form, {
      headers: {
        Accept: "application/json"
      }
    });
    return response.data;
  }
};

// src/services/tts.service.ts
import axios6 from "axios";
import { z as z12 } from "zod";
var TTSService = class extends BaseService {
  id = "tts";
  name = "OpenAI Edge TTS";
  description = "Catalogo de modelos, vozes e sintese de audio via API compativel.";
  category = "ai";
  endpoint;
  apiKey;
  api;
  constructor() {
    super();
    this.endpoint = process.env.TTS_ENDPOINT || "http://openai-edge-tts:5050";
    this.apiKey = process.env.TTS_API_KEY || "your_api_key_here";
    this.api = axios6.create({
      baseURL: this.endpoint,
      timeout: 3e4
    });
    this.setOperations([
      {
        id: "listModels",
        capability: "models",
        title: "List Models",
        description: "Lista modelos disponiveis.",
        handler: async () => (await this.api.get("/v1/models")).data
      },
      {
        id: "listVoices",
        capability: "audio",
        title: "List Voices",
        description: "Lista vozes expostas pela API.",
        handler: async () => (await this.api.get("/v1/voices", {
          headers: { Authorization: `Bearer ${this.apiKey}` }
        })).data
      },
      {
        id: "synthesizeSpeech",
        capability: "audio",
        title: "Synthesize Speech",
        description: "Gera audio a partir de texto.",
        dangerous: true,
        responseKind: "audio",
        input: {
          fields: [
            { name: "model", label: "Model", type: "text", defaultValue: "tts-1" },
            { name: "voice", label: "Voice", type: "text", required: true, defaultValue: "alloy" },
            { name: "input", label: "Text", type: "textarea", required: true },
            {
              name: "response_format",
              label: "Response Format",
              type: "select",
              options: [
                { label: "mp3", value: "mp3" },
                { label: "wav", value: "wav" },
                { label: "opus", value: "opus" }
              ],
              defaultValue: "mp3"
            },
            { name: "speed", label: "Speed", type: "number", defaultValue: 1 },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z12.object({
          model: z12.string().default("tts-1"),
          voice: z12.string().min(1),
          input: z12.string().min(1),
          response_format: z12.enum(["mp3", "wav", "opus"]).default("mp3"),
          speed: z12.preprocess(
            (value) => {
              if (typeof value === "string" && value.trim()) {
                return Number(value);
              }
              return value;
            },
            z12.number().min(0.25).max(4).default(1)
          ),
          confirm: z12.boolean()
        }),
        handler: async ({ body }) => {
          const response = await this.api.post(
            "/v1/audio/speech",
            {
              model: body.model,
              voice: body.voice,
              input: body.input,
              response_format: body.response_format,
              speed: body.speed
            },
            {
              responseType: "arraybuffer",
              headers: {
                Authorization: `Bearer ${this.apiKey}`
              }
            }
          );
          return this.binary(
            Buffer.from(response.data),
            `audio/${body.response_format}`,
            `speech.${body.response_format}`,
            "audio"
          );
        }
      },
      {
        id: "rawApiRequest",
        capability: "diagnostics",
        title: "Raw API Request",
        description: "Executa uma chamada arbitraria contra a API do TTS, incluindo respostas binarias quando necessario.",
        dangerous: true,
        input: {
          fields: [
            {
              name: "method",
              label: "HTTP Method",
              type: "select",
              options: [
                { label: "GET", value: "get" },
                { label: "POST", value: "post" }
              ],
              defaultValue: "get"
            },
            { name: "path", label: "API Path", type: "text", required: true, placeholder: "/v1/models" },
            { name: "body", label: "Body JSON", type: "json", defaultValue: "{}" },
            { name: "useAuth", label: "Use Bearer Auth", type: "boolean", defaultValue: true },
            { name: "expectBinary", label: "Expect Binary", type: "boolean", defaultValue: false },
            { name: "confirm", label: "Confirm", type: "boolean", required: true }
          ]
        },
        schema: z12.object({
          method: z12.enum(["get", "post"]).default("get"),
          path: z12.string().min(1),
          body: jsonSchema(z12.unknown()).optional().default({}),
          useAuth: z12.boolean().optional().default(true),
          expectBinary: z12.boolean().optional().default(false),
          confirm: z12.boolean()
        }),
        handler: async ({ body }) => {
          const response = await this.api.request({
            method: body.method,
            url: String(body.path).startsWith("/") ? String(body.path) : `/${String(body.path)}`,
            data: body.body,
            responseType: body.expectBinary ? "arraybuffer" : "json",
            headers: body.useAuth ? { Authorization: `Bearer ${this.apiKey}` } : void 0
          });
          if (body.expectBinary) {
            const path2 = String(body.path);
            const extension = path2.includes("audio") ? "mp3" : "bin";
            return this.binary(
              Buffer.from(response.data),
              response.headers["content-type"] || "application/octet-stream",
              `tts-response.${extension}`,
              response.headers["content-type"]?.startsWith("audio/") ? "audio" : "binary"
            );
          }
          return response.data;
        }
      }
    ]);
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const modelsRes = await this.api.get("/v1/models");
        let voices = [];
        try {
          const voicesRes = await this.api.get("/v1/voices", {
            headers: { Authorization: `Bearer ${this.apiKey}` }
          });
          voices = voicesRes.data?.voices?.map((voice) => voice.name) || [];
        } catch {
          voices = [];
        }
        return {
          models: modelsRes.data?.data?.map((model) => model.id) || [],
          voices,
          endpoint: this.endpoint
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(this.failureToServiceError(error).message);
    }
  }
};

// src/services/index.ts
var services = {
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
  tts: new TTSService()
};
var allServices = Object.values(services);
function getServiceList(registry = allServices) {
  return registry.map((service) => service.getInfo());
}
function getService(serviceName, registry = allServices) {
  return registry.find((service) => service.id === serviceName);
}
function getServiceDescriptor(serviceName, registry = allServices) {
  return getService(serviceName, registry)?.getDescriptor();
}
async function getAllStatus(registry = allServices) {
  return Promise.all(registry.map((service) => service.getStatus()));
}
async function disposeServices(registry = allServices) {
  await Promise.all(registry.map((service) => service.close()));
}

// src/app.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024
  }
});
function maybeUpload(req, res, next) {
  if (req.is("multipart/form-data")) {
    return upload.any()(req, res, next);
  }
  next();
}
function normalizeFiles(files) {
  return (files || []).reduce((accumulator, file) => {
    const normalized = {
      fieldname: file.fieldname,
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      buffer: file.buffer
    };
    accumulator[file.fieldname] = accumulator[file.fieldname] || [];
    accumulator[file.fieldname].push(normalized);
    return accumulator;
  }, {});
}
function normalizeBody(body) {
  return Object.fromEntries(
    Object.entries(body).map(([key, value]) => {
      if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (normalized === "true") {
          return [key, true];
        }
        if (normalized === "false") {
          return [key, false];
        }
      }
      return [key, value];
    })
  );
}
function toErrorResponse(service, operation, error) {
  if (error instanceof ServiceInvocationError) {
    return {
      statusCode: error.statusCode,
      body: {
        ok: false,
        service,
        operation,
        error: {
          code: error.code,
          message: error.message,
          details: error.details
        }
      }
    };
  }
  const message = error instanceof Error ? error.message : "Unexpected internal error";
  return {
    statusCode: 500,
    body: {
      ok: false,
      service,
      operation,
      error: {
        code: "internal_error",
        message
      }
    }
  };
}
function createApp(registry = allServices) {
  const app2 = express();
  app2.use(express.json({ limit: "5mb" }));
  app2.use(express.urlencoded({ extended: true, limit: "5mb" }));
  app2.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    next();
  });
  app2.use(express.static(path.join(__dirname, "../public")));
  app2.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: (/* @__PURE__ */ new Date()).toISOString() });
  });
  app2.get("/api/services", (_req, res) => {
    res.json({ services: getServiceList(registry) });
  });
  app2.get("/api/services/:service", async (req, res) => {
    const service = getServiceDescriptor(req.params.service.toLowerCase(), registry);
    if (!service) {
      return res.status(404).json({
        ok: false,
        error: {
          code: "service_not_found",
          message: `Service '${req.params.service}' not found`
        }
      });
    }
    const instance = getService(req.params.service.toLowerCase(), registry);
    const status = instance ? await instance.getStatus() : null;
    res.json({
      ...service,
      status
    });
  });
  app2.get("/api/services/:service/operations", (req, res) => {
    const service = getServiceDescriptor(req.params.service.toLowerCase(), registry);
    if (!service) {
      return res.status(404).json({
        ok: false,
        error: {
          code: "service_not_found",
          message: `Service '${req.params.service}' not found`
        }
      });
    }
    res.json({
      service: service.id,
      operations: service.operations
    });
  });
  app2.get("/api/status", async (_req, res) => {
    try {
      const statuses = await getAllStatus(registry);
      res.json({
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        services: statuses
      });
    } catch {
      res.status(500).json({ error: "Failed to get service statuses" });
    }
  });
  app2.get("/api/status/:service", async (req, res) => {
    const service = getService(req.params.service.toLowerCase(), registry);
    if (!service) {
      return res.status(404).json({
        error: `Service '${req.params.service}' not found`,
        available: registry.map((entry) => entry.id)
      });
    }
    try {
      const status = await service.getStatus();
      res.json(status);
    } catch {
      res.status(500).json({ error: "Failed to get service status" });
    }
  });
  app2.post("/api/services/:service/operations/:operation", maybeUpload, async (req, res) => {
    const serviceName = req.params.service.toLowerCase();
    const operationId = req.params.operation;
    const service = getService(serviceName, registry);
    if (!service) {
      return res.status(404).json({
        ok: false,
        service: serviceName,
        operation: operationId,
        error: {
          code: "service_not_found",
          message: `Service '${serviceName}' not found`
        }
      });
    }
    const context = {
      body: normalizeBody(req.body ?? {}),
      files: normalizeFiles(req.files)
    };
    try {
      const result = await service.invoke(operationId, context);
      if ((result.responseKind === "binary" || result.responseKind === "audio") && result.binary) {
        if (result.contentType) {
          res.setHeader("Content-Type", result.contentType);
        }
        if (result.fileName) {
          const disposition = result.responseKind === "audio" ? "inline" : "attachment";
          res.setHeader("Content-Disposition", `${disposition}; filename="${result.fileName}"`);
        }
        return res.send(result.binary);
      }
      return res.json(result);
    } catch (error) {
      const response = toErrorResponse(serviceName, operationId, error);
      return res.status(response.statusCode).json(response.body);
    }
  });
  return app2;
}

// src/index.ts
var app = createApp();
var PORT = parseInt(process.env.PORT || "3000", 10);
var server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Services Demo API running on port ${PORT}`);
  console.log(`Health: http://localhost:${PORT}/health`);
  console.log(`Catalog: http://localhost:${PORT}/api/services`);
  console.log(`Status: http://localhost:${PORT}/api/status`);
  console.log(`UI: http://localhost:${PORT}/`);
});
async function shutdown(signal) {
  console.log(`${signal} received, shutting down gracefully`);
  server.close(async () => {
    await disposeServices();
    console.log("Server closed");
    process.exit(0);
  });
}
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
