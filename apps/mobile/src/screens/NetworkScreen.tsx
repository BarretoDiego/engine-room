import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  ActionButton,
  Badge,
  EmptyState,
  ErrorBanner,
  GlassCard,
  SectionTitle,
  SegmentedTabs,
  StatusDot,
} from '../components/GlassUI';
import { FileVaultUnlockModal, LanDeviceFormModal } from '../components/Modals';
import {
  deleteLanDevice,
  fetchLanDevices,
  getNodeHostIp,
  runAgentCommand,
  runLanDeviceAction,
  saveLanDevice,
  wakeLanDevice,
} from '../services/api';
import {
  getS24Metrics,
  getS24NetworkInfo,
  MeshPingResult,
  openAndroidSetting,
  pingMeshNodes,
} from '../services/localDevice';
import { GLASS, SECTION_THEMES } from '../theme/theme';
import {
  ActionResponse,
  AgentSettings,
  CloudflareResponse,
  isEntertainmentNode,
  isServerNode,
  LanDevice,
  LanDeviceActionResponse,
  LanDeviceInput,
  LanDevicesResponse,
  NodeId,
  PortsResponse,
  S24NativeMetrics,
  TailscaleResponse,
} from '../types/homelab';

type NetSubTab = 'lan' | 'ports' | 'tailscale' | 'cloudflare';
type S24NetSubTab = 'mesh' | 'lan';
type LanFilter = 'all' | 'online' | 'offline' | 'managed';

interface NetworkScreenProps {
  node: NodeId;
  settings: AgentSettings;
  initialSubTab?: 'lan' | 'ports';
  onConsumeInitialSubTab?: () => void;
  onRefreshAllStatuses?: () => void;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  runWithSudo: (
    label: string,
    exec: (password: string) => Promise<ActionResponse>
  ) => Promise<void>;
}

const ACCENT = SECTION_THEMES.network.accent;

