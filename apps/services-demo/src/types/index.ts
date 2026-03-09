export interface ServiceStatus {
  name: string;
  status: 'ok' | 'error' | 'unavailable';
  message?: string;
  data?: Record<string, unknown>;
  latency?: number;
}

export interface ServiceInfo {
  id: string;
  name: string;
  endpoint: string;
}
