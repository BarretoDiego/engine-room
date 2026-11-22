/**
 * Client for the deep storage analysis API (homelab-agentd ≥ 2.1).
 * Contract: apps/homelab-agent/API-DEEP-ANALYSIS.md.
 * These endpoints are not exposed through the Mac SSH proxy, so every call goes
 * straight to the node's own agent URL.
 */
import { AgentSettings, ServerNodeId } from '../types/homelab';
import { buildHeaders, fetchJsonWithTimeout, getNodeBaseUrl } from './api';

export type { ServerNodeId };

export const DEEP_ANALYSIS_MIN_VERSION = '2.1.0';

export interface DiskVolume {
  mount: string;
  fs: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
}

export interface SuggestedRoot {
  path: string;
  label: string;
}

export interface VolumesResponse {
  ok: boolean;
  home: string;
  volumes: DiskVolume[];
  suggestedRoots: SuggestedRoot[];
}

export type ScanStatus = 'scanning' | 'done' | 'error';

export interface ScanProgress {
  files: number;
  dirs: number;
  bytes: number;
  errors: number;
  elapsedMs: number;
}

export interface ScanResponse {
  ok: boolean;
  root: string;
  status: ScanStatus;
  progress: ScanProgress;
  finishedAt: number | null;
  error: string | null;
}

export interface TreeChild {
  name: string;
  path: string | null;
  kind: 'dir' | 'file' | 'other';
  sizeBytes: number;
  files: number;
  dirs: number;
  modified: number | null;
  share: number;
}

export interface TreeResponse {
  ok: boolean;
  root: string;
  path: string;
  parent: string | null;
  sizeBytes: number;
  files: number;
  dirs: number;
  modified: number | null;
  children: TreeChild[];
}

export interface FileRow {
  path: string;
  name: string;
  sizeBytes: number;
  modified: number;
  accessed: number;
  ext: string;
}

export interface FilesResponse {
  ok: boolean;
  files: FileRow[];
}

export interface DuplicateGroup {
  hash: string;
  sizeBytes: number;
  count: number;
  wastedBytes: number;
  /** false for files > 1 GiB, matched by sampling only ("provável duplicata"). */
  verified?: boolean;
  files: { path: string; modified: number }[];
}

export interface DuplicatesResponse {
  ok: boolean;
  wastedBytes: number;
  hashedFiles: number;
  elapsedMs: number;
  groups: DuplicateGroup[];
}

export interface DeleteResult {
  path: string;
  ok: boolean;
  sizeBytes: number;
  error: string | null;
}

export interface DeleteResponse {
  ok: boolean;
  /** Present when the whole request was refused (e.g. "app is running"). */
  error?: string;
  freedBytes: number;
  results: DeleteResult[];
}

export interface MacApp {
  name: string;
  path: string;
  bundleId: string;
  version: string;
  sizeBytes: number;
  leftoverBytes: number;
  system: boolean;
  leftovers: { path: string; sizeBytes: number }[];
}

export interface AppsResponse {
  ok: boolean;
  apps: MacApp[];
  unsupported?: boolean;
}

export interface DeepAnalysisSupport {
  supported: boolean;
  version: string | null;
}

/** Compares dotted numeric versions; non-numeric versions (e.g. "proxy") are treated as older. */
export function isVersionAtLeast(version: string | null | undefined, min: string): boolean {
  if (!version) return false;
  const parse = (v: string) => {
    const m = v.trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)] : null;
  };
  const a = parse(version);
  const b = parse(min);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

/**
 * POST to `/api/v1/<path>` on the node's own agent. `{ok:false}` bodies throw, unless
 * `allowNotOk` is set (endpoints like fs/delete report per-item errors with ok:false).
 */
