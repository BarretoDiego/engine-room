/**
 * Deep cleaning of this phone through the Mac mini's adb (Mac agent ≥ 2.2).
 * Contract: apps/homelab-agent/API-DEEP-ANALYSIS.md, "Android via adb".
 */
import { AgentSettings } from '../types/homelab';
import { checkDeepAnalysisSupport, isVersionAtLeast, postAgent } from './deepAnalysis';

export const ANDROID_BRIDGE_MIN_VERSION = '2.2.0';
const THIS_PHONE_SERIAL = 'RQCY404Q2QH';
const THIS_PHONE_MODEL = 'SM-S926B';

export interface AdbDevice {
  serial: string;
  /** "device" when usable; "unauthorized" / "offline" otherwise. */
  state: string;
  model: string;
  transport: 'usb' | 'tcp' | string;
  dataTotalBytes: number;
  dataFreeBytes: number;
}

export type BridgeState =
  | { state: 'checking' }
  | { state: 'old'; version: string | null }
  | { state: 'unreachable'; message: string }
  /** Mac reachable but this phone is not usable over adb (`device` holds a non-ready entry, if any). */
  | { state: 'absent'; device: AdbDevice | null }
  | { state: 'ready'; device: AdbDevice };

function normalizeModel(model: string): string {
  return (model || '').toUpperCase().replace(/_/g, '-');
}

export function isThisPhone(d: AdbDevice): boolean {
  // Over Wi-Fi the serial becomes "ip:5555", so the model is the stable match.
  return d.serial === THIS_PHONE_SERIAL || normalizeModel(d.model) === THIS_PHONE_MODEL;
}

export async function findThisPhone(settings: AgentSettings): Promise<BridgeState> {
  try {
    const support = await checkDeepAnalysisSupport('mac', settings);
    if (!isVersionAtLeast(support.version, ANDROID_BRIDGE_MIN_VERSION)) {
      return { state: 'old', version: support.version };
    }
    const res = await postAgent<{ ok: boolean; devices: AdbDevice[]; unsupported?: boolean; error?: string }>(
      'mac',
      'android/devices',
      {},
      settings,
      20_000
    );
    if (res.unsupported) {
      return { state: 'unreachable', message: res.error || 'adb indisponível no Mac mini' };
    }
    const mine = (res.devices || []).filter(isThisPhone);
    // Prefer a usable entry; USB over TCP when both exist.
    const ready = mine
      .filter((d) => d.state === 'device')
      .sort((a, b) => (a.transport === 'usb' ? -1 : 0) - (b.transport === 'usb' ? -1 : 0))[0];
    if (ready) return { state: 'ready', device: ready };
    return { state: 'absent', device: mine[0] ?? null };
  } catch (err) {
    return {
      state: 'unreachable',
      message: err instanceof Error ? err.message : 'Mac mini inacessível',
    };
  }
}

export function trimCaches(settings: AgentSettings, serial: string) {
  return postAgent<{ ok: boolean; freedBytes: number; freeBefore: number; freeAfter: number }>(
    'mac',
    'android/trim-caches',
    { serial },
    settings,
    // ~45 s on the S24 in practice.
    240_000
  );
}

/**
 * Empties only the app's external cache (/sdcard/Android/data/<pkg>/cache):
 * `pm clear --cache-only` hangs on Samsung Android 17, so internal caches are only
 * cleared by trimCaches.
 */
export function clearAppCacheViaAdb(settings: AgentSettings, serial: string, pkg: string) {
  return postAgent<{ ok: boolean; freedBytes: number; scope?: string; note?: string }>(
    'mac',
    'android/clear-app-cache',
    { serial, package: pkg },
    settings,
    60_000
  );
}

export function enableAdbWifi(settings: AgentSettings, serial: string) {
  return postAgent<{ ok: boolean; address?: string }>(
    'mac',
    'android/enable-wifi',
    { serial },
    settings,
    45_000
  );
}
