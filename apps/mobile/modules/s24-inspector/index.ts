import { requireOptionalNativeModule } from 'expo-modules-core';
import type { S24Interface } from '../../src/types/homelab';

export interface NativeSystemMetricsResult {
  totalMemMB: number;
  availMemMB: number;
  usedMemMB: number;
  lowMemory: boolean;
  swapTotalMB: number;
  swapFreeMB: number;
  cachedMB: number;
  buffersMB: number;
  storageTotalGB: number;
  storageUsedGB: number;
  storageAvailGB: number;
  uptimeSeconds: number;
  cpuCores: number;
  abis: string[];
  hardware: string;
  socModel: string;
  board: string;
  model: string;
  brand: string;
  androidVersion: string;
  sdkInt: number;
  thermalStatus: string;
  batteryLevel: number;
  batteryTempC: number;
  batteryVoltageMv: number;
  batteryHealth: string;
  batteryCharging: boolean;
  batteryPlugged: string;
  batteryTech: string;
  interfaces: S24Interface[];
  screenWidthPx: number;
  screenHeightPx: number;
  densityDpi: number;
  appCacheMB: number;
}

export interface ClearCacheResult {
  ok: boolean;
  freedMB: number;
}

export interface NativeAppStorageItem {
  label: string;
  packageName: string;
  isSystem: boolean;
  isUpdatedSystem: boolean;
  enabled: boolean;
  /** APK + code size. */
  appBytes: number;
  /** Private data, excluding cache. */
  dataBytes: number;
  cacheBytes: number;
  totalBytes: number;
  statsAvailable: boolean;
  /** Last foreground use (unix seconds), null when the system has no record. */
  lastUsed: number | null;
}

export interface NativeAppStorageResult {
  hasUsageAccess: boolean;
  apps: NativeAppStorageItem[];
  deviceTotalBytes: number;
  deviceFreeBytes: number;
  elapsedMs: number;
}

interface S24InspectorNativeModule {
  getSystemMetrics(): Promise<NativeSystemMetricsResult>;
  clearAppCache(): Promise<ClearCacheResult>;
  hasUsageAccess(): Promise<boolean>;
  openUsageAccessSettings(): Promise<boolean>;
  getAppStorageStats(): Promise<NativeAppStorageResult>;
  openAppDetails(packageName: string): Promise<boolean>;
  requestUninstall(packageName: string): Promise<boolean>;
}

const NativeS24Inspector = requireOptionalNativeModule<S24InspectorNativeModule>('S24Inspector');

export function isS24InspectorAvailable(): boolean {
  return NativeS24Inspector != null;
}

export async function getNativeSystemMetrics(): Promise<NativeSystemMetricsResult | null> {
  if (!NativeS24Inspector) return null;
  try {
    return await NativeS24Inspector.getSystemMetrics();
  } catch {
    return null;
  }
}

export async function clearNativeAppCache(): Promise<ClearCacheResult> {
  if (!NativeS24Inspector) {
    return { ok: false, freedMB: 0 };
  }
  try {
    return await NativeS24Inspector.clearAppCache();
  } catch {
    return { ok: false, freedMB: 0 };
  }
}

function hasMethod(name: keyof S24InspectorNativeModule): boolean {
  return NativeS24Inspector != null && typeof NativeS24Inspector[name] === 'function';
}

/** True when the installed native build includes the per-app storage methods. */
export function isAppStorageAvailable(): boolean {
  return hasMethod('getAppStorageStats');
}

export async function hasUsageAccess(): Promise<boolean> {
  if (!NativeS24Inspector || !hasMethod('hasUsageAccess')) return false;
  try {
    return await NativeS24Inspector.hasUsageAccess();
  } catch {
    return false;
  }
}

export async function openUsageAccessSettings(): Promise<boolean> {
  if (!NativeS24Inspector || !hasMethod('openUsageAccessSettings')) return false;
  return NativeS24Inspector.openUsageAccessSettings();
}

export async function getAppStorageStats(): Promise<NativeAppStorageResult> {
  if (!NativeS24Inspector || !hasMethod('getAppStorageStats')) {
    throw new Error('Módulo nativo indisponível nesta build');
  }
  return NativeS24Inspector.getAppStorageStats();
}

export async function openAppDetails(packageName: string): Promise<boolean> {
  if (!NativeS24Inspector || !hasMethod('openAppDetails')) return false;
  return NativeS24Inspector.openAppDetails(packageName);
}

export async function requestUninstall(packageName: string): Promise<boolean> {
  if (!NativeS24Inspector || !hasMethod('requestUninstall')) return false;
  return NativeS24Inspector.requestUninstall(packageName);
}
