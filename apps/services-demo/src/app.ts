import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { BaseService, ServiceInvocationError } from './services/base.service.js';
import { allServices, getAllStatus, getService, getServiceDescriptor, getServiceList } from './services/index.js';
import { ServiceRequestContext, UploadedFile } from './types/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024,
  },
});

function maybeUpload(req: Request, res: Response, next: NextFunction) {
  if (req.is('multipart/form-data')) {
    return upload.any()(req, res, next);
  }
  next();
}

function normalizeFiles(files: Express.Multer.File[] | undefined): Record<string, UploadedFile[]> {
  return (files || []).reduce<Record<string, UploadedFile[]>>((accumulator, file) => {
    const normalized: UploadedFile = {
      fieldname: file.fieldname,
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      buffer: file.buffer,
    };

    accumulator[file.fieldname] = accumulator[file.fieldname] || [];
    accumulator[file.fieldname].push(normalized);
    return accumulator;
  }, {});
}

function normalizeBody(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(body).map(([key, value]) => {
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized === 'true') {
          return [key, true];
        }
        if (normalized === 'false') {
          return [key, false];
        }
      }

      return [key, value];
    })
  );
}

function toErrorResponse(service: string, operation: string, error: unknown) {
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
          details: error.details,
        },
      },
    };
  }

  const message = error instanceof Error ? error.message : 'Unexpected internal error';
  return {
    statusCode: 500,
    body: {
      ok: false,
      service,
      operation,
      error: {
        code: 'internal_error',
        message,
      },
    },
  };
}

export function createApp(registry: BaseService[] = allServices) {
  const app = express();

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));

  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  });

  app.use(express.static(path.join(__dirname, '../public')));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/api/services', (_req, res) => {
    res.json({ services: getServiceList(registry) });
  });

  app.get('/api/services/:service', async (req, res) => {
    const service = getServiceDescriptor(req.params.service.toLowerCase(), registry);
    if (!service) {
      return res.status(404).json({
        ok: false,
        error: {
          code: 'service_not_found',
          message: `Service '${req.params.service}' not found`,
        },
      });
    }

    const instance = getService(req.params.service.toLowerCase(), registry);
    const status = instance ? await instance.getStatus() : null;

    res.json({
      ...service,
      status,
    });
  });

  app.get('/api/services/:service/operations', (req, res) => {
    const service = getServiceDescriptor(req.params.service.toLowerCase(), registry);
    if (!service) {
      return res.status(404).json({
        ok: false,
        error: {
          code: 'service_not_found',
          message: `Service '${req.params.service}' not found`,
        },
      });
    }

    res.json({
      service: service.id,
      operations: service.operations,
    });
  });

  app.get('/api/status', async (_req, res) => {
    try {
      const statuses = await getAllStatus(registry);
      res.json({
        timestamp: new Date().toISOString(),
        services: statuses,
      });
    } catch {
      res.status(500).json({ error: 'Failed to get service statuses' });
    }
  });

  app.get('/api/status/:service', async (req, res) => {
    const service = getService(req.params.service.toLowerCase(), registry);

    if (!service) {
      return res.status(404).json({
        error: `Service '${req.params.service}' not found`,
        available: registry.map((entry) => entry.id),
      });
    }

    try {
      const status = await service.getStatus();
      res.json(status);
    } catch {
      res.status(500).json({ error: 'Failed to get service status' });
    }
  });

  app.post('/api/services/:service/operations/:operation', maybeUpload, async (req, res) => {
    const serviceName = req.params.service.toLowerCase();
    const operationId = req.params.operation;
    const service = getService(serviceName, registry);

    if (!service) {
      return res.status(404).json({
        ok: false,
        service: serviceName,
        operation: operationId,
        error: {
          code: 'service_not_found',
          message: `Service '${serviceName}' not found`,
        },
      });
    }

    const context: ServiceRequestContext = {
      body: normalizeBody((req.body ?? {}) as Record<string, unknown>),
      files: normalizeFiles(req.files as Express.Multer.File[] | undefined),
    };

    try {
      const result = await service.invoke(operationId, context);

      if ((result.responseKind === 'binary' || result.responseKind === 'audio') && result.binary) {
        if (result.contentType) {
          res.setHeader('Content-Type', result.contentType);
        }

        if (result.fileName) {
          const disposition = result.responseKind === 'audio' ? 'inline' : 'attachment';
          res.setHeader('Content-Disposition', `${disposition}; filename="${result.fileName}"`);
        }

        return res.send(result.binary);
      }

      return res.json(result);
    } catch (error) {
      const response = toErrorResponse(serviceName, operationId, error);
      return res.status(response.statusCode).json(response.body);
    }
  });

  return app;
}
