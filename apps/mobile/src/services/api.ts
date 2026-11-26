import { ENTERTAINMENT_DEFAULTS } from '../theme/theme';
import {
  AgentSettings,
  HealthResponse,
  LanDeviceActionKind,
  LanDeviceActionResponse,
  LanDeviceDeleteResponse,
  LanDeviceInput,
  LanDeviceSaveResponse,
  LanDevicesResponse,
  LanWakeResponse,
  Ps4ActionKind,
  Ps4ActionResponse,
  Ps4FsOp,
  Ps4FsResponse,
  Ps4StatusResponse,
  ServerNodeId,
  ShellResponse,
  TvActionKind,
  TvActionResponse,
  TvBrand,
  TvNodeId,
  TvStatusResponse,
} from '../types/homelab';

const RPI_FALLBACK_URLS = (process.env.EXPO_PUBLIC_RPI_FALLBACK_URLS || '')
  .split(',')
  .map((url: string) => url.trim().replace(/\/+$/, ''))
  .filter(Boolean);

let preferredRpiUrl: string | null = null;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function buildHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    headers['X-Homelab-Token'] = token;
  }
  return headers;
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ data: T; latencyMs: number }> {
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('Configure o endereço do agente em Ajustes.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // Optional caller signal (e.g. screen unmount) cancels the request too.
  const external = init.signal;
  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onExternalAbort);
  }
  const start = nowMs();
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const latencyMs = Math.max(1, Math.round(nowMs() - start));
    const text = await res.text();
    let parsed: unknown = {};
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { error: text.slice(0, 240) };
      }
    }
    if (!res.ok) {
      const msg =
        (parsed as { error?: string; detail?: string; message?: string })?.error ||
        (parsed as { detail?: string })?.detail ||
        (parsed as { message?: string })?.message ||
        `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return { data: parsed as T, latencyMs };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (external?.aborted) throw err;
      throw new Error(`Tempo esgotado (${Math.round(timeoutMs / 1000)}s)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', onExternalAbort);
  }
}

const proxyUntil: Partial<Record<ServerNodeId, number>> = {};

export function resetProxyHint(): void {
  proxyUntil.homelab = 0;
  proxyUntil.rpi = 0;
  preferredRpiUrl = null;
}

export function getNodeBaseUrl(node: ServerNodeId, settings: AgentSettings): string {
  const url =
    node === 'homelab' ? settings.homelabUrl : node === 'rpi' ? settings.rpiUrl : settings.macUrl;
  return (url || '').replace(/\/+$/, '');
}

export function getRpiCandidateUrls(settings: AgentSettings): string[] {
  const primary = (settings.rpiUrl || '').trim().replace(/\/+$/, '');
  const list: string[] = [];
  const pushUnique = (u?: string | null) => {
    const clean = (u || '').trim().replace(/\/+$/, '');
    if (clean && !list.includes(clean)) list.push(clean);
  };
  if (preferredRpiUrl && (preferredRpiUrl === primary || RPI_FALLBACK_URLS.includes(preferredRpiUrl))) {
    pushUnique(preferredRpiUrl);
  }
  pushUnique(primary);
  for (const fb of RPI_FALLBACK_URLS) {
    pushUnique(fb);
  }
  return list;
}

async function fetchRpiAcrossCandidates<T>(
  path: string,
  init: RequestInit,
  settings: AgentSettings,
  timeoutMs: number
): Promise<{ data: T; latencyMs: number; baseUrl: string }> {
  const candidates = getRpiCandidateUrls(settings);
  let lastErr: unknown = new Error('Nenhuma URL do Raspberry Pi configurada');
  for (let i = 0; i < candidates.length; i += 1) {
    const base = candidates[i];
    // For multi-candidate probing, cap earlier attempts on quick endpoints so fallback triggers promptly
    const attemptTimeout =
      candidates.length > 1 && i < candidates.length - 1
        ? Math.min(timeoutMs, path.includes('/health') ? 3200 : timeoutMs)
        : timeoutMs;
    try {
      const res = await fetchJsonWithTimeout<T>(`${base}${path}`, init, attemptTimeout);
      preferredRpiUrl = base;
      return { ...res, baseUrl: base };
    } catch (err) {
      lastErr = err;
      if (preferredRpiUrl === base) {
        preferredRpiUrl = null;
      }
    }
  }
  throw lastErr;
}

