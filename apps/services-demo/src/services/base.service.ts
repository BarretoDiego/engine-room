import { ZodError, ZodTypeAny } from 'zod';
import {
  OperationResult,
  ResponseKind,
  ServiceCapability,
  ServiceDescriptor,
  ServiceInfo,
  ServiceOperation,
  ServiceRequestContext,
  ServiceStatus,
} from '../types/index.js';

interface OperationExecution {
  responseKind?: ResponseKind;
  data?: unknown;
  binary?: Buffer;
  contentType?: string;
  fileName?: string;
}

export class ServiceInvocationError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;

  constructor(code: string, message: string, statusCode = 400, details?: unknown) {
    super(message);
    this.name = 'ServiceInvocationError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

interface RegisteredOperation extends ServiceOperation {
  schema?: ZodTypeAny;
  handler: (context: ServiceRequestContext) => Promise<OperationExecution | unknown>;
}

export abstract class BaseService {
  abstract id: string;
  abstract name: string;
  abstract description: string;
  abstract category: ServiceInfo['category'];

  protected operations: RegisteredOperation[] = [];

  abstract getStatus(): Promise<ServiceStatus>;

  getCapabilities(): ServiceCapability[] {
    return [...new Set(this.operations.map((operation) => operation.capability))];
  }

  getOperations(): ServiceOperation[] {
    return this.operations.map(({ schema: _schema, handler: _handler, ...operation }) => operation);
  }

  getInfo(): ServiceInfo {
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
      capabilities: this.getCapabilities(),
    };
  }

  getDescriptor(): ServiceDescriptor {
    return {
      ...this.getInfo(),
      operations: this.getOperations(),
    };
  }

  protected setOperations(operations: RegisteredOperation[]) {
    this.operations = operations;
  }

  async invoke(operationId: string, context: ServiceRequestContext): Promise<OperationResult> {
    const operation = this.operations.find((candidate) => candidate.id === operationId);

    if (!operation) {
      throw new ServiceInvocationError(
        'operation_not_found',
        `Operation '${operationId}' not found for service '${this.id}'`,
        404
      );
    }

    const startedAt = Date.now();

    try {
      const nextBody = operation.schema
        ? (await operation.schema.parseAsync(context.body)) as Record<string, unknown>
        : context.body;

      if (operation.dangerous && nextBody.confirm !== true) {
        throw new ServiceInvocationError(
          'confirmation_required',
          `Operation '${operationId}' requires confirm=true`,
          400
        );
      }

      const execution = await operation.handler({
        ...context,
        body: nextBody,
      });

      if (this.isExecutionObject(execution)) {
        return {
          ok: true,
          service: this.id,
          operation: operation.id,
          durationMs: Date.now() - startedAt,
          responseKind: execution.responseKind || operation.responseKind || 'json',
          data: execution.data,
          binary: execution.binary,
          contentType: execution.contentType,
          fileName: execution.fileName,
        };
      }

      return {
        ok: true,
        service: this.id,
        operation: operation.id,
        durationMs: Date.now() - startedAt,
        responseKind: operation.responseKind || 'json',
        data: execution,
      };
    } catch (error) {
      if (error instanceof ZodError) {
        throw new ServiceInvocationError('validation_error', 'Invalid operation payload', 400, error.flatten());
      }
      throw error;
    }
  }

  async close(): Promise<void> {}

  protected async measureLatency<T>(
    fn: () => Promise<T>
  ): Promise<{ result: T; latency: number }> {
    const start = Date.now();
    const result = await fn();
    return { result, latency: Date.now() - start };
  }

  protected success(data?: Record<string, unknown>, latency?: number): ServiceStatus {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      status: 'ok',
      data,
      latency,
      capabilityCount: this.getCapabilities().length,
      operationCount: this.operations.length,
    };
  }

  protected error(message: string): ServiceStatus {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      status: 'error',
      message,
      capabilityCount: this.getCapabilities().length,
      operationCount: this.operations.length,
    };
  }

  protected unavailable(message: string): ServiceStatus {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      status: 'unavailable',
      message,
      capabilityCount: this.getCapabilities().length,
      operationCount: this.operations.length,
    };
  }

  protected binary(
    binary: Buffer,
    contentType: string,
    fileName?: string,
    responseKind: ResponseKind = 'binary'
  ): OperationExecution {
    return {
      responseKind,
      binary,
      contentType,
      fileName,
    };
  }

  protected failureToServiceError(error: unknown): ServiceInvocationError {
    if (error instanceof ServiceInvocationError) {
      return error;
    }

    const message = error instanceof Error ? error.message : 'Unknown error';
    const lower = message.toLowerCase();
    const upstreamUnavailable =
      lower.includes('econnrefused') ||
      lower.includes('connect') ||
      lower.includes('timeout') ||
      lower.includes('socket hang up') ||
      lower.includes('not found') ||
      lower.includes('unavailable');

    return new ServiceInvocationError(
      upstreamUnavailable ? 'upstream_unavailable' : 'service_error',
      message,
      upstreamUnavailable ? 503 : 500
    );
  }

  private isExecutionObject(value: unknown): value is OperationExecution {
    return (
      typeof value === 'object' &&
      value !== null &&
      ('data' in value || 'binary' in value || 'responseKind' in value || 'contentType' in value)
    );
  }
}
