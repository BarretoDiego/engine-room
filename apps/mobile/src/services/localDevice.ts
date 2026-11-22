import { Dimensions, Linking, PixelRatio, Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Battery from 'expo-battery';
import * as Brightness from 'expo-brightness';
import * as Device from 'expo-device';
import { Directory, File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Network from 'expo-network';
import {
  clearNativeAppCache,
  getNativeSystemMetrics,
} from '../../modules/s24-inspector';
import {
  AgentSettings,
  FileEntry,
  HardwareResponse,
  LsResponse,
  MemoryResponse,
  ProbeResponse,
  S24Interface,
  S24NativeMetrics,
} from '../types/homelab';
import { checkNodeHealth } from './api';

export async function getS24Metrics(): Promise<S24NativeMetrics> {
  const native = await getNativeSystemMetrics();
  if (native) {
    return {
      ...native,
      nativeAvailable: true,
    };
  }

  // Fallback using Expo JS modules if running without the native module (e.g. Expo Go)
  const [batteryLevelRaw, batteryState, ip, uptimeMs] = await Promise.all([
    Battery.getBatteryLevelAsync().catch(() => -1),
    Battery.getBatteryStateAsync().catch(() => Battery.BatteryState.UNKNOWN),
    Network.getIpAddressAsync().catch(() => ''),
    Device.getUptimeAsync().catch(() => 0),
  ]);

  const totalMemMB = Device.totalMemory ? Device.totalMemory / (1024 * 1024) : 12288;
  const totalDiskBytes = Paths.totalDiskSpace || 0;
  const availDiskBytes = Paths.availableDiskSpace || 0;
  const storageTotalGB = totalDiskBytes / (1024 * 1024 * 1024);
  const storageAvailGB = availDiskBytes / (1024 * 1024 * 1024);
  const storageUsedGB = Math.max(0, storageTotalGB - storageAvailGB);
  const win = Dimensions.get('window');
  const scale = PixelRatio.get();

  const interfaces: S24Interface[] = [];
  if (ip) {
    interfaces.push({
      name: ip.startsWith('100.') ? 'tun0' : 'wlan0',
      ip,
      isTailscale: ip.startsWith('100.'),
    });
  }

  const charging =
    batteryState === Battery.BatteryState.CHARGING ||
    batteryState === Battery.BatteryState.FULL;

  return {
    totalMemMB,
    availMemMB: totalMemMB * 0.42,
    usedMemMB: totalMemMB * 0.58,
    lowMemory: false,
    swapTotalMB: 0,
    swapFreeMB: 0,
    cachedMB: 0,
    buffersMB: 0,
    storageTotalGB,
    storageUsedGB,
    storageAvailGB,
    uptimeSeconds: uptimeMs / 1000,
    cpuCores: 8,
    abis: Device.supportedCpuArchitectures || ['arm64-v8a'],
    hardware: Device.designName || 's5e9945',
    socModel: Device.designName || 'Exynos / Snapdragon',
    board: Device.productName || 'SM-S926B',
    model: Device.modelName || 'Galaxy S24',
    brand: Device.brand || 'samsung',
    androidVersion: Device.osVersion || '14',
    sdkInt: Device.platformApiLevel || 34,
    thermalStatus: 'none',
    batteryLevel: batteryLevelRaw >= 0 ? Math.round(batteryLevelRaw * 100) : -1,
    batteryTempC: 0,
    batteryVoltageMv: 0,
    batteryHealth: 'good',
    batteryCharging: charging,
    batteryPlugged: charging ? 'Carregando' : 'Bateria',
    batteryTech: 'Li-ion',
    interfaces,
    screenWidthPx: Math.round(win.width * scale),
    screenHeightPx: Math.round(win.height * scale),
    densityDpi: Math.round(scale * 160),
    appCacheMB: 0,
    nativeAvailable: false,
  };
}

export async function getS24NetworkInfo(): Promise<{
  type: string;
  isConnected: boolean;
  isInternetReachable: boolean;
  ip: string;
}> {
  const [state, ip] = await Promise.all([
    Network.getNetworkStateAsync().catch(() => ({
      type: Network.NetworkStateType.UNKNOWN,
      isConnected: false,
      isInternetReachable: false,
    })),
    Network.getIpAddressAsync().catch(() => ''),
  ]);
  return {
    type: String(state.type || 'UNKNOWN'),
    isConnected: Boolean(state.isConnected),
    isInternetReachable: Boolean(state.isInternetReachable),
    ip: ip || '',
  };
}

export async function buildS24Probe(metrics?: S24NativeMetrics): Promise<ProbeResponse> {
  const m = metrics || (await getS24Metrics());
  const [net, brightness] = await Promise.all([
    getS24NetworkInfo(),
    Brightness.getBrightnessAsync().catch(() => 0.5),
  ]);

  const tsIface = m.interfaces.find((i) => i.isTailscale);
  const wifiIface = m.interfaces.find((i) => !i.isTailscale && i.name.startsWith('wlan')) || m.interfaces.find((i) => !i.isTailscale);
  const memPct = m.totalMemMB > 0 ? (m.usedMemMB / m.totalMemMB) * 100 : 0;

  return {
    hostname: Device.deviceName || m.model || 'Galaxy S24',
    uptimeSeconds: m.uptimeSeconds,
    user: 'android',
    home: Paths.document.uri,
    metrics: {
      osName: `Android ${m.androidVersion} (API ${m.sdkInt})`,
      kernel: m.abis.join(', '),
      cpuModel: `${m.brand.toUpperCase()} ${m.socModel}`,
      cpuCores: m.cpuCores,
      cpuPercent: Math.min(100, Math.round(memPct * 0.65)),
      cpuTemp: m.batteryTempC > 0 ? m.batteryTempC : null,
      memTotalMB: m.totalMemMB,
      memUsedMB: m.usedMemMB,
      swapTotalMB: m.swapTotalMB,
      swapUsedMB: Math.max(0, m.swapTotalMB - m.swapFreeMB),
      disks: [
        {
          mount: '/data',
          totalGB: m.storageTotalGB,
          usedGB: m.storageUsedGB,
        },
      ],
      lanIP: wifiIface?.ip || net.ip || '',
      tailscaleIP: tsIface?.ip || '',
      batteryLevel: m.batteryLevel,
      batteryTempC: m.batteryTempC,
      batteryCharging: m.batteryCharging,
      batteryPlugged: m.batteryPlugged,
      batteryHealth: m.batteryHealth,
      batteryVoltageMv: m.batteryVoltageMv,
      thermalStatus: m.thermalStatus,
      networkType: net.type,
      brightness,
      appCacheMB: m.appCacheMB,
    },
  };
}

export function buildS24Memory(m: S24NativeMetrics): MemoryResponse {
  const totalKB = Math.round(m.totalMemMB * 1024);
  const availKB = Math.round(m.availMemMB * 1024);
  const cachedKB = Math.round(m.cachedMB * 1024);
  const buffersKB = Math.round(m.buffersMB * 1024);
  const freeKB = Math.max(0, availKB - cachedKB - buffersKB);
  const swapTotalKB = Math.round(m.swapTotalMB * 1024);
  const swapFreeKB = Math.round(m.swapFreeMB * 1024);
  const swapUsedMB = Math.max(0, m.swapTotalMB - m.swapFreeMB);

  return {
    meminfo: {
      MemTotal: totalKB,
      MemAvailable: availKB,
      MemFree: freeKB,
      Cached: cachedKB,
      Buffers: buffersKB,
      SwapTotal: swapTotalKB,
      SwapFree: swapFreeKB,
    },
    swaps:
      m.swapTotalMB > 0
        ? [
            {
              name: 'zram0',
              type: 'zram',
              sizeMB: m.swapTotalMB,
              usedMB: swapUsedMB,
            },
          ]
        : [],
    pressure: {},
    tunables: {
      lowMemoryFlag: m.lowMemory ? 'SIM (pressão)' : 'NÃO (saudável)',
      appCache: `${m.appCacheMB.toFixed(1)} MB`,
      nativeInspector: m.nativeAvailable ? 'S24Inspector Ativo' : 'Fallback JS',
    },
    processes: [
      {
        pid: 0,
        user: 'system',
        name: 'Sistema + Apps em RAM',
        rssMB: Math.max(0, m.usedMemMB - m.cachedMB - m.buffersMB),
        percent: m.totalMemMB > 0 ? ((m.usedMemMB / m.totalMemMB) * 100) : 0,
        command: 'Android ActivityManager · memória ativa do dispositivo',
      },
      ...(m.cachedMB > 0
        ? [
            {
              pid: 1,
              user: 'kernel',
              name: 'Page Cache (Kernel)',
              rssMB: m.cachedMB,
              percent: m.totalMemMB > 0 ? (m.cachedMB / m.totalMemMB) * 100 : 0,
              command: '/proc/meminfo · Cached',
            },
          ]
        : []),
      ...(m.appCacheMB > 0
        ? [
            {
              pid: 2,
              user: 'app',
              name: 'Home Lab App Cache',
              rssMB: m.appCacheMB,
              percent: m.totalMemMB > 0 ? (m.appCacheMB / m.totalMemMB) * 100 : 0,
              command: 'cacheDir + externalCacheDir (limpável)',
            },
          ]
        : []),
    ],
  };
}

export function buildS24Hardware(m: S24NativeMetrics): HardwareResponse {
  const screenDiagPx = `${m.screenWidthPx} × ${m.screenHeightPx} px`;
  const appVer = `${Application.nativeApplicationVersion || '1.0.0'} (${Application.nativeBuildVersion || '1'})`;
  return {
    summary: {
      vendor: m.brand.toUpperCase(),
      product: m.model,
      board: m.board,
      os: `Android ${m.androidVersion} (API ${m.sdkInt})`,
      kernel: m.abis.join(', '),
      hostname: Device.deviceName || m.model,
      cpu: m.socModel,
      cores: m.cpuCores,
      memoryGB: Number((m.totalMemMB / 1024).toFixed(1)),
      memoryType: 'LPDDR5X',
      storage: `${m.storageTotalGB.toFixed(0)} GB UFS`,
      disks: 1,
    },
    sensors: [
      {
        chip: 'Bateria',
        label: 'Temperatura',
        kind: 'temp',
        value: m.batteryTempC > 0 ? `${m.batteryTempC.toFixed(1)} °C` : '—',
        critical: 45,
      },
      {
        chip: 'Bateria',
        label: 'Tensão',
        kind: 'voltage',
        value: m.batteryVoltageMv > 0 ? `${(m.batteryVoltageMv / 1000).toFixed(2)} V` : '—',
      },
      {
        chip: 'PowerManager',
        label: 'Estado Térmico',
        kind: 'status',
        value: m.thermalStatus.toUpperCase(),
      },
      {
        chip: 'Bateria',
        label: 'Saúde',
        kind: 'status',
        value: m.batteryHealth.toUpperCase(),
      },
    ],
    sections: [
      {
        id: 'soc',
        title: 'Processador & Plataforma',
        summary: `${m.socModel} · ${m.cpuCores} núcleos`,
        groups: [
          {
            title: 'SoC & Arquitetura',
            subtitle: m.brand.toUpperCase(),
            rows: [
              ['Modelo', m.model],
              ['Fabricante / Marca', `${Device.manufacturer || m.brand} (${m.brand})`],
              ['SoC', m.socModel],
              ['Hardware / Placa', `${m.hardware} / ${m.board}`],
              ['Núcleos de CPU', String(m.cpuCores)],
              ['ABIs Suportadas', m.abis.join(', ')],
              ['Design / Produto', `${Device.designName || '—'} / ${Device.productName || '—'}`],
            ],
          },
        ],
      },
      {
        id: 'battery',
        title: 'Energia & Térmica',
        summary: `${Math.round(m.batteryLevel)}% · ${m.batteryTempC.toFixed(1)}°C`,
        groups: [
          {
            title: 'Bateria',
            subtitle: m.batteryTech,
            rows: [
              ['Carga', m.batteryLevel >= 0 ? `${Math.round(m.batteryLevel)}%` : '—'],
              ['Fonte', m.batteryCharging ? `Carregando (${m.batteryPlugged})` : m.batteryPlugged],
              ['Temperatura', m.batteryTempC > 0 ? `${m.batteryTempC.toFixed(1)} °C` : '—'],
              ['Tensão', m.batteryVoltageMv > 0 ? `${m.batteryVoltageMv} mV` : '—'],
              ['Saúde', m.batteryHealth],
              ['Estado Térmico', m.thermalStatus],
            ],
          },
        ],
      },
      {
        id: 'display',
        title: 'Tela & Sistema',
        summary: `${screenDiagPx} · ${m.densityDpi} dpi`,
        groups: [
          {
            title: 'Display',
            rows: [
              ['Resolução', screenDiagPx],
              ['Densidade', `${m.densityDpi} dpi (${PixelRatio.get().toFixed(2)}x)`],
            ],
          },
          {
            title: 'Sistema Operacional',
            rows: [
              ['Android', `${m.androidVersion} (SDK ${m.sdkInt})`],
              ['Build ID', Device.osBuildId || '—'],
              ['Home Lab App', appVer],
              ['Pacote', Application.applicationId || 'com.diego.homelab'],
            ],
          },
        ],
      },
      {
        id: 'storage',
        title: 'Memória & Armazenamento',
        summary: `${(m.totalMemMB / 1024).toFixed(1)} GB RAM · ${m.storageTotalGB.toFixed(0)} GB`,
        groups: [
          {
            title: 'RAM & ZRAM',
            rows: [
              ['RAM Total', `${(m.totalMemMB / 1024).toFixed(2)} GB`],
              ['RAM Usada', `${(m.usedMemMB / 1024).toFixed(2)} GB`],
              ['RAM Disponível', `${(m.availMemMB / 1024).toFixed(2)} GB`],
              ['ZRAM / Swap', m.swapTotalMB > 0 ? `${((m.swapTotalMB - m.swapFreeMB) / 1024).toFixed(2)} / ${(m.swapTotalMB / 1024).toFixed(2)} GB` : 'Indisponível'],
            ],
          },
          {
            title: 'Armazenamento Interno (/data)',
            rows: [
              ['Total', `${m.storageTotalGB.toFixed(1)} GB`],
              ['Usado', `${m.storageUsedGB.toFixed(1)} GB`],
              ['Livre', `${m.storageAvailGB.toFixed(1)} GB`],
              ['Cache deste App', `${m.appCacheMB.toFixed(2)} MB`],
            ],
          },
        ],
      },
    ],
  };
}

export interface MeshNodePing {
  online: boolean;
  latencyMs: number | null;
  viaProxy?: boolean;
  hostname?: string;
  error?: string;
}

export interface MeshPingResult {
  homelab: MeshNodePing;
  mac: MeshNodePing;
  rpi: MeshNodePing;
}

export async function pingMeshNodes(settings: AgentSettings): Promise<MeshPingResult> {
  const [hl, mac, rpi] = await Promise.allSettled([
    checkNodeHealth('homelab', settings, 4500),
    checkNodeHealth('mac', settings, 4500),
    checkNodeHealth('rpi', settings, 4500),
  ]);

  return {
    homelab:
      hl.status === 'fulfilled'
        ? {
            online: Boolean(hl.value.ok),
            latencyMs: hl.value.latencyMs ?? null,
            viaProxy: hl.value.viaProxy,
            hostname: hl.value.hostname,
          }
        : {
            online: false,
            latencyMs: null,
            error: hl.reason instanceof Error ? hl.reason.message : 'Indisponível',
          },
    mac:
      mac.status === 'fulfilled'
        ? {
            online: Boolean(mac.value.ok),
            latencyMs: mac.value.latencyMs ?? null,
            hostname: mac.value.hostname,
          }
        : {
            online: false,
            latencyMs: null,
            error: mac.reason instanceof Error ? mac.reason.message : 'Indisponível',
          },
    rpi:
      rpi.status === 'fulfilled'
        ? {
            online: Boolean(rpi.value.ok),
            latencyMs: rpi.value.latencyMs ?? null,
            viaProxy: rpi.value.viaProxy,
            hostname: rpi.value.hostname,
          }
        : {
            online: false,
            latencyMs: null,
            error: rpi.reason instanceof Error ? rpi.reason.message : 'Indisponível',
          },
  };
}

export async function clearS24AppCache(): Promise<{ ok: boolean; freedMB: number }> {
  const native = await clearNativeAppCache();
  if (native.ok) return native;
  // JS fallback
  try {
    const cacheDir = Paths.cache;
    let freed = 0;
    for (const item of cacheDir.list()) {
      try {
        if (item instanceof File) {
          freed += item.size || 0;
        }
        item.delete();
      } catch {
        // ignore individual locked files
      }
    }
    return { ok: true, freedMB: freed / (1024 * 1024) };
  } catch {
    return { ok: false, freedMB: 0 };
  }
}

export function getS24RootDirs(): { label: string; uri: string; icon: string }[] {
  return [
    { label: 'Documentos do App', uri: Paths.document.uri, icon: 'document-text' },
    { label: 'Cache do App', uri: Paths.cache.uri, icon: 'trash-bin' },
  ];
}

export function listS24Directory(dirUri: string, showHidden: boolean): LsResponse {
  try {
    const dir = new Directory(dirUri);
    if (!dir.exists) {
      return { path: dirUri, entries: [], error: 'Diretório não encontrado' };
    }
    const items = dir.list();
    const entries: FileEntry[] = [];
    for (const item of items) {
      const name = item.name || item.uri.split('/').filter(Boolean).pop() || 'item';
      if (!showHidden && name.startsWith('.')) continue;
      if (item instanceof Directory) {
        entries.push({
          name,
          dir: true,
          size: item.size || 0,
        });
      } else {
        entries.push({
          name,
          dir: false,
          size: item.size || 0,
          mtime: item.lastModified || undefined,
        });
      }
    }
    entries.sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    const parentUri = dir.parentDirectory?.uri;
    return {
      path: dir.uri,
      parent: parentUri && parentUri !== dir.uri ? parentUri : undefined,
      entries,
    };
  } catch (err) {
    return {
      path: dirUri,
      entries: [],
      error: err instanceof Error ? err.message : 'Erro ao listar diretório',
    };
  }
}

export async function readS24File(fileUri: string): Promise<{ ok: boolean; content?: string; error?: string }> {
  try {
    const file = new File(fileUri);
    if (!file.exists) return { ok: false, error: 'Arquivo não encontrado' };
    if ((file.size || 0) > 512 * 1024) {
      return { ok: false, error: 'Arquivo muito grande (>512 KB) para visualização inline' };
    }
    const content = await file.text();
    return { ok: true, content };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao ler arquivo' };
  }
}

export async function writeS24File(fileUri: string, content: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const file = new File(fileUri);
    if (!file.exists) {
      file.create({ intermediates: true, overwrite: true });
    }
    await file.write(content);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao gravar arquivo' };
  }
}

export async function openAndroidSetting(
  kind: 'tailscale' | 'vpn' | 'wifi' | 'battery' | 'storage' | 'apps' | 'developer' | 'display'
): Promise<void> {
  if (Platform.OS !== 'android') {
    await Linking.openSettings();
    return;
  }
  if (kind === 'tailscale') {
    try {
      IntentLauncher.openApplication('com.tailscale.ipn');
      return;
    } catch {
      await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.VPN_SETTINGS);
      return;
    }
  }
  const map: Record<Exclude<typeof kind, 'tailscale'>, IntentLauncher.ActivityAction> = {
    vpn: IntentLauncher.ActivityAction.VPN_SETTINGS,
    wifi: IntentLauncher.ActivityAction.WIFI_SETTINGS,
    battery: IntentLauncher.ActivityAction.BATTERY_SAVER_SETTINGS,
    storage: IntentLauncher.ActivityAction.INTERNAL_STORAGE_SETTINGS,
    apps: IntentLauncher.ActivityAction.MANAGE_APPLICATIONS_SETTINGS,
    developer: IntentLauncher.ActivityAction.APPLICATION_DEVELOPMENT_SETTINGS,
    display: IntentLauncher.ActivityAction.DISPLAY_SETTINGS,
  };
  await IntentLauncher.startActivityAsync(map[kind]);
}
