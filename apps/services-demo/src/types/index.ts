export type ServiceCategory =
  | 'database'
  | 'cache'
  | 'messaging'
  | 'storage'
  | 'aws'
  | 'vector'
  | 'ai';

export type ServiceCapability =
  | 'schema'
  | 'query'
  | 'documents'
  | 'cache'
  | 'messaging'
  | 'storage'
  | 'aws'
  | 'vector'
  | 'models'
  | 'audio'
  | 'diagnostics';

export type ResponseKind = 'json' | 'binary' | 'audio';
export type InputContentType = 'json' | 'multipart';

export interface OperationFieldOption {
  label: string;
  value: string;
}

export interface OperationField {
  name: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'boolean' | 'json' | 'select' | 'file';
  required?: boolean;
  description?: string;
  placeholder?: string;
  defaultValue?: string | number | boolean;
  options?: OperationFieldOption[];
  accept?: string;
}

export interface OperationExample {
  label: string;
  payload: Record<string, unknown>;
}

export interface ServiceOperation {
  id: string;
  capability: ServiceCapability;
  title: string;
  description: string;
  dangerous?: boolean;
  input?: {
    contentType?: InputContentType;
    fields: OperationField[];
  };
  responseKind?: ResponseKind;
  examples?: OperationExample[];
}

export interface ServiceInfo {
  id: string;
  name: string;
  category: ServiceCategory;
  description: string;
  endpoint: string;
  statusEndpoint: string;
  operationsEndpoint: string;
  invokeEndpointTemplate: string;
  capabilityCount: number;
  operationCount: number;
  capabilities: ServiceCapability[];
}

export interface ServiceDescriptor extends ServiceInfo {
  operations: ServiceOperation[];
}

export interface ServiceStatus {
  id: string;
  name: string;
  category: ServiceCategory;
  status: 'ok' | 'error' | 'unavailable';
  message?: string;
  data?: Record<string, unknown>;
  latency?: number;
  capabilityCount: number;
  operationCount: number;
}

export interface UploadedFile {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface ServiceRequestContext {
  body: Record<string, unknown>;
  files: Record<string, UploadedFile[]>;
}

export interface OperationError {
  code: string;
  message: string;
  details?: unknown;
}

export interface OperationResult {
  ok: boolean;
  service: string;
  operation: string;
  durationMs: number;
  responseKind: ResponseKind;
  data?: unknown;
  binary?: Buffer;
  contentType?: string;
  fileName?: string;
  error?: OperationError;
}