export async function postAgent<T>(
  node: ServerNodeId,
  path: string,
  body: Record<string, unknown>,
  settings: AgentSettings,
  timeoutMs = 20_000,
  signal?: AbortSignal,
  allowNotOk = false
): Promise<T> {
  const base = getNodeBaseUrl(node, settings);
  if (!base) throw new Error('URL do agente não configurada');
  const { data } = await fetchJsonWithTimeout<T & { ok?: boolean; error?: string }>(
    `${base}/api/v1/${path}`,
    {
      method: 'POST',
      headers: buildHeaders(settings.token),
      body: JSON.stringify(body),
      signal,
    },
    timeoutMs
  );
  if (data && data.ok === false && !allowNotOk) {
    throw new Error(data.error || 'Falha no agente');
  }
  return data;
}

/** Reads the node's agent version directly (no proxy fallback). */
export async function checkDeepAnalysisSupport(
  node: ServerNodeId,
  settings: AgentSettings,
  signal?: AbortSignal
): Promise<DeepAnalysisSupport> {
  const base = getNodeBaseUrl(node, settings);
  if (!base) throw new Error('URL do agente não configurada');
  try {
    const { data } = await fetchJsonWithTimeout<{ version?: string }>(
      `${base}/api/v1/health`,
      { method: 'GET', headers: buildHeaders(settings.token), signal },
      6_000
    );
    const version = data?.version ?? null;
    return { supported: isVersionAtLeast(version, DEEP_ANALYSIS_MIN_VERSION), version };
  } catch (err) {
    if (err instanceof Error && /HTTP 404|not found/i.test(err.message)) {
      return { supported: false, version: null };
    }
    throw err;
  }
}

export function fetchVolumes(node: ServerNodeId, settings: AgentSettings, signal?: AbortSignal) {
  return postAgent<VolumesResponse>(node, 'disk/volumes', {}, settings, 15_000, signal);
}

export function startOrPollScan(
  node: ServerNodeId,
  settings: AgentSettings,
  path: string,
  refresh: boolean,
  signal?: AbortSignal
) {
  return postAgent<ScanResponse>(node, 'disk/scan', { path, refresh }, settings, 15_000, signal);
}

export function fetchTree(
  node: ServerNodeId,
  settings: AgentSettings,
  root: string,
  path: string,
  signal?: AbortSignal
) {
  return postAgent<TreeResponse>(node, 'disk/tree', { root, path, limit: 60 }, settings, 20_000, signal);
}

export function fetchLargeFiles(
  node: ServerNodeId,
  settings: AgentSettings,
  root: string,
  minBytes: number,
  signal?: AbortSignal
) {
  return postAgent<FilesResponse>(
    node,
    'disk/large-files',
    { root, minBytes, limit: 200 },
    settings,
    30_000,
    signal
  );
}

export function fetchOldFiles(
  node: ServerNodeId,
  settings: AgentSettings,
  root: string,
  olderThanDays: number,
  signal?: AbortSignal
) {
  return postAgent<FilesResponse>(
    node,
    'disk/old-files',
    { root, olderThanDays, minBytes: 10 * 1024 * 1024, limit: 200 },
    settings,
    30_000,
    signal
  );
}

export function fetchDuplicates(
  node: ServerNodeId,
  settings: AgentSettings,
  root: string,
  signal?: AbortSignal
) {
  return postAgent<DuplicatesResponse>(
    node,
    'disk/duplicates',
    { root, minBytes: 1024 * 1024, limit: 100 },
    settings,
    120_000,
    signal
  );
}

export function trashPaths(node: ServerNodeId, settings: AgentSettings, paths: string[]) {
  return postAgent<DeleteResponse>(
    node,
    'fs/delete',
    { paths, mode: 'trash' },
    settings,
    120_000,
    undefined,
    true
  );
}

export function fetchMacApps(node: ServerNodeId, settings: AgentSettings, signal?: AbortSignal) {
  return postAgent<AppsResponse>(node, 'apps/list', {}, settings, 90_000, signal);
}

export function uninstallMacApp(
  node: ServerNodeId,
  settings: AgentSettings,
  path: string,
  includeLeftovers: boolean
) {
  return postAgent<DeleteResponse>(
    node,
    'apps/uninstall',
    { path, includeLeftovers },
    settings,
    120_000,
    undefined,
    true
  );
}
