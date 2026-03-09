// src/index.ts
import express from "express";
import path from "path";
import { fileURLToPath } from "url";

// src/services/base.service.ts
var BaseService = class {
  async measureLatency(fn) {
    const start = Date.now();
    const result = await fn();
    return { result, latency: Date.now() - start };
  }
  success(data, latency) {
    return {
      name: this.name,
      status: "ok",
      data,
      latency
    };
  }
  error(message) {
    return {
      name: this.name,
      status: "error",
      message
    };
  }
  unavailable(message) {
    return {
      name: this.name,
      status: "unavailable",
      message
    };
  }
};

// src/services/postgres.service.ts
import { Pool } from "pg";
var PostgresService = class extends BaseService {
  name = "PostgreSQL";
  pool;
  constructor() {
    super();
    this.pool = new Pool({
      host: process.env.POSTGRES_HOST || "postgres",
      port: parseInt(process.env.POSTGRES_PORT || "5432"),
      user: process.env.POSTGRES_USER || "app",
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB || "app",
      connectionTimeoutMillis: 5e3
    });
  }
  async getStatus() {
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
          const versionRes = await client.query("SELECT version()");
          return {
            tables: tablesRes.rows.map((r) => r.table_name),
            version: versionRes.rows[0].version
          };
        } finally {
          client.release();
        }
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
  async close() {
    await this.pool.end();
  }
};

