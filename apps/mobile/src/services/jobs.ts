/**
 * Jobs API client (homelab-agentd ≥ 2.2) plus a module-level store, so a job's log and
 * offset survive the screen that started it being unmounted. Polling only happens while
 * some mounted screen watches the job and the app is in the foreground; the job itself
 * keeps running on the node either way.
 * Contract: apps/homelab-agent/API-DEEP-ANALYSIS.md, "Jobs API".
 */
import { AppState, AppStateStatus } from 'react-native';
import { AgentSettings } from '../types/homelab';
import { buildHeaders, fetchJsonWithTimeout, getNodeBaseUrl } from './api';
import { ServerNodeId, isVersionAtLeast, postAgent } from './deepAnalysis';

export const JOBS_MIN_VERSION = '2.2.0';
const POLL_MS = 1000;
const ERROR_BACKOFF_MS = 3000;
/** Keep at most this much log text per job in memory (the head is dropped beyond it). */
const MAX_LOG_CHARS = 4_000_000;

export type JobStatus = 'running' | 'succeeded' | 'failed' | 'timeout' | 'cancelled';

export interface JobSummary {
  id: string;
  label: string;
  command: string;
  status: JobStatus;
  startedAt: number;
  endedAt: number | null;
  elapsedMs: number;
  reason: string | null;
}

interface JobStatusResponse extends JobSummary {
  ok: boolean;
  log: string;
  offset: number;
  exitCode: number | null;
  result: Record<string, unknown> | null;
}

export interface JobSnapshot extends JobSummary {
  node: ServerNodeId;
  log: string;
  /** Bytes of log already received (sent back as `offset`). */
  offset: number;
  /** Characters dropped from the start of `log` to cap memory. */
  droppedChars: number;
  exitCode: number | null;
  result: Record<string, unknown> | null;
  /** Last polling error (network / timeout); the job may still be running on the node. */
  pollError: string | null;
  /** Local clock (ms) of the last successful poll, used to tick elapsed time. */
  polledAt: number;
}

export function isTerminal(status: JobStatus): boolean {
  return status !== 'running';
}

// ---------------------------------------------------------------------------
// Version support (cached per node)
// ---------------------------------------------------------------------------

const supportCache = new Map<string, { at: number; supported: boolean }>();

export async function isJobsSupported(
  node: ServerNodeId,
  settings: AgentSettings,
  maxAgeMs = 60_000
): Promise<boolean> {
  const base = getNodeBaseUrl(node, settings);
  if (!base) return false;
  const cacheKey = `${node}|${base}`;
  const cached = supportCache.get(cacheKey);
  if (cached && Date.now() - cached.at < maxAgeMs) return cached.supported;
  let supported = false;
  try {
    const { data } = await fetchJsonWithTimeout<{ version?: string }>(
      `${base}/api/v1/health`,
      { method: 'GET', headers: buildHeaders(settings.token) },
      5_000
    );
    supported = isVersionAtLeast(data?.version, JOBS_MIN_VERSION);
  } catch {
    // Unreachable directly (e.g. only via the Mac proxy): use the legacy path.
    supported = false;
  }
  supportCache.set(cacheKey, { at: Date.now(), supported });
  return supported;
}

// ---------------------------------------------------------------------------
// Raw API
// ---------------------------------------------------------------------------

export async function startJob(
  node: ServerNodeId,
  settings: AgentSettings,
  opts: { command: string; params: Record<string, unknown>; label: string; timeoutSec?: number }
): Promise<string> {
  const res = await postAgent<{ ok: boolean; id: string }>(
    node,
    'jobs/start',
    {
      command: opts.command,
      params: opts.params,
      label: opts.label,
      timeoutSec: Math.min(7200, Math.max(30, opts.timeoutSec ?? 3600)),
    },
    settings,
    20_000
  );
  if (!res.id) throw new Error('O agente não devolveu o id da tarefa');
  return res.id;
}

export function listJobs(node: ServerNodeId, settings: AgentSettings, signal?: AbortSignal) {
  return postAgent<{ ok: boolean; jobs: JobSummary[] }>(
    node,
    'jobs/list',
    {},
    settings,
    10_000,
    signal
  );
}