function formatUrlHostPort(url: string): string {
  return (url || '').replace(/^https?:\/\//, '').replace(/\/+$/, '') || '—';
}

function roleIcon(role?: string): keyof typeof Ionicons.glyphMap {
  switch ((role || '').toLowerCase()) {
    case 'server':
      return 'server-outline';
    case 'workstation':
      return 'desktop-outline';
    case 'bridge':
      return 'hardware-chip-outline';
    case 'gateway':
      return 'git-network-outline';
    case 'ap':
      return 'wifi-outline';
    case 'mobile':
      return 'phone-portrait-outline';
    case 'tv':
      return 'tv-outline';
    default:
      return 'cube-outline';
  }
}

function roleLabel(role?: string): string {
  switch ((role || '').toLowerCase()) {
    case 'server':
      return 'SERVER';
    case 'workstation':
      return 'WORKSTATION';
    case 'bridge':
      return 'BRIDGE';
    case 'gateway':
      return 'GATEWAY';
    case 'ap':
      return 'AP';
    case 'mobile':
      return 'MOBILE';
    case 'tv':
      return 'TV';
    default:
      return (role || 'DEVICE').toUpperCase();
  }
}

function roleColor(role?: string): string {
  switch ((role || '').toLowerCase()) {
    case 'server':
      return '#5CE1FF';
    case 'workstation':
      return '#A6F7B8';
    case 'bridge':
      return '#FBBF24';
    case 'gateway':
    case 'ap':
      return '#C4B5FD';
    case 'mobile':
      return '#FFB0C8';
    case 'tv':
      return '#FFC98A';
    default:
      return GLASS.info;
  }
}

function formatScannedTime(ts?: string | number): string {
  if (!ts) return '';
  const d =
    typeof ts === 'number'
      ? new Date(ts > 1e12 ? ts : ts * 1000)
      : new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function NetworkScreen({
  node,
  settings,
  initialSubTab,
  onConsumeInitialSubTab,
  onRefreshAllStatuses,
  onToast,
  runWithSudo,
}: NetworkScreenProps) {
  const [subTab, setSubTab] = useState<NetSubTab>(
    initialSubTab === 'lan' ? 'lan' : 'ports'
  );
  const [s24Tab, setS24Tab] = useState<S24NetSubTab>(
    initialSubTab === 'lan' ? 'lan' : 'mesh'
  );
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [portsData, setPortsData] = useState<PortsResponse | null>(null);
  const [tsData, setTsData] = useState<TailscaleResponse | null>(null);
  const [cfData, setCfData] = useState<CloudflareResponse | null>(null);

  // LAN Devices (always via Raspberry Pi)
  const [lanData, setLanData] = useState<LanDevicesResponse | null>(null);
  const [lanScanning, setLanScanning] = useState(false);
  const [lanFilter, setLanFilter] = useState<LanFilter>('all');
  const [lanQuery, setLanQuery] = useState('');
  const [waitOnWake, setWaitOnWake] = useState(true);
  const [busyDeviceKey, setBusyDeviceKey] = useState<string | null>(null);
  const [deviceFeedback, setDeviceFeedback] = useState<
    Record<string, { text: string; kind: 'info' | 'success' | 'error' }>
  >({});

  // Modals for LAN Devices
  const [formOpen, setFormOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<LanDevice | null>(null);
  const [savingDevice, setSavingDevice] = useState(false);
  const [fvTarget, setFvTarget] = useState<LanDevice | null>(null);
  const [fvBusy, setFvBusy] = useState(false);

  // S24 mesh state
  const [s24Metrics, setS24Metrics] = useState<S24NativeMetrics | null>(null);
  const [s24Net, setS24Net] = useState<{
    type: string;
    isConnected: boolean;
    isInternetReachable: boolean;
    ip: string;
  } | null>(null);
  const [mesh, setMesh] = useState<MeshPingResult | null>(null);

  const [prevInitialSubTab, setPrevInitialSubTab] = useState(initialSubTab);
  if (prevInitialSubTab !== initialSubTab) {
    setPrevInitialSubTab(initialSubTab);
    if (initialSubTab === 'lan') {
      if (node === 's24') setS24Tab('lan');
      else setSubTab('lan');
    }
  }

  useEffect(() => {
    if (initialSubTab === 'lan') {
      onConsumeInitialSubTab?.();
    }
  }, [initialSubTab, onConsumeInitialSubTab]);

  const loadLan = useCallback(
    async (scan = false) => {
      if (scan) setLanScanning(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchLanDevices(settings, { scan });
        if (res.ok === false) {
          throw new Error(res.error || 'Falha ao consultar dispositivos LAN no Raspberry Pi');
        }
        setLanData(res);
        if (scan) {
          const onlineCount = (res.devices || []).filter((d) => d.online).length;
          onToast(
            `Scan LAN concluído: ${onlineCount}/${(res.devices || []).length} online`,
            'success'
          );
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Erro ao consultar Raspberry Pi (LAN)';
        setError(msg);
        if (scan) onToast(msg, 'error');
      } finally {
        if (scan) setLanScanning(false);
        else setLoading(false);
      }
    },
    [settings, onToast]
  );

  const loadData = useCallback(async () => {
    const viewingLan =
      isEntertainmentNode(node) || (node === 's24' ? s24Tab === 'lan' : subTab === 'lan');
    if (viewingLan) {
      await loadLan(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      if (node === 's24') {
        const [m, net, pingRes] = await Promise.all([
          getS24Metrics(),
          getS24NetworkInfo(),
          pingMeshNodes(settings),
        ]);
        setS24Metrics(m);
        setS24Net(net);
        setMesh(pingRes);
        return;
      }

      if (!isServerNode(node)) return;

      if (subTab === 'ports') {
        const res = await runAgentCommand<PortsResponse>(node, 'ports', {}, settings);
        setPortsData(res.data);
      } else if (subTab === 'tailscale') {
        const res = await runAgentCommand<TailscaleResponse>(node, 'tailscale', {}, settings);
        setTsData(res.data);
      } else {
        const res = await runAgentCommand<CloudflareResponse>(node, 'cloudflare', {}, settings);
        setCfData(res.data);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar rede');
    } finally {
      setLoading(false);
    }
  }, [node, subTab, s24Tab, settings, loadLan]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const copyValue = async (label: string, text?: string) => {
    if (!text) return;
    await Clipboard.setStringAsync(text);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onToast(`${label} copiado: ${text}`, 'success');
  };

  const openUrl = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      onToast(`Não foi possível abrir ${url}`, 'error');
    }
  };

  const handleTailscaleToggle = async (action: 'up' | 'down') => {
    if (!isServerNode(node)) return;
    setBusyAction(true);
    try {
      await runWithSudo(`Tailscale ${action}`, async (password) => {
        const res = await runAgentCommand<ActionResponse>(
          node,
          'tailscale-action',
          { action, ...(password ? { password } : {}) },
          settings,
          30_000
        );
        if (res.data.url) {
          Linking.openURL(res.data.url).catch(() => {});
        }
        return res.data;
      });
      await loadData();
    } finally {
      setBusyAction(false);
    }
  };

  const handleRemoveServe = async (port: number, funnel?: boolean) => {
    if (!isServerNode(node)) return;
    setBusyAction(true);
    try {
      const res = await runAgentCommand<ActionResponse>(
        node,
        'tailscale-action',
        { action: 'serve-remove', port, funnel: Boolean(funnel) },
        settings
      );
      onToast(
        res.data.ok ? `Rota :${port} removida` : res.data.output || 'Falhou',
        res.data.ok ? 'success' : 'error'
      );
      await loadData();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  // LAN device actions (all via Raspberry Pi)
  const setDevMsg = (id: string, text: string, kind: 'info' | 'success' | 'error') => {
    setDeviceFeedback((prev) => ({ ...prev, [id]: { text, kind } }));
  };

  const handleWakeDevice = async (dev: LanDevice) => {
    const key = `${dev.id}:wake`;
    setBusyDeviceKey(key);
    setDevMsg(
      dev.id,
      waitOnWake
        ? 'Enviando WoL via RPi e aguardando dispositivo responder...'
        : 'Enviando pacote Magic Packet (WoL) via RPi...',
      'info'
    );
    try {
      const res = await wakeLanDevice(
        {
          deviceId: dev.id,
          mac: dev.mac,
          ...(dev.altMacs?.length ? { macs: [dev.mac, ...dev.altMacs] } : {}),
          wait: waitOnWake,
          waitTimeout: 35,
        },
        settings
      );
      if (!res.ok) {
        const msg = res.error || res.output || 'Falha ao enviar WoL';
        setDevMsg(dev.id, msg, 'error');
        onToast(`${dev.name}: ${msg}`, 'error');
        return;
      }
      const pkts = res.packetsSent ?? 1;
      const msg = waitOnWake
        ? res.onlineAfterWait
          ? `Online após ${res.waitedSec ?? 0}s (${pkts} pacotes WoL)`
          : `WoL enviado (${pkts} pacotes). Ainda inicializando...`
        : `Pacote WoL enviado (${pkts} pacotes via ${res.broadcast || 'broadcast'})`;
      setDevMsg(dev.id, msg, res.onlineAfterWait || !waitOnWake ? 'success' : 'info');
      onToast(`${dev.name}: ${msg}`, res.onlineAfterWait || !waitOnWake ? 'success' : 'info');
      if (res.onlineAfterWait) {
        onRefreshAllStatuses?.();
      }
      await loadLan(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao enviar WoL';
      setDevMsg(dev.id, msg, 'error');
      onToast(`${dev.name}: ${msg}`, 'error');
    } finally {
      setBusyDeviceKey(null);
    }
  };

  const handlePingDevice = async (dev: LanDevice) => {
    const key = `${dev.id}:ping`;
    setBusyDeviceKey(key);
    try {
      const res: LanDeviceActionResponse = await runLanDeviceAction(
        { deviceId: dev.id, ip: dev.ip, mac: dev.mac, action: 'ping' },
        settings
      );
      const portsStr =
        res.openPorts && res.openPorts.length > 0
          ? ` · Portas: ${res.openPorts.join(', ')}`
          : '';
      const flags = [
        res.sshOpen ? 'SSH' : null,
        res.agentOpen ? 'Agente :7420' : null,
        res.filevaultLocked ? 'FileVault travado' : null,
      ]
        .filter(Boolean)
        .join(' · ');
      const msg = res.online
        ? `Online${res.pingMs != null ? ` (${res.pingMs.toFixed(1)} ms)` : ''}${portsStr}${flags ? ` · ${flags}` : ''}`
        : `Offline / sem resposta ao ping${portsStr}`;
      setDevMsg(dev.id, msg, res.online ? 'success' : 'error');
      onToast(`${dev.name}: ${msg}`, res.online ? 'success' : 'info');

      // Patch device in local list immediately
      setLanData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          devices: prev.devices.map((d) =>
            d.id === dev.id
              ? {
                  ...d,
                  online: Boolean(res.online),
                  pingMs: res.pingMs ?? d.pingMs,
                  sshOpen: res.sshOpen ?? d.sshOpen,
                  agentOpen: res.agentOpen ?? d.agentOpen,
                  filevaultLocked: res.filevaultLocked ?? d.filevaultLocked,
                }
              : d
          ),
        };
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro no ping';
      setDevMsg(dev.id, msg, 'error');
      onToast(`${dev.name}: ${msg}`, 'error');
    } finally {
      setBusyDeviceKey(null);
    }
  };

  const handlePowerDevice = (
    dev: LanDevice,
    action: 'suspend' | 'reboot' | 'poweroff'
  ) => {
    const labels = {
      suspend: { verb: 'Suspender', desc: 'entrará em suspensão' },
      reboot: { verb: 'Reiniciar', desc: 'será reiniciado' },
      poweroff: { verb: 'Desligar', desc: 'será desligado completamente' },
    }[action];

    Alert.alert(
      `${labels.verb} ${dev.name}?`,
      `${dev.name} ${labels.desc} via comando remoto do Raspberry Pi.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: labels.verb,
          style: 'destructive',
          onPress: async () => {
            const key = `${dev.id}:${action}`;
            setBusyDeviceKey(key);
            try {
              const res = await runLanDeviceAction(
                { deviceId: dev.id, ip: dev.ip, mac: dev.mac, action },
                settings
              );
              if (res.ok) {
                const msg = `${labels.verb} enviado${res.method ? ` (${res.method})` : ''}`;
                setDevMsg(dev.id, msg, 'success');
                onToast(`${dev.name}: ${msg}`, 'success');
                onRefreshAllStatuses?.();
                setTimeout(() => {
                  loadLan(false);
                }, 1500);
              } else {
                const msg = res.error || res.output || `Falha ao ${labels.verb.toLowerCase()}`;
                setDevMsg(dev.id, msg, 'error');
                onToast(`${dev.name}: ${msg}`, 'error');
              }
            } catch (e) {
              const msg = e instanceof Error ? e.message : 'Erro na ação de energia';
              setDevMsg(dev.id, msg, 'error');
              onToast(`${dev.name}: ${msg}`, 'error');
            } finally {
              setBusyDeviceKey(null);
            }
          },
        },
      ]
    );
  };

  const handleFileVaultSubmit = async (password: string, username?: string) => {
    if (!fvTarget) return;
    const target = fvTarget;
    setFvBusy(true);
    try {
      const res = await runLanDeviceAction(
        {
          deviceId: target.id,
          ip: target.ip,
          mac: target.mac,
          action: 'unlock-filevault',
          password,
          ...(username ? { username } : {}),
        },
        settings
      );
      setFvTarget(null);
      if (res.ok && res.unlocked !== false) {
        const msg =
          res.output || 'FileVault destravado! macOS inicializando...';
        setDevMsg(target.id, msg, 'success');
        onToast(`${target.name}: ${msg}`, 'success');
        onRefreshAllStatuses?.();
        await loadLan(false);
      } else {
        const msg = res.error || res.output || 'Falha ao destravar FileVault';
        setDevMsg(target.id, msg, 'error');
        onToast(`${target.name}: ${msg}`, 'error');
      }
    } catch (e) {
      setFvTarget(null);
      const msg = e instanceof Error ? e.message : 'Erro ao destravar FileVault';
      setDevMsg(target.id, msg, 'error');
      onToast(`${target.name}: ${msg}`, 'error');
    } finally {
      setFvBusy(false);
    }
  };

  const handleSaveLanDevice = async (device: LanDeviceInput) => {
    setSavingDevice(true);
    try {
      const res = await saveLanDevice(device, settings);
      if (res.ok === false) {
        onToast(res.error || 'Falha ao salvar dispositivo', 'error');
        return;
      }
      if (res.devices) {
        setLanData((prev) => ({
          ok: true,
          subnet: prev?.subnet,
          broadcast: prev?.broadcast,
          interface: prev?.interface,
          scannedAt: prev?.scannedAt,
          devices: res.devices!,
        }));
      } else {
        await loadLan(false);
      }
      setFormOpen(false);
      setEditingDevice(null);
      onToast(`Dispositivo "${device.name}" salvo no Raspberry Pi`, 'success');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro ao salvar dispositivo', 'error');
    } finally {
      setSavingDevice(false);
    }
  };

  const handleDeleteLanDevice = (dev: LanDevice) => {
    Alert.alert(
      `Remover "${dev.name}"?`,
      'O registro salvo deste dispositivo será removido do Raspberry Pi.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Remover',
          style: 'destructive',
          onPress: async () => {
            setBusyDeviceKey(`${dev.id}:delete`);
            try {
              const res = await deleteLanDevice(
                { deviceId: dev.id, id: dev.id, mac: dev.mac },
                settings
              );
              if (res.ok === false) {
                onToast(res.error || 'Falha ao remover dispositivo', 'error');
                return;
              }
              if (res.devices) {
                setLanData((prev) =>
                  prev ? { ...prev, devices: res.devices! } : prev
                );
              } else {
                await loadLan(false);
              }
              onToast(`"${dev.name}" removido`, 'success');
            } catch (e) {
              onToast(e instanceof Error ? e.message : 'Erro ao remover', 'error');
            } finally {
              setBusyDeviceKey(null);
            }
          },
        },
      ]
    );
  };

  const filteredPorts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (portsData?.ports || []).filter((p) => {
      if (!q) return true;
      return (
        String(p.port).includes(q) ||
        (p.process || '').toLowerCase().includes(q) ||
        (p.container || '').toLowerCase().includes(q) ||
        (p.unit || '').toLowerCase().includes(q)
      );
    });
  }, [portsData, query]);

  const lanCounts = useMemo(() => {
    const all = lanData?.devices || [];
    const online = all.filter((d) => d.online).length;
    const offline = all.length - online;
    const managed = all.filter((d) => Boolean(d.managedHost)).length;
    return { total: all.length, online, offline, managed };
  }, [lanData]);

  const filteredLanDevices = useMemo(() => {
    const q = lanQuery.trim().toLowerCase();
    const list = (lanData?.devices || []).filter((d) => {
      if (lanFilter === 'online' && !d.online) return false;
      if (lanFilter === 'offline' && d.online) return false;
      if (lanFilter === 'managed' && !d.managedHost) return false;
      if (!q) return true;
      return (
        (d.name || '').toLowerCase().includes(q) ||
        (d.hostname || '').toLowerCase().includes(q) ||
        (d.ip || '').toLowerCase().includes(q) ||
        (d.mac || '').toLowerCase().includes(q) ||
        (d.vendor || '').toLowerCase().includes(q) ||
        (d.role || '').toLowerCase().includes(q) ||
        (d.tailscaleIp || '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      const aManaged = a.managedHost ? 1 : 0;
      const bManaged = b.managedHost ? 1 : 0;
      if (aManaged !== bManaged) return bManaged - aManaged;
      if (a.online !== b.online) return a.online ? -1 : 1;
      return (a.name || a.hostname || a.mac).localeCompare(b.name || b.hostname || b.mac);
    });
  }, [lanData, lanFilter, lanQuery]);

  const renderLanTabContent = () => (
    <>
      {/* LAN Summary & Controls Header */}
      <GlassCard strong style={{ gap: 12 }}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            <View style={styles.rowGap}>
              <Ionicons name="git-network-outline" size={18} color={ACCENT} />
              <Text style={styles.itemTitle}>
                Rede Local · {lanData?.subnet || '192.168.1.0/24'}
              </Text>
            </View>
            <Text style={styles.itemSub}>
              Via Raspberry Pi{lanData?.interface ? ` (${lanData.interface})` : ''} ·{' '}
              {lanCounts.online} online · {lanCounts.offline} offline
              {lanData?.scannedAt ? ` · ${formatScannedTime(lanData.scannedAt)}` : ''}
            </Text>
          </View>
        </View>

        <View style={styles.lanHeaderBtns}>
          <View style={{ flex: 1 }}>
            <ActionButton
              label={lanScanning ? 'Escaneando...' : 'Escanear LAN'}
              icon="scan-outline"
              color={ACCENT}
              compact
              busy={lanScanning}
              onPress={() => loadLan(true)}
            />
          </View>
          <ActionButton
            label="+ Novo"
            icon="add-circle-outline"
            color={GLASS.success}
            compact
            onPress={() => {
              setEditingDevice(null);
              setFormOpen(true);
            }}
          />
        </View>

        <View style={styles.wolWaitRow}>
          <View style={styles.rowGap}>
            <Ionicons name="timer-outline" size={14} color={GLASS.textSecondary} />
            <Text style={styles.wolWaitLabel}>Aguardar resposta após Wake-on-LAN</Text>
          </View>
          <Switch
            value={waitOnWake}
            onValueChange={setWaitOnWake}
            trackColor={{ false: 'rgba(255,255,255,0.2)', true: 'rgba(74,222,128,0.45)' }}
            thumbColor={waitOnWake ? GLASS.success : '#9CA3AF'}
          />
        </View>
      </GlassCard>

      {/* Search + Filter pills */}
      <View style={styles.searchBox}>
        <Ionicons name="search" size={16} color={GLASS.textMuted} />
        <TextInput
          value={lanQuery}
          onChangeText={setLanQuery}
          placeholder="Buscar por nome, IP, MAC ou fabricante..."
          placeholderTextColor={GLASS.textMuted}
          style={styles.searchInput}
        />
        {lanQuery ? (
          <TouchableOpacity onPress={() => setLanQuery('')}>
            <Ionicons name="close-circle" size={16} color={GLASS.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
      >
        {(
          [
            { key: 'all', label: `Todos (${lanCounts.total})` },
            { key: 'online', label: `Online (${lanCounts.online})` },
            { key: 'offline', label: `Offline (${lanCounts.offline})` },
            { key: 'managed', label: `Gerenciados (${lanCounts.managed})` },
          ] as { key: LanFilter; label: string }[]
        ).map((f) => {
          const active = lanFilter === f.key;
          return (
            <TouchableOpacity
              key={f.key}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setLanFilter(f.key);
              }}
              style={[
                styles.filterChip,
                active && {
                  backgroundColor: `${ACCENT}26`,
                  borderColor: `${ACCENT}88`,
                },
              ]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  active && { color: ACCENT, fontWeight: '800' },
                ]}
              >
                {f.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Device Cards */}
      {filteredLanDevices.length === 0 && !loading && !lanScanning ? (
        <EmptyState
          icon="hardware-chip-outline"
          title="Nenhum dispositivo encontrado"
          subtitle="Toque em 'Escanear LAN' para descobrir hosts via Raspberry Pi ou cadastre manualmente em '+ Novo'."
        />
      ) : (
        filteredLanDevices.map((dev) => {
          const isManaged = Boolean(
            dev.managedHost && ['homelab', 'mac', 'rpi'].includes(dev.managedHost)
          );
          const isMac =
            dev.managedHost === 'mac' ||
            dev.id === 'mac' ||
            Boolean(dev.filevaultLocked);
          const canWake = Boolean(dev.mac && (dev.wolCapable || isManaged));
          const canDelete = Boolean(dev.known && !isManaged);
          const fb = deviceFeedback[dev.id];
          const devBusy = busyDeviceKey?.startsWith(`${dev.id}:`) || false;

          return (
            <GlassCard
              key={dev.id || dev.mac}
              strong={isManaged || Boolean(dev.filevaultLocked)}
              padding={14}
              style={[
                styles.deviceCard,
                dev.filevaultLocked && styles.deviceCardFileVault,
              ]}
            >
              {/* Top Row: Status + Name + Role + Edit/Delete */}
              <View style={styles.rowBetween}>
                <View style={[styles.rowGap, { flex: 1, paddingRight: 8 }]}>
                  <StatusDot
                    color={dev.online ? GLASS.success : GLASS.danger}
                    size={9}
                    pulse={dev.online}
                  />
                  <View style={styles.devRoleIcon}>
                    <Ionicons
                      name={roleIcon(dev.role)}
                      size={16}
                      color={roleColor(dev.role)}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {dev.name || dev.hostname || dev.ip || dev.mac}
                    </Text>
                    <Text style={styles.itemSub} numberOfLines={1}>
                      {[
                        dev.hostname && dev.hostname !== dev.name ? dev.hostname : null,
                        dev.vendor || null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Dispositivo na rede local'}
                    </Text>
                  </View>
                </View>

                <View style={styles.rowGap}>
                  <Badge label={roleLabel(dev.role)} color={roleColor(dev.role)} />
                  <TouchableOpacity
                    onPress={() => {
                      setEditingDevice(dev);
                      setFormOpen(true);
                    }}
                    style={styles.miniIconBtn}
                  >
                    <Ionicons name="create-outline" size={14} color="#FFF" />
                  </TouchableOpacity>
                  {canDelete ? (
                    <TouchableOpacity
                      onPress={() => handleDeleteLanDevice(dev)}
                      disabled={devBusy}
                      style={styles.miniIconBtn}
                    >
                      <Ionicons name="trash-outline" size={14} color={GLASS.danger} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>

              {/* Network Identifiers Row (IP / MAC / Ping) */}
              <View style={styles.devMetaGrid}>
                {dev.ip ? (
                  <TouchableOpacity
                    onPress={() => copyValue('IP', dev.ip)}
                    style={styles.devMetaChip}
                  >
                    <Text style={styles.devMetaKey}>IP</Text>
                    <Text style={styles.devMetaVal}>{dev.ip}</Text>
                    <Ionicons name="copy-outline" size={11} color={GLASS.textMuted} />
                  </TouchableOpacity>
                ) : null}

                {dev.mac ? (
                  <TouchableOpacity
                    onPress={() => copyValue('MAC', dev.mac)}
                    style={styles.devMetaChip}
                  >
                    <Text style={styles.devMetaKey}>MAC</Text>
                    <Text style={styles.devMetaVal}>{dev.mac}</Text>
                  </TouchableOpacity>
                ) : null}

                {dev.pingMs != null ? (
                  <View style={styles.devMetaChip}>
                    <Ionicons name="pulse-outline" size={11} color={GLASS.success} />
                    <Text style={[styles.devMetaVal, { color: GLASS.success }]}>
                      {dev.pingMs < 10 ? dev.pingMs.toFixed(1) : Math.round(dev.pingMs)} ms
                    </Text>
                  </View>
                ) : null}
              </View>

              {/* Status & Capabilities Badges */}
              <View style={styles.badgeWrap}>
                {dev.filevaultLocked ? (
                  <View style={styles.fvBadge}>
                    <Ionicons name="lock-closed" size={11} color="#1B1200" />
                    <Text style={styles.fvBadgeText}>FileVault travado</Text>
                  </View>
                ) : null}
                {dev.tailscaleIp || dev.tailscaleOnline ? (
                  <Badge
                    label={
                      dev.tailscaleIp ? `Tailscale · ${dev.tailscaleIp}` : 'Tailscale'
                    }
                    color={dev.tailscaleOnline ? GLASS.success : GLASS.info}
                  />
                ) : null}
                {dev.sshOpen ? <Badge label="SSH" color="#A6F7B8" /> : null}
                {dev.agentOpen ? <Badge label="Agente :7420" color="#5CE1FF" /> : null}
                {dev.wolCapable ? <Badge label="WoL" color="#FFC98A" /> : null}
                {isManaged ? (
                  <Badge label={`Host: ${dev.managedHost}`} color={ACCENT} />
                ) : null}
              </View>

              {/* Inline live feedback strip */}
              {fb ? (
                <View
                  style={[
                    styles.devFeedback,
                    {
                      borderColor:
                        fb.kind === 'success'
                          ? `${GLASS.success}55`
                          : fb.kind === 'error'
                            ? `${GLASS.danger}55`
                            : `${ACCENT}44`,
                    },
                  ]}
                >
                  <StatusDot
                    color={
                      fb.kind === 'success'
                        ? GLASS.success
                        : fb.kind === 'error'
                          ? GLASS.danger
                          : ACCENT
                    }
                    size={6}
                  />
                  <Text style={styles.devFeedbackText}>{fb.text}</Text>
                </View>
              ) : null}

              {/* Primary Actions: Wake (WoL), Ping/Ports, FileVault Unlock */}
              <View style={styles.devActionsWrap}>
                {canWake ? (
                  <ActionButton
                    label="Acordar (WoL)"
                    icon="power-outline"
                    color={GLASS.success}
                    compact
                    busy={busyDeviceKey === `${dev.id}:wake`}
                    disabled={devBusy}
                    onPress={() => handleWakeDevice(dev)}
                  />
                ) : null}

                <ActionButton
                  label="Ping / Portas"
                  icon="pulse-outline"
                  color={ACCENT}
                  compact
                  busy={busyDeviceKey === `${dev.id}:ping`}
                  disabled={devBusy}
                  onPress={() => handlePingDevice(dev)}
                />

                {isMac ? (
                  <ActionButton
                    label="Destravar FileVault"
                    icon="lock-open-outline"
                    color={GLASS.warning}
                    compact
                    disabled={devBusy}
                    onPress={() => setFvTarget(dev)}
                  />
                ) : null}
              </View>

              {/* Power Controls Row for Managed Hosts (homelab, mac, rpi) */}
              {isManaged ? (
                <View style={styles.powerBar}>
                  <Text style={styles.powerBarLabel}>Energia:</Text>
                  <TouchableOpacity
                    disabled={devBusy}
                    onPress={() => handlePowerDevice(dev, 'suspend')}
                    style={[styles.powerPill, { borderColor: `${GLASS.warning}55` }]}
                  >
                    <Ionicons name="moon-outline" size={12} color={GLASS.warning} />
                    <Text style={[styles.powerPillText, { color: GLASS.warning }]}>
                      Suspender
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={devBusy}
                    onPress={() => handlePowerDevice(dev, 'reboot')}
                    style={[styles.powerPill, { borderColor: `${GLASS.info}55` }]}
                  >
                    <Ionicons name="refresh-outline" size={12} color={GLASS.info} />
                    <Text style={[styles.powerPillText, { color: GLASS.info }]}>
                      Reiniciar
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={devBusy}
                    onPress={() => handlePowerDevice(dev, 'poweroff')}
                    style={[styles.powerPill, { borderColor: `${GLASS.danger}66` }]}
                  >
                    <Ionicons name="power-outline" size={12} color={GLASS.danger} />
                    <Text style={[styles.powerPillText, { color: GLASS.danger }]}>
                      Desligar
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </GlassCard>
          );
        })
      )}
    </>
  );

  // Galaxy S24 View (Mesh Dashboard + LAN Devices via RPi)
  if (node === 's24') {
    const interfaces = s24Metrics?.interfaces || [];
    const meshNodes = [
      {
        key: 'homelab',
        title: 'Home Lab',
        addr: formatUrlHostPort(settings.homelabUrl),
        data: mesh?.homelab,
      },
      {
        key: 'mac',
        title: 'Mac mini',
        addr: formatUrlHostPort(settings.macUrl),
        data: mesh?.mac,
      },
      {
        key: 'rpi',
        title: 'Raspberry Pi',
        addr: formatUrlHostPort(settings.rpiUrl),
        data: mesh?.rpi,
      },
    ];

    return (
      <View style={{ flex: 1 }}>
        <View style={styles.topControls}>
          <SegmentedTabs
            value={s24Tab}
            onChange={setS24Tab}
            accent={ACCENT}
            options={[
              { key: 'mesh', label: 'Malha Tailscale' },
              {
                key: 'lan',
                label: 'Dispositivos',
                badge: lanCounts.total ? `${lanCounts.online}/${lanCounts.total}` : undefined,
              },
            ]}
          />
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={loading || lanScanning}
              onRefresh={() => (s24Tab === 'lan' ? loadLan(true) : loadData())}
              tintColor={ACCENT}
            />
          }
        >
          {error ? <ErrorBanner message={error} onRetry={loadData} /> : null}

          {s24Tab === 'lan' ? (
            renderLanTabContent()
          ) : (
            <>
              <SectionTitle
                title="Malha Tailscale ao Vivo"
                accent={ACCENT}
                right={
                  <ActionButton
                    label="Pingar"
                    icon="pulse"
                    color={ACCENT}
                    compact
                    busy={loading}
                    onPress={loadData}
                  />
                }
              />

              <View style={styles.meshList}>
                {meshNodes.map((item) => (
                  <GlassCard key={item.key} strong style={styles.meshRowCard} padding={14}>
                    <View style={styles.rowBetween}>
                      <View style={[styles.rowGap, { flex: 1, paddingRight: 8 }]}>
                        <StatusDot
                          color={item.data?.online ? GLASS.success : GLASS.danger}
                          size={10}
                          pulse={item.data?.online}
                        />
                        <View style={{ flex: 1 }}>
                          <View style={styles.rowGap}>
                            <Text style={styles.meshNodeInline}>{item.title}</Text>
                            {item.data?.viaProxy ? (
                              <Badge label="PROXY" color={GLASS.warning} />
                            ) : item.data?.online ? (
                              <Badge label="DIRETO" color={ACCENT} />
                            ) : null}
                          </View>
                          <Text style={styles.meshIp} numberOfLines={1}>
                            {item.addr}
                          </Text>
                        </View>
                      </View>
                      <Text
                        style={[
                          styles.meshLatencyInline,
                          { color: item.data?.online ? GLASS.success : GLASS.danger },
                        ]}
                      >
                        {item.data?.online ? `${item.data.latencyMs} ms` : 'OFFLINE'}
                      </Text>
                    </View>
                    {item.data?.error ? (
                      <Text style={styles.itemSub} numberOfLines={2}>
                        {item.data.error}
                      </Text>
                    ) : null}
                  </GlassCard>
                ))}
              </View>

              <GlassCard>
                <View style={styles.rowBetween}>
                  <View>
                    <Text style={styles.itemTitle}>Conexão do Celular</Text>
                    <Text style={styles.itemSub}>
                      Tipo: {s24Net?.type || '—'} · Internet:{' '}
                      {s24Net?.isInternetReachable ? 'OK' : 'Offline'}
                    </Text>
                  </View>
                  <ActionButton
                    label="Tailscale"
                    icon="shield-outline"
                    color={ACCENT}
                    compact
                    onPress={() => openAndroidSetting('tailscale')}
                  />
                </View>
              </GlassCard>

              <SectionTitle title="Interfaces de Rede Ativas" accent={ACCENT} />
              {interfaces.length === 0 ? (
                <EmptyState
                  icon="wifi-outline"
                  title="Nenhuma interface IPv4 detectada"
                  subtitle="Verifique Wi-Fi ou Tailscale VPN"
                />
              ) : (
                interfaces.map((iface) => (
                  <GlassCard
                    key={`${iface.name}-${iface.ip}`}
                    padding={13}
                    onPress={() => copyValue(`IP (${iface.name})`, iface.ip)}
                  >
                    <View style={styles.rowBetween}>
                      <View style={styles.rowGap}>
                        <Ionicons
                          name={iface.isTailscale ? 'shield-checkmark' : 'wifi'}
                          size={18}
                          color={iface.isTailscale ? GLASS.success : ACCENT}
                        />
                        <View>
                          <Text style={styles.itemTitle}>{iface.name}</Text>
                          <Text style={styles.monoSub}>{iface.ip}</Text>
                        </View>
                      </View>
                      <View style={styles.rowGap}>
                        {iface.isTailscale ? (
                          <Badge label="TAILSCALE" color={GLASS.success} />
                        ) : (
                          <Badge label="LOCAL" color={GLASS.info} />
                        )}
                        <Ionicons name="copy-outline" size={15} color={GLASS.textMuted} />
                      </View>
                    </View>
                  </GlassCard>
                ))
              )}
            </>
          )}
        </ScrollView>

        <LanDeviceFormModal
          visible={formOpen}
          initial={editingDevice}
          saving={savingDevice}
          onClose={() => {
            setFormOpen(false);
            setEditingDevice(null);
          }}
          onSave={handleSaveLanDevice}
        />

        <FileVaultUnlockModal
          visible={Boolean(fvTarget)}
          deviceName={fvTarget?.name || 'Mac mini'}
          loading={fvBusy}
          onCancel={() => setFvTarget(null)}
          onSubmit={handleFileVaultSubmit}
        />
      </View>
    );
  }

  // Entertainment nodes (PS4, Samsung TV, LG TV): dedicated LAN Devices view via Raspberry Pi
  if (!isServerNode(node)) {
    return (
      <View style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={loading || lanScanning}
              onRefresh={() => loadLan(true)}
              tintColor={ACCENT}
            />
          }
        >
          {error ? <ErrorBanner message={error} onRetry={() => loadLan(false)} /> : null}
          {renderLanTabContent()}
        </ScrollView>

        <LanDeviceFormModal
          visible={formOpen}
          initial={editingDevice}
          saving={savingDevice}
          onClose={() => {
            setFormOpen(false);
            setEditingDevice(null);
          }}
          onSave={handleSaveLanDevice}
        />

        <FileVaultUnlockModal
          visible={Boolean(fvTarget)}
          deviceName={fvTarget?.name || 'Mac mini'}
          loading={fvBusy}
          onCancel={() => setFvTarget(null)}
          onSubmit={handleFileVaultSubmit}
        />
      </View>
    );
  }

  const hostIp = getNodeHostIp(node, settings);

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.topControls}>
        <SegmentedTabs
          value={subTab}
          onChange={setSubTab}
          accent={ACCENT}
          options={[
            {
              key: 'lan',
              label: 'Dispositivos',
              badge: lanCounts.total || undefined,
            },
            { key: 'ports', label: 'Portas', badge: portsData?.ports?.length || undefined },
            { key: 'tailscale', label: 'Tailscale' },
            { key: 'cloudflare', label: 'Cloudflare' },
          ]}
        />
        {subTab === 'ports' ? (
          <View style={styles.searchBox}>
            <Ionicons name="search" size={16} color={GLASS.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Filtrar porta, processo ou container..."
              placeholderTextColor={GLASS.textMuted}
              style={styles.searchInput}
            />
            {query ? (
              <TouchableOpacity onPress={() => setQuery('')}>
                <Ionicons name="close-circle" size={16} color={GLASS.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={loading || lanScanning}
            onRefresh={() => (subTab === 'lan' ? loadLan(true) : loadData())}
            tintColor={ACCENT}
          />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={loadData} /> : null}

        {/* LAN DEVICES TAB (via Raspberry Pi) */}
        {subTab === 'lan' ? renderLanTabContent() : null}

        {/* PORTS TAB */}
        {subTab === 'ports' ? (
          <>
            {portsData?.firewall?.state ? (
              <GlassCard padding={13}>
                <View style={styles.rowBetween}>
                  <View style={styles.rowGap}>
                    <Ionicons name="flame-outline" size={18} color={ACCENT} />
                    <Text style={styles.itemTitle}>Firewall (UFW / PF)</Text>
                  </View>
                  <Badge
                    label={portsData.firewall.state}
                    color={
                      portsData.firewall.state.toLowerCase().includes('active')
                        ? GLASS.success
                        : GLASS.warning
                    }
                  />
                </View>
              </GlassCard>
            ) : null}

            {filteredPorts.length === 0 && !loading ? (
              <EmptyState icon="radio-outline" title="Nenhuma porta encontrada" />
            ) : (
              filteredPorts.map((p) => {
                const url = `http://${hostIp}:${p.port}`;
                const exposureColor =
                  p.exposure === 'public' || p.exposure === 'lan'
                    ? GLASS.warning
                    : p.exposure === 'tailscale'
                      ? GLASS.success
                      : GLASS.info;
                return (
                  <GlassCard key={`${p.proto}:${p.port}:${p.exposure}`} padding={13}>
                    <View style={styles.rowBetween}>
                      <View style={styles.rowGap}>
                        <Text style={styles.portNum}>:{p.port}</Text>
                        <Badge label={p.proto.toUpperCase()} color={ACCENT} />
                        <Badge label={p.exposure || 'local'} color={exposureColor} />
                        {p.ufwAllowed ? <Badge label="UFW" color={GLASS.success} /> : null}
                      </View>
                      <View style={styles.rowGap}>
                        <TouchableOpacity
                          onPress={() => copyValue(`URL :${p.port}`, url)}
                          style={styles.miniIconBtn}
                        >
                          <Ionicons name="copy-outline" size={15} color="#FFF" />
                        </TouchableOpacity>
                        {p.proto === 'tcp' ? (
                          <TouchableOpacity
                            onPress={() => openUrl(url)}
                            style={[styles.miniIconBtn, { borderColor: `${ACCENT}88` }]}
                          >
                            <Ionicons name="open-outline" size={15} color={ACCENT} />
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </View>
                    <Text style={styles.portOwner} numberOfLines={1}>
                      {p.container
                        ? `Container: ${p.container}`
                        : p.unit
                          ? `Serviço: ${p.unit}`
                          : p.process
                            ? `${p.process} (PID ${p.pid || '—'})`
                            : p.addresses.join(', ')}
                    </Text>
                  </GlassCard>
                );
              })
            )}
          </>
        ) : null}

        {/* TAILSCALE TAB */}
        {subTab === 'tailscale' ? (
          !tsData?.installed && !loading ? (
            <EmptyState icon="shield-outline" title="Tailscale não instalado" />
          ) : tsData ? (
            <>
              <GlassCard strong>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <View style={styles.rowGap}>
                      <StatusDot
                        color={tsData.state === 'Running' ? GLASS.success : GLASS.warning}
                        pulse={tsData.state === 'Running'}
                      />
                      <Text style={styles.itemTitle}>{tsData.name || 'Tailscale'}</Text>
                    </View>
                    <Text style={styles.itemSub}>
                      {tsData.tailnet || 'Tailnet'} · v{tsData.version || '—'} ·{' '}
                      {tsData.state || '—'}
                    </Text>
                  </View>
                  <ActionButton
                    label={tsData.state === 'Running' ? 'Desligar' : 'Ligar'}
                    color={tsData.state === 'Running' ? GLASS.danger : GLASS.success}
                    compact
                    busy={busyAction}
                    onPress={() =>
                      handleTailscaleToggle(tsData.state === 'Running' ? 'down' : 'up')
                    }
                  />
                </View>
                {tsData.ips && tsData.ips.length > 0 ? (
                  <View style={styles.ipWrap}>
                    {tsData.ips.map((ip) => (
                      <TouchableOpacity
                        key={ip}
                        onPress={() => copyValue('Tailscale IP', ip)}
                        style={styles.ipChip}
                      >
                        <Text style={styles.monoSub}>{ip}</Text>
                        <Ionicons name="copy-outline" size={12} color={ACCENT} />
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}
              </GlassCard>

              {tsData.serve && tsData.serve.length > 0 ? (
                <>
                  <SectionTitle title="Serve & Funnel" accent={ACCENT} />
                  {tsData.serve.map((s) => (
                    <GlassCard key={`${s.port}-${s.path}-${s.target}`} padding={13}>
                      <View style={styles.rowBetween}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <View style={styles.rowGap}>
                            <Text style={styles.itemTitle}>:{s.port}{s.path || ''}</Text>
                            <Badge
                              label={s.funnel ? 'FUNNEL PÚBLICO' : 'TAILNET'}
                              color={s.funnel ? GLASS.warning : GLASS.success}
                            />
                          </View>
                          <Text style={styles.monoSub} numberOfLines={1}>
                            {s.target}
                          </Text>
                        </View>
                        <View style={styles.rowGap}>
                          <TouchableOpacity
                            onPress={() => openUrl(s.url)}
                            style={styles.miniIconBtn}
                          >
                            <Ionicons name="open-outline" size={15} color={ACCENT} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => handleRemoveServe(s.port, s.funnel)}
                            style={styles.miniIconBtn}
                          >
                            <Ionicons name="trash-outline" size={15} color={GLASS.danger} />
                          </TouchableOpacity>
                        </View>
                      </View>
                    </GlassCard>
                  ))}
                </>
              ) : null}

              <SectionTitle
                title={`Peers na Tailnet (${tsData.peers?.length || 0})`}
                accent={ACCENT}
              />
              {(tsData.peers || []).map((peer) => (
                <GlassCard
                  key={`${peer.name}-${peer.ip}`}
                  padding={12}
                  onPress={() => copyValue(peer.name, peer.ip)}
                >
                  <View style={styles.rowBetween}>
                    <View style={styles.rowGap}>
                      <StatusDot
                        color={peer.online ? GLASS.success : GLASS.textMuted}
                        pulse={peer.online}
                      />
                      <View>
                        <Text style={styles.itemTitle}>{peer.name}</Text>
                        <Text style={styles.itemSub}>{peer.os}</Text>
                      </View>
                    </View>
                    <View style={styles.rowGap}>
                      <Text style={styles.monoSub}>{peer.ip}</Text>
                      <Ionicons name="copy-outline" size={14} color={GLASS.textMuted} />
                    </View>
                  </View>
                </GlassCard>
              ))}
            </>
          ) : null
        ) : null}

        {/* CLOUDFLARE TAB */}
        {subTab === 'cloudflare' ? (
          !cfData?.installed && !loading ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="Cloudflared não instalado neste nó"
            />
          ) : cfData ? (
            <>
              <GlassCard strong>
                <View style={styles.rowBetween}>
                  <View>
                    <Text style={styles.itemTitle}>Cloudflare Tunnel</Text>
                    <Text style={styles.itemSub}>
                      v{cfData.version || '—'} · Serviço: {cfData.service || '—'}
                    </Text>
                  </View>
                  <Badge
                    label={cfData.loggedIn ? 'Autenticado' : 'Sem Login'}
                    color={cfData.loggedIn ? GLASS.success : GLASS.warning}
                  />
                </View>
              </GlassCard>

              <SectionTitle title="Túneis Nomeados" accent={ACCENT} />
              {cfData.tunnels.length === 0 ? (
                <EmptyState icon="cloud-outline" title="Nenhum túnel configurado" />
              ) : (
                cfData.tunnels.map((t) => (
                  <GlassCard key={t.id} padding={13}>
                    <View style={styles.rowBetween}>
                      <View>
                        <Text style={styles.itemTitle}>{t.name}</Text>
                        <Text style={styles.monoSub}>
                          {t.id.slice(0, 12)} · criado {t.created || '—'}
                        </Text>
                      </View>
                      <Badge
                        label={`${t.connections || 0} conex.`}
                        color={(t.connections || 0) > 0 ? GLASS.success : GLASS.textMuted}
                      />
                    </View>
                  </GlassCard>
                ))
              )}

              {cfData.quick.length > 0 ? (
                <>
                  <SectionTitle title="Quick Tunnels (trycloudflare)" accent={ACCENT} />
                  {cfData.quick.map((q) => (
                    <GlassCard key={`${q.port}-${q.url}`} padding={13}>
                      <View style={styles.rowBetween}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={styles.itemTitle}>Porta :{q.port}</Text>
                          <Text style={styles.monoSub} numberOfLines={1}>
                            {q.url || 'Iniciando...'}
                          </Text>
                        </View>
                        {q.url ? (
                          <View style={styles.rowGap}>
                            <TouchableOpacity
                              onPress={() => copyValue('Quick URL', q.url)}
                              style={styles.miniIconBtn}
                            >
                              <Ionicons name="copy-outline" size={15} color="#FFF" />
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => openUrl(q.url)}
                              style={styles.miniIconBtn}
                            >
                              <Ionicons name="open-outline" size={15} color={ACCENT} />
                            </TouchableOpacity>
                          </View>
                        ) : null}
                      </View>
                    </GlassCard>
                  ))}
                </>
              ) : null}
            </>
          ) : null
        ) : null}
      </ScrollView>

      <LanDeviceFormModal
        visible={formOpen}
        initial={editingDevice}
        saving={savingDevice}
        onClose={() => {
          setFormOpen(false);
          setEditingDevice(null);
        }}
        onSave={handleSaveLanDevice}
      />

      <FileVaultUnlockModal
        visible={Boolean(fvTarget)}
        deviceName={fvTarget?.name || 'Mac mini'}
        loading={fvBusy}
        onCancel={() => setFvTarget(null)}
        onSubmit={handleFileVaultSubmit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  topControls: {
    paddingHorizontal: 16,
    gap: 10,
    paddingBottom: 10,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    padding: 0,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  itemTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  itemSub: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    marginTop: 2,
  },
  monoSub: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontFamily: 'monospace',
  },
  portNum: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    fontFamily: 'monospace',
  },
  portOwner: {
    color: GLASS.textSecondary,
    fontSize: 12,
    marginTop: 6,
  },
  miniIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.09)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  ipChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.32)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  meshList: {
    gap: 10,
  },
  meshRowCard: {
    gap: 6,
  },
  meshNodeInline: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  meshIp: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    fontFamily: 'monospace',
    marginTop: 2,
  },
  meshLatencyInline: {
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  lanHeaderBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  wolWaitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  wolWaitLabel: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  filterRow: {
    gap: 8,
    paddingVertical: 2,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
  },
  filterChipText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  deviceCard: {
    gap: 10,
  },
  deviceCardFileVault: {
    borderColor: 'rgba(251, 191, 36, 0.52)',
    backgroundColor: 'rgba(251, 191, 36, 0.08)',
  },
  devRoleIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  devMetaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  devMetaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(0,0,0,0.32)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    borderRadius: 9,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  devMetaKey: {
    color: GLASS.textMuted,
    fontSize: 10,
    fontWeight: '800',
  },
  devMetaVal: {
    color: GLASS.textSecondary,
    fontSize: 11.5,
    fontFamily: 'monospace',
    fontWeight: '600',
  },
  badgeWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  fvBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: GLASS.warning,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  fvBadgeText: {
    color: '#1B1200',
    fontSize: 11,
    fontWeight: '800',
  },
  devFeedback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(0,0,0,0.34)',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  devFeedbackText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 11.5,
    lineHeight: 16,
  },
  devActionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  powerBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  powerBarLabel: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontWeight: '700',
    marginRight: 2,
  },
  powerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  powerPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});