// src/services/mysql.service.ts
import mysql from "mysql2/promise";
var MySqlService = class extends BaseService {
  name = "MySQL";
  pool;
  constructor() {
    super();
    this.pool = mysql.createPool({
      host: process.env.MYSQL_HOST || "mysql",
      port: parseInt(process.env.MYSQL_PORT || "3306"),
      user: process.env.MYSQL_USER || "app",
      password: process.env.MYSQL_PASSWORD,
      database: process.env.MYSQL_DATABASE || "app",
      connectionLimit: 5,
      connectTimeout: 5e3
    });
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const connection = await this.pool.getConnection();
        try {
          const [tables] = await connection.query(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = ?",
            [process.env.MYSQL_DATABASE || "app"]
          );
          const [version] = await connection.query("SELECT version() as v");
          return {
            tables: tables.map((r) => r.table_name || r.TABLE_NAME),
            version: version[0].v
          };
        } finally {
          connection.release();
        }
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
  async close() {
    await this.pool.end();
  }
};

// src/services/mongo.service.ts
import { MongoClient } from "mongodb";
var MongoService = class extends BaseService {
  name = "MongoDB";
  client;
  constructor() {
    super();
    const host = process.env.MONGO_HOST || "mongo";
    const port = process.env.MONGO_PORT || "27017";
    const user = process.env.MONGO_USER || "app";
    const password = process.env.MONGO_PASSWORD;
    const db = process.env.MONGO_DB || "app";
    const uri = password ? `mongodb://${user}:${encodeURIComponent(password)}@${host}:${port}/${db}?authSource=admin` : `mongodb://${host}:${port}/${db}`;
    this.client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5e3
    });
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        await this.client.connect();
        const db = this.client.db();
        const collections = await db.listCollections().toArray();
        const adminDb = this.client.db("admin");
        const serverInfo = await adminDb.command({ buildInfo: 1 });
        return {
          collections: collections.map((c) => c.name),
          version: serverInfo.version
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
  async close() {
    await this.client.close();
  }
};

// src/services/redis.service.ts
import { createClient } from "redis";
var RedisService = class extends BaseService {
  name = "Redis";
  client;
  constructor() {
    super();
    const host = process.env.REDIS_HOST || "redis";
    const port = parseInt(process.env.REDIS_PORT || "6379");
    const password = process.env.REDIS_PASSWORD;
    this.client = createClient({
      socket: {
        host,
        port,
        connectTimeout: 5e3
      },
      password
    });
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        if (!this.client.isOpen) {
          await this.client.connect();
        }
        const info = await this.client.info("server");
        const dbsize = await this.client.dbSize();
        const versionMatch = info.match(/redis_version:([^\r\n]+)/);
        const version = versionMatch ? versionMatch[1] : "unknown";
        return {
          keyCount: dbsize,
          version
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
  async close() {
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }
};

// src/services/rabbitmq.service.ts
import amqp from "amqplib";
var RabbitMQService = class extends BaseService {
  name = "RabbitMQ";
  host;
  port;
  user;
  password;
  constructor() {
    super();
    this.host = process.env.RABBITMQ_HOST || "rabbitmq";
    this.port = parseInt(process.env.RABBITMQ_PORT || "5672");
    this.user = process.env.RABBITMQ_USER || "admin";
    this.password = process.env.RABBITMQ_PASSWORD || "";
  }
  async getStatus() {
    let connection = null;
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const url = `amqp://${this.user}:${encodeURIComponent(this.password)}@${this.host}:${this.port}`;
        connection = await amqp.connect(url);
        const channel = await connection.createChannel();
        await channel.close();
        return {
          connected: true,
          endpoint: `${this.host}:${this.port}`
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    } finally {
      if (connection) {
        await connection.close();
      }
    }
  }
};

// src/services/minio.service.ts
import { Client as MinioClient } from "minio";
var MinioService = class extends BaseService {
  name = "MinIO";
  client;
  constructor() {
    super();
    this.client = new MinioClient({
      endPoint: process.env.MINIO_HOST || "minio",
      port: parseInt(process.env.MINIO_PORT || "9000"),
      useSSL: process.env.MINIO_USE_SSL === "true",
      accessKey: process.env.MINIO_ACCESS_KEY || "minioadmin",
      secretKey: process.env.MINIO_SECRET_KEY || ""
    });
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const buckets = await this.client.listBuckets();
        const bucketDetails = await Promise.all(
          buckets.map(async (bucket) => {
            try {
              const objectsList = await new Promise((resolve, reject) => {
                const items = [];
                const stream = this.client.listObjects(bucket.name, "", true);
                stream.on("data", (obj) => items.push({ name: obj.name, size: obj.size }));
                stream.on("error", reject);
                stream.on("end", () => resolve(items));
              });
              return {
                name: bucket.name,
                creationDate: bucket.creationDate,
                objectCount: objectsList.length
              };
            } catch {
              return { name: bucket.name, creationDate: bucket.creationDate, objectCount: 0 };
            }
          })
        );
        return {
          buckets: bucketDetails,
          bucketCount: buckets.length
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
};

// src/services/localstack.service.ts
import { S3Client, ListBucketsCommand } from "@aws-sdk/client-s3";
import { SQSClient, ListQueuesCommand } from "@aws-sdk/client-sqs";
import { DynamoDBClient, ListTablesCommand } from "@aws-sdk/client-dynamodb";
var LocalstackService = class extends BaseService {
  name = "LocalStack";
  endpoint;
  region;
  constructor() {
    super();
    this.endpoint = process.env.LOCALSTACK_ENDPOINT || "http://localstack:4566";
    this.region = process.env.LOCALSTACK_REGION || "us-east-1";
  }
  getCredentials() {
    return {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID || "test",
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "test"
    };
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const config = {
          endpoint: this.endpoint,
          region: this.region,
          credentials: this.getCredentials()
        };
        const s3 = new S3Client(config);
        const s3Result = await s3.send(new ListBucketsCommand({}));
        const sqs = new SQSClient(config);
        const sqsResult = await sqs.send(new ListQueuesCommand({}));
        const dynamodb = new DynamoDBClient(config);
        const dynamoResult = await dynamodb.send(new ListTablesCommand({}));
        return {
          s3: {
            buckets: s3Result.Buckets?.map((b) => b.Name) || []
          },
          sqs: {
            queues: sqsResult.QueueUrls || []
          },
          dynamodb: {
            tables: dynamoResult.TableNames || []
          },
          endpoint: this.endpoint
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
};

// src/services/qdrant.service.ts
import axios from "axios";
var QdrantService = class extends BaseService {
  name = "Qdrant";
  endpoint;
  constructor() {
    super();
    this.endpoint = process.env.QDRANT_ENDPOINT || "http://qdrant:6333";
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [collectionsRes, healthRes] = await Promise.all([
          axios.get(`${this.endpoint}/collections`, { timeout: 5e3 }),
          axios.get(`${this.endpoint}/health`, { timeout: 5e3 })
        ]);
        return {
          collections: collectionsRes.data.result?.collections?.map((c) => c.name) || [],
          status: healthRes.data.status || "ok"
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
};

// src/services/ollama.service.ts
import axios2 from "axios";
var OllamaService = class extends BaseService {
  name = "Ollama";
  endpoint;
  constructor() {
    super();
    this.endpoint = process.env.OLLAMA_ENDPOINT || "http://ollama:11434";
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const [modelsRes, versionRes] = await Promise.all([
          axios2.get(`${this.endpoint}/api/tags`, { timeout: 5e3 }),
          axios2.get(`${this.endpoint}/api/version`, { timeout: 5e3 }).catch(() => ({ data: { version: "unknown" } }))
        ]);
        return {
          models: modelsRes.data.models?.map((m) => ({
            name: m.name,
            size: m.size
          })) || [],
          version: versionRes.data.version
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
};

// src/services/whisper.service.ts
import axios3 from "axios";
var WhisperService = class extends BaseService {
  name = "Whisper ASR";
  endpoint;
  constructor() {
    super();
    this.endpoint = process.env.WHISPER_ENDPOINT || "http://whisper-asr:9000";
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const healthRes = await axios3.get(`${this.endpoint}/health`, {
          timeout: 5e3,
          validateStatus: () => true
        });
        let models = [];
        try {
          const modelsRes = await axios3.get(`${this.endpoint}/asr/models`, { timeout: 5e3 });
          models = modelsRes.data || [];
        } catch {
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
      return this.error(error instanceof Error ? error.message : "Unknown error");
    }
  }
};

// src/services/tts.service.ts
import axios4 from "axios";
var TTSService = class extends BaseService {
  name = "OpenAI Edge TTS";
  endpoint;
  apiKey;
  constructor() {
    super();
    this.endpoint = process.env.TTS_ENDPOINT || "http://openai-edge-tts:5050";
    this.apiKey = process.env.TTS_API_KEY || "your_api_key_here";
  }
  async getStatus() {
    try {
      const { result, latency } = await this.measureLatency(async () => {
        const modelsRes = await axios4.get(`${this.endpoint}/v1/models`, {
          timeout: 5e3
        });
        let voices = [];
        try {
          const voicesRes = await axios4.get(`${this.endpoint}/v1/voices`, {
            headers: { Authorization: `Bearer ${this.apiKey}` },
            timeout: 5e3
          });
          voices = voicesRes.data?.voices?.map((v) => v.name) || [];
        } catch {
        }
        return {
          models: modelsRes.data?.data?.map((m) => m.id) || [],
          voices,
          endpoint: this.endpoint
        };
      });
      return this.success(result, latency);
    } catch (error) {
      return this.error(error instanceof Error ? error.message : "Unknown error");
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
function getServiceList() {
  return Object.keys(services).map((key) => ({
    id: key,
    name: services[key].name,
    endpoint: `/api/status/${key}`
  }));
}
async function getAllStatus() {
  return Promise.all(allServices.map((service) => service.getStatus()));
}

// src/index.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var app = express();
var PORT = parseInt(process.env.PORT || "3000", 10);
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});
app.use(express.static(path.join(__dirname, "../public")));
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: (/* @__PURE__ */ new Date()).toISOString() });
});
app.get("/api/services", (req, res) => {
  res.json({ services: getServiceList() });
});
app.get("/api/status", async (req, res) => {
  try {
    const statuses = await getAllStatus();
    res.json({
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      services: statuses
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to get service statuses" });
  }
});
app.get("/api/status/:service", async (req, res) => {
  const serviceName = req.params.service.toLowerCase();
  const service = services[serviceName];
  if (!service) {
    return res.status(404).json({
      error: `Service '${serviceName}' not found`,
      available: Object.keys(services)
    });
  }
  try {
    const status = await service.getStatus();
    res.json(status);
  } catch (error) {
    res.status(500).json({ error: "Failed to get service status" });
  }
});
var server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Services Demo API running on port ${PORT}`);
  console.log(`Health: http://localhost:${PORT}/health`);
  console.log(`Status: http://localhost:${PORT}/api/status`);
  console.log(`UI: http://localhost:${PORT}/`);
});
process.on("SIGTERM", () => {
  console.log("SIGTERM received, shutting down gracefully");
  server.close(() => {
    console.log("Server closed");
    process.exit(0);
  });
});
process.on("SIGINT", () => {
  console.log("SIGINT received, shutting down gracefully");
  server.close(() => {
    console.log("Server closed");
    process.exit(0);
  });
});