export function cancelJob(node: ServerNodeId, settings: AgentSettings, id: string) {
  return postAgent<{ ok: boolean }>(node, 'jobs/cancel', { id }, settings, 10_000);
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

type Listener = () => void;

interface Entry {
  snap: JobSnapshot;
  settings: AgentSettings;
  watchers: number;
  looping: boolean;
  waiters: ((snap: JobSnapshot) => void)[];
}

const entries = new Map<string, Entry>();
const listeners = new Set<Listener>();
let appActive = AppState.currentState === 'active';

AppState.addEventListener('change', (s: AppStateStatus) => {
  const wasActive = appActive;
  appActive = s === 'active';
  if (appActive && !wasActive) {
    for (const key of entries.keys()) ensureLoop(key);
  }
});

export function jobKey(node: ServerNodeId, id: string): string {
  return `${node}:${id}`;
}

let storeVersion = 0;

function emit() {
  storeVersion += 1;
  for (const l of listeners) l();
}

/** Changes on every store update (for useSyncExternalStore). */
export function getJobsVersion(): number {
  return storeVersion;
}

export function subscribeJobs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getJob(node: ServerNodeId, id: string): JobSnapshot | null {
  return entries.get(jobKey(node, id))?.snap ?? null;
}

function blankSnapshot(node: ServerNodeId, summary: Partial<JobSummary> & { id: string }): JobSnapshot {
  return {
    node,
    id: summary.id,
    label: summary.label ?? summary.id,
    command: summary.command ?? '',
    status: summary.status ?? 'running',
    startedAt: summary.startedAt ?? Math.floor(Date.now() / 1000),
    endedAt: summary.endedAt ?? null,
    elapsedMs: summary.elapsedMs ?? 0,
    reason: summary.reason ?? null,
    log: '',
    offset: 0,
    droppedChars: 0,
    exitCode: null,
    result: null,
    pollError: null,
    polledAt: Date.now(),
  };
}

/** Registers a job (newly started or picked from the recent list) without polling it yet. */
export function trackJob(
  node: ServerNodeId,
  settings: AgentSettings,
  summary: Partial<JobSummary> & { id: string }
): JobSnapshot {
  const key = jobKey(node, summary.id);
  const existing = entries.get(key);
  if (existing) {
    existing.settings = settings;
    return existing.snap;
  }
  const entry: Entry = {
    // A finished job picked from the list still needs one poll to fetch its log.
    snap: { ...blankSnapshot(node, summary), status: 'running' },
    settings,
    watchers: 0,
    looping: false,
    waiters: [],
  };
  entries.set(key, entry);
  emit();
  return entry.snap;
}

/** Resolves when the job reaches a terminal status (whichever screen does the polling). */
export function waitForJob(node: ServerNodeId, id: string): Promise<JobSnapshot> {
  const entry = entries.get(jobKey(node, id));
  if (!entry) return Promise.reject(new Error('Tarefa não registrada'));
  if (isTerminal(entry.snap.status)) return Promise.resolve(entry.snap);
  return new Promise((resolve) => entry.waiters.push(resolve));
}

/** Starts polling while at least one watcher exists; returns the unwatch function. */
export function watchJob(node: ServerNodeId, id: string): () => void {
  const key = jobKey(node, id);
  const entry = entries.get(key);
  if (!entry) return () => {};
  entry.watchers += 1;
  ensureLoop(key);
  return () => {
    entry.watchers = Math.max(0, entry.watchers - 1);
  };
}

function update(entry: Entry, patch: Partial<JobSnapshot>) {
  entry.snap = { ...entry.snap, ...patch };
  emit();
  if (isTerminal(entry.snap.status) && entry.waiters.length) {
    const waiters = entry.waiters.splice(0);
    for (const w of waiters) w(entry.snap);
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function pollOnce(entry: Entry): Promise<void> {
  const { node, id, offset } = entry.snap;
  try {
    const res = await postAgent<JobStatusResponse>(
      node,
      'jobs/status',
      { id, offset },
      entry.settings,
      12_000
    );
    let log = entry.snap.log + (res.log || '');
    let dropped = entry.snap.droppedChars;
    if (log.length > MAX_LOG_CHARS) {
      const cut = log.length - MAX_LOG_CHARS;
      log = log.slice(cut);
      dropped += cut;
    }
    update(entry, {
      label: res.label || entry.snap.label,
      command: res.command || entry.snap.command,
      status: res.status,
      startedAt: res.startedAt || entry.snap.startedAt,
      endedAt: res.endedAt ?? null,
      elapsedMs: res.elapsedMs ?? entry.snap.elapsedMs,
      reason: res.reason ?? null,
      exitCode: res.exitCode ?? null,
      result: res.result ?? null,
      log,
      droppedChars: dropped,
      offset: typeof res.offset === 'number' ? res.offset : offset,
      pollError: null,
      polledAt: Date.now(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Falha ao consultar a tarefa';
    if (/not found|unknown job|no such job/i.test(msg)) {
      update(entry, {
        status: 'failed',
        reason: 'Tarefa não encontrada no agente (ele pode ter sido reiniciado)',
        pollError: null,
      });
      return;
    }
    update(entry, { pollError: msg });
    throw err;
  }
}

async function runLoop(key: string) {
  const entry = entries.get(key);
  if (!entry || entry.looping) return;
  entry.looping = true;
  try {
    while (entry.watchers > 0 && appActive && !isTerminal(entry.snap.status)) {
      let wait = POLL_MS;
      try {
        await pollOnce(entry);
      } catch {
        wait = ERROR_BACKOFF_MS;
      }
      if (isTerminal(entry.snap.status)) break;
      await sleep(wait);
    }
  } finally {
    entry.looping = false;
  }
}

function ensureLoop(key: string) {
  const entry = entries.get(key);
  if (!entry || entry.looping || entry.watchers === 0 || !appActive) return;
  if (isTerminal(entry.snap.status)) return;
  runLoop(key);
}

// ---------------------------------------------------------------------------
// Helpers for callers
// ---------------------------------------------------------------------------

/** Last `n` non-empty lines of a log (for error messages). */
export function logTail(log: string, n = 4): string {
  return log
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(-n)
    .join('\n');
}

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  running: 'Em execução',
  succeeded: 'Concluído',
  failed: 'Falhou',
  timeout: 'Tempo esgotado',
  cancelled: 'Cancelado',
};

/** Short human summary of a finished job. */
export function describeJobOutcome(job: JobSnapshot): string {
  if (job.status === 'succeeded') {
    const r = job.result || {};
    const parts: string[] = ['Concluído'];
    const freed = Number(r.freedMB);
    if (Number.isFinite(freed) && freed > 0) {
      parts.push(freed >= 1024 ? `${(freed / 1024).toFixed(2)} GB liberados` : `${Math.round(freed)} MB liberados`);
    }
    if (typeof r.version === 'string' && r.version) parts.push(`versão ${r.version}`);
    return parts.join(' · ');
  }
  const base = job.reason || JOB_STATUS_LABEL[job.status];
  return job.exitCode != null && job.status === 'failed' ? `${base} (código ${job.exitCode})` : base;
}

/** Maps a finished job into the legacy ActionResponse shape used by runWithSudo & co. */
export function jobToActionResponse(job: JobSnapshot): {
  ok: boolean;
  auth?: boolean;
  output?: string;
  error?: string;
  version?: string;
  freedMB?: number;
} {
  const r = (job.result || {}) as Record<string, unknown>;
  const ok = job.status === 'succeeded';
  const tail = logTail(job.log, 3);
  const failText = [describeJobOutcome(job), tail].filter(Boolean).join('\n');
  return {
    ok,
    auth: r.auth === false ? false : undefined,
    output: ok ? describeJobOutcome(job) : failText,
    error: ok ? undefined : failText,
    version: typeof r.version === 'string' ? r.version : undefined,
    freedMB: typeof r.freedMB === 'number' ? r.freedMB : undefined,
  };
}