export function getNodeHostIp(node: ServerNodeId, settings: AgentSettings): string {
  const raw = getNodeBaseUrl(node, settings);
  try {
    return new URL(raw).hostname;
  } catch {
    return raw.replace(/^https?:\/\//, '').split(':')[0] || '';
  }
}

export async function checkNodeHealth(
  node: ServerNodeId,
  settings: AgentSettings,
  timeoutMs = 4500
): Promise<HealthResponse> {
  const headers = buildHeaders(settings.token);
  const directBase = getNodeBaseUrl(node, settings);

  if (node === 'mac') {
    const { data, latencyMs } = await fetchJsonWithTimeout<HealthResponse>(
      `${directBase}/api/v1/health`,
      { method: 'GET', headers },
      timeoutMs
    );
    return { ...data, latencyMs, viaProxy: false };
  }

  // Linux nodes (Home Lab / Raspberry Pi): try direct (with RPi URL fallbacks), then fallback to Mac mini proxy
  try {
    const { data, latencyMs } =
      node === 'rpi'
        ? await fetchRpiAcrossCandidates<HealthResponse>(
            '/api/v1/health',
            { method: 'GET', headers },
            settings,
            timeoutMs
          )
        : await fetchJsonWithTimeout<HealthResponse>(
            `${directBase}/api/v1/health`,
            { method: 'GET', headers },
            timeoutMs
          );
    proxyUntil[node] = 0;
    return { ...data, latencyMs, viaProxy: false };
  } catch (directErr) {
    const macBase = settings.macUrl.replace(/\/+$/, '');
    if (!macBase) throw directErr;
    // Rust agent ≥2.0 has a cheap `ssh hostname` check; older agents only have the full probe.
    let proxied: { data: { hostname?: string }; latencyMs: number };
    try {
      proxied = await fetchJsonWithTimeout<{ hostname?: string }>(
        `${macBase}/api/v1/proxy/${node}/health`,
        { method: 'GET', headers },
        timeoutMs + 2500
      );
    } catch {
      proxied = await fetchJsonWithTimeout<{ hostname?: string }>(
        `${macBase}/api/v1/proxy/${node}/cmd/probe`,
        { method: 'POST', headers, body: '{}' },
        timeoutMs + 2500
      );
    }
    const { data, latencyMs } = proxied;
    proxyUntil[node] = Date.now() + 30_000;
    return {
      ok: true,
      hostname: data.hostname || node,
      platform: 'linux',
      version: 'proxy',
      latencyMs,
      viaProxy: true,
    };
  }
}

export async function runAgentCommand<T>(
  node: ServerNodeId,
  command: string,
  params: Record<string, unknown>,
  settings: AgentSettings,
  timeoutMs = 20000
): Promise<{ data: T; latencyMs: number; viaProxy: boolean }> {
  const headers = buildHeaders(settings.token);
  const body = JSON.stringify(params || {});
  const directBase = getNodeBaseUrl(node, settings);

  if (node === 'mac') {
    const { data, latencyMs } = await fetchJsonWithTimeout<T>(
      `${directBase}/api/v1/cmd/${encodeURIComponent(command)}`,
      { method: 'POST', headers, body },
      timeoutMs
    );
    return { data, latencyMs, viaProxy: false };
  }

  const macBase = settings.macUrl.replace(/\/+$/, '');
  const preferProxy = Date.now() < (proxyUntil[node] || 0) && Boolean(macBase);

  if (preferProxy) {
    try {
      const { data, latencyMs } = await fetchJsonWithTimeout<T>(
        `${macBase}/api/v1/proxy/${node}/cmd/${encodeURIComponent(command)}`,
        { method: 'POST', headers, body },
        timeoutMs
      );
      return { data, latencyMs, viaProxy: true };
    } catch {
      proxyUntil[node] = 0;
    }
  }

  try {
    const directTimeout = macBase ? Math.min(timeoutMs, 5500) : timeoutMs;
    const effectiveTimeout = command === 'probe' ? directTimeout : timeoutMs;
    const { data, latencyMs } =
      node === 'rpi'
        ? await fetchRpiAcrossCandidates<T>(
            `/api/v1/cmd/${encodeURIComponent(command)}`,
            { method: 'POST', headers, body },
            settings,
            effectiveTimeout
          )
        : await fetchJsonWithTimeout<T>(
            `${directBase}/api/v1/cmd/${encodeURIComponent(command)}`,
            { method: 'POST', headers, body },
            effectiveTimeout
          );
    proxyUntil[node] = 0;
    return { data, latencyMs, viaProxy: false };
  } catch (directErr) {
    if (!macBase) throw directErr;
    const { data, latencyMs } = await fetchJsonWithTimeout<T>(
      `${macBase}/api/v1/proxy/${node}/cmd/${encodeURIComponent(command)}`,
      { method: 'POST', headers, body },
      timeoutMs
    );
    proxyUntil[node] = Date.now() + 30_000;
    return { data, latencyMs, viaProxy: true };
  }
}

export async function runAgentShell(
  node: ServerNodeId,
  command: string,
  settings: AgentSettings,
  options?: { cwd?: string; timeout?: number }
): Promise<{ data: ShellResponse; latencyMs: number; viaProxy: boolean }> {
  const headers = buildHeaders(settings.token);
  const body = JSON.stringify({
    command,
    cwd: options?.cwd,
    timeout: options?.timeout ?? 30,
  });
  const timeoutMs = ((options?.timeout ?? 30) + 5) * 1000;

  if (node === 'rpi') {
    const { data, latencyMs } = await fetchRpiAcrossCandidates<ShellResponse>(
      '/api/v1/shell',
      { method: 'POST', headers, body },
      settings,
      timeoutMs
    );
    return { data, latencyMs, viaProxy: false };
  }

  const directBase = getNodeBaseUrl(node, settings);
  const { data, latencyMs } = await fetchJsonWithTimeout<ShellResponse>(
    `${directBase}/api/v1/shell`,
    { method: 'POST', headers, body },
    timeoutMs
  );
  return { data, latencyMs, viaProxy: false };
}

/**
 * Always sends a command to the Raspberry Pi, regardless of the currently
 * selected node in the UI, with automatic URL fallback (MagicDNS → Tailscale IP → LAN IP).
 */
export async function callRpiCommand<T>(
  command: string,
  params: Record<string, unknown>,
  settings: AgentSettings,
  timeoutMs = 25000
): Promise<{ data: T; latencyMs: number; viaProxy: boolean }> {
  return runAgentCommand<T>('rpi', command, params, settings, timeoutMs);
}

export async function fetchLanDevices(
  settings: AgentSettings,
  options?: { scan?: boolean }
): Promise<LanDevicesResponse> {
  const scan = options?.scan ?? true;
  const res = await callRpiCommand<LanDevicesResponse>(
    'lan-devices',
    { scan },
    settings,
    scan ? 35_000 : 15_000
  );
  return res.data;
}

export async function wakeLanDevice(
  target: {
    deviceId?: string;
    mac?: string;
    macs?: string[];
    broadcast?: string;
    wait?: boolean;
    waitTimeout?: number;
  },
  settings: AgentSettings
): Promise<LanWakeResponse> {
  const timeoutMs = target.wait ? ((target.waitTimeout ?? 45) + 15) * 1000 : 15_000;
  const res = await callRpiCommand<LanWakeResponse>('lan-wake', target, settings, timeoutMs);
  return res.data;
}

export async function saveLanDevice(
  device: LanDeviceInput,
  settings: AgentSettings
): Promise<LanDeviceSaveResponse> {
  const res = await callRpiCommand<LanDeviceSaveResponse>(
    'lan-device-save',
    { device },
    settings,
    15_000
  );
  return res.data;
}

export async function deleteLanDevice(
  target: { deviceId?: string; id?: string; mac?: string },
  settings: AgentSettings
): Promise<LanDeviceDeleteResponse> {
  const res = await callRpiCommand<LanDeviceDeleteResponse>(
    'lan-device-delete',
    target,
    settings,
    15_000
  );
  return res.data;
}

export async function runLanDeviceAction(
  payload: {
    deviceId?: string;
    ip?: string;
    mac?: string;
    action: LanDeviceActionKind;
    username?: string;
    password?: string;
  },
  settings: AgentSettings
): Promise<LanDeviceActionResponse> {
  const timeoutMs =
    payload.action === 'unlock-filevault'
      ? 45_000
      : payload.action === 'wake'
        ? 30_000
        : 20_000;
  const res = await callRpiCommand<LanDeviceActionResponse>(
    'lan-device-action',
    payload,
    settings,
    timeoutMs
  );
  return res.data;
}

// ---- PS4 (OrbisOS / GoldHEN via Raspberry Pi) ----

export async function fetchPs4Status(
  settings: AgentSettings,
  target?: { ip?: string; mac?: string }
): Promise<Ps4StatusResponse> {
  const res = await callRpiCommand<Ps4StatusResponse>(
    'ps4-status',
    {
      ip: target?.ip || ENTERTAINMENT_DEFAULTS.ps4.ip,
      mac: target?.mac || ENTERTAINMENT_DEFAULTS.ps4.mac,
    },
    settings,
    15_000
  );
  return res.data;
}

export async function runPs4Fs(
  payload: {
    ip?: string;
    op: Ps4FsOp;
    path: string;
    content?: string;
    dest?: string;
  },
  settings: AgentSettings
): Promise<Ps4FsResponse> {
  const res = await callRpiCommand<Ps4FsResponse>(
    'ps4-fs',
    {
      ip: payload.ip || ENTERTAINMENT_DEFAULTS.ps4.ip,
      op: payload.op,
      path: payload.path,
      ...(payload.content !== undefined ? { content: payload.content } : {}),
      ...(payload.dest !== undefined ? { dest: payload.dest } : {}),
    },
    settings,
    20_000
  );
  return res.data;
}

export async function runPs4Action(
  payload: {
    ip?: string;
    action: Ps4ActionKind;
    seconds?: number;
    payloadBase64?: string;
  },
  settings: AgentSettings
): Promise<Ps4ActionResponse> {
  const res = await callRpiCommand<Ps4ActionResponse>(
    'ps4-action',
    {
      ip: payload.ip || ENTERTAINMENT_DEFAULTS.ps4.ip,
      action: payload.action,
      ...(payload.seconds !== undefined ? { seconds: payload.seconds } : {}),
      ...(payload.payloadBase64 !== undefined ? { payloadBase64: payload.payloadBase64 } : {}),
    },
    settings,
    20_000
  );
  return res.data;
}

// ---- Smart TVs (Samsung Tizen & LG webOS via Raspberry Pi) ----

export async function fetchTvStatus(
  target: TvNodeId | { deviceId: string; ip: string; brand: TvBrand; mac: string },
  settings: AgentSettings
): Promise<TvStatusResponse> {
  const params =
    typeof target === 'string'
      ? {
          deviceId: ENTERTAINMENT_DEFAULTS[target].deviceId,
          ip: ENTERTAINMENT_DEFAULTS[target].ip,
          brand: ENTERTAINMENT_DEFAULTS[target].brand,
          mac: ENTERTAINMENT_DEFAULTS[target].mac,
        }
      : target;
  const res = await callRpiCommand<TvStatusResponse>('tv-status', params, settings, 15_000);
  return res.data;
}

export async function runTvAction(
  payload: {
    deviceId: TvNodeId | string;
    ip?: string;
    brand?: TvBrand;
    mac?: string;
    action: TvActionKind;
    key?: string;
    appId?: string;
    inputId?: string;
    message?: string;
    timeout?: number;
  },
  settings: AgentSettings
): Promise<TvActionResponse> {
  const defaults =
    payload.deviceId === 'tv' || payload.deviceId === 'lg-tv'
      ? ENTERTAINMENT_DEFAULTS[payload.deviceId]
      : null;
  const timeoutMs = payload.action === 'pair' ? 35_000 : payload.action === 'wake' ? 20_000 : 15_000;
  const res = await callRpiCommand<TvActionResponse>(
    'tv-action',
    {
      deviceId: payload.deviceId,
      ip: payload.ip || defaults?.ip,
      brand: payload.brand || defaults?.brand,
      mac: payload.mac || defaults?.mac,
      action: payload.action,
      ...(payload.key !== undefined ? { key: payload.key } : {}),
      ...(payload.appId !== undefined ? { appId: payload.appId } : {}),
      ...(payload.inputId !== undefined ? { inputId: payload.inputId } : {}),
      ...(payload.message !== undefined ? { message: payload.message } : {}),
      ...(payload.timeout !== undefined ? { timeout: payload.timeout } : {}),
    },
    settings,
    timeoutMs
  );
  return res.data;
}
