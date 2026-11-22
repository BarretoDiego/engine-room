import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Brightness from 'expo-brightness';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { RingGauge, Sparkline } from '../components/Charts';
import {
  ActionButton,
  ActionOrb,
  Badge,
  ErrorBanner,
  GlassCard,
  ProgressBar,
  SectionTitle,
  StatusDot,
} from '../components/GlassUI';
import { FileVaultUnlockModal } from '../components/Modals';
import {
  fetchLanDevices,
  runAgentCommand,
  runLanDeviceAction,
  wakeLanDevice,
} from '../services/api';
import {
  clearS24AppCache,
  MeshPingResult,
  openAndroidSetting,
  pingMeshNodes,
} from '../services/localDevice';
import { GLASS, NODES, SECTION_THEMES } from '../theme/theme';
import {
  ActionResponse,
  AgentSettings,
  isServerNode,
  LanDevicesResponse,
  NodeId,
  NodeStatusSnapshot,
  ProbeResponse,
  SystemResponse,
} from '../types/homelab';
import {
  clamp,
  formatGB,
  formatMB,
  formatRateKbps,
  formatUptime,
  statusColor,
} from '../utils/format';

interface OverviewScreenProps {
  node: NodeId;
  settings: AgentSettings;
  probe: ProbeResponse | null;
  system: SystemResponse | null;
  history: { cpu: number[]; mem: number[]; net: number[]; gpu: number[] };
  statuses: Record<NodeId, NodeStatusSnapshot>;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpenLanDevices?: () => void;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  runWithSudo: (
    label: string,
    exec: (password: string) => Promise<ActionResponse>
  ) => Promise<void>;
}

const ACCENT = SECTION_THEMES.overview.accent;

export function OverviewScreen({
  node,
  settings,
  probe,
  system,
  history,
  statuses,
  loading,
  error,
  onRefresh,
  onOpenLanDevices,
  onToast,
  runWithSudo,
}: OverviewScreenProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [keepAwake, setKeepAwake] = useState(false);
  const [brightness, setBrightness] = useState(0.5);
  const [meshPing, setMeshPing] = useState<MeshPingResult | null>(null);

  // Contextual WoL / FileVault recovery state (for homelab & mac when offline)
  const [recoveryBusy, setRecoveryBusy] = useState<'wol' | 'filevault' | null>(null);
  const [recoveryFeedback, setRecoveryFeedback] = useState<{
    text: string;
    kind: 'info' | 'success' | 'error';
  } | null>(null);
  const [fvModalOpen, setFvModalOpen] = useState(false);

  // RPi LAN devices summary card state
  const [lanSummary, setLanSummary] = useState<LanDevicesResponse | null>(null);
  const [lanSummaryLoading, setLanSummaryLoading] = useState(false);

  // Reset recovery banner cleanly when switching nodes (render-time state adjustment)
  const [prevNode, setPrevNode] = useState(node);
  if (prevNode !== node) {
    setPrevNode(node);
    setRecoveryFeedback(null);
    setRecoveryBusy(null);
  }

  useEffect(() => {
    if (node === 's24') {
      Brightness.getBrightnessAsync()
        .then((b) => {
          if (typeof b === 'number' && b >= 0) setBrightness(b);
        })
        .catch(() => {});
    }
  }, [node]);

  const loadLanSummary = useCallback(async () => {
    setLanSummaryLoading(true);
    try {
      const res = await fetchLanDevices(settings, { scan: false });
      setLanSummary(res);
    } catch {
      // Non-blocking quick summary
    } finally {
      setLanSummaryLoading(false);
    }
  }, [settings]);

  useEffect(() => {
    if (node !== 'rpi') return;
    let active = true;
    const run = async () => {
      await Promise.resolve();
      if (active) await loadLanSummary();
    };
    run();
    return () => {
      active = false;
    };
  }, [node, loadLanSummary]);

  const copyText = useCallback(
    async (label: string, value?: string) => {
      if (!value) return;
      await Clipboard.setStringAsync(value);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onToast(`${label} copiado: ${value}`, 'success');
    },
    [onToast]
  );

  const execSystemAction = useCallback(
    async (action: string, label: string, extra?: Record<string, unknown>) => {
      if (!isServerNode(node)) return;
      setBusyAction(action);
      try {
        await runWithSudo(label, async (password) => {
          const res = await runAgentCommand<ActionResponse>(
            node,
            'system-action',
            { action, ...(extra || {}), ...(password ? { password } : {}) },
            settings,
            action === 'brew-upgrade' || action === 'docker-prune' ? 120_000 : 45_000
          );
          return res.data;
        });
        onRefresh();
      } finally {
        setBusyAction(null);
      }
    },
    [node, settings, runWithSudo, onRefresh]
  );

  const confirmPowerAction = useCallback(
    (action: 'suspend' | 'reboot' | 'poweroff') => {
      if (node === 's24') return;
      const hostName = NODES[node].name;
      const meta = {
        suspend: {
          title: `Suspender ${hostName}?`,
          message:
            node === 'rpi'
              ? 'O Raspberry Pi entrará em suspensão e deixará de responder ao WoL/LAN.'
              : `${hostName} entrará em suspensão e ficará inacessível até ser acordado via Raspberry Pi.`,
          button: 'Suspender',
          label: `Suspender ${hostName}`,
        },
        reboot: {
          title: `Reiniciar ${hostName}?`,
          message:
            node === 'mac'
              ? 'O Mac mini será reiniciado. Se o FileVault estiver ativo, poderá exigir desbloqueio SSH pré-boot.'
              : `${hostName} será reiniciado e ficará offline por alguns instantes.`,
          button: 'Reiniciar',
          label: `Reiniciar ${hostName}`,
        },
        poweroff: {
          title: `Desligar ${hostName}?`,
          message:
            node === 'rpi'
              ? 'O Raspberry Pi será desligado completamente e exigirá religar a alimentação física!'
              : `${hostName} será desligado completamente.`,
          button: 'Desligar',
          label: `Desligar ${hostName}`,
        },
      }[action];

      Alert.alert(meta.title, meta.message, [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: meta.button,
          style: 'destructive',
          onPress: () => execSystemAction(action, meta.label),
        },
      ]);
    },
    [node, execSystemAction]
  );

  const execSimpleCommand = useCallback(
    async (cmd: string, label: string) => {
      if (!isServerNode(node)) return;
      setBusyAction(cmd);
      try {
        const res = await runAgentCommand<ActionResponse>(node, cmd, {}, settings, 20_000);
        if (res.data?.ok === false) {
          onToast(`${label}: ${res.data.output || res.data.error || 'falhou'}`, 'error');
        } else {
          onToast(`${label}: concluído`, 'success');
        }
        onRefresh();
      } catch (e) {
        onToast(`${label}: ${e instanceof Error ? e.message : 'erro'}`, 'error');
      } finally {
        setBusyAction(null);
      }
    },
    [node, settings, onRefresh, onToast]
  );

  const handleWakeManagedHost = useCallback(
    async (targetId: 'homelab' | 'mac', fromRecoveryCard = false) => {
      const targetName = NODES[targetId].name;
      if (fromRecoveryCard) {
        setRecoveryBusy('wol');
        setRecoveryFeedback({
          text: `Enviando pacote Wake-on-LAN para ${targetName} via Raspberry Pi e aguardando resposta...`,
          kind: 'info',
        });
      } else {
        setBusyAction(`wake-${targetId}`);
      }
      try {
        const res = await wakeLanDevice(
          { deviceId: targetId, wait: true, waitTimeout: 35 },
          settings
        );
        if (!res.ok) {
          const errText = res.error || res.output || `Falha ao acordar ${targetName}`;
          if (fromRecoveryCard) setRecoveryFeedback({ text: errText, kind: 'error' });
          onToast(errText, 'error');
          return;
        }
        const pkts = res.packetsSent ?? 1;
        const msg = res.onlineAfterWait
          ? `${targetName} acordou em ${res.waitedSec ?? 0}s (${pkts} pacotes WoL)!`
          : `WoL enviado (${pkts} pacotes via RPi). ${targetName} ainda está inicializando...`;
        if (fromRecoveryCard) {
          setRecoveryFeedback({
            text: msg,
            kind: res.onlineAfterWait ? 'success' : 'info',
          });
        }
        onToast(msg, res.onlineAfterWait ? 'success' : 'info');
        onRefresh();
        if (node === 'rpi') {
          loadLanSummary();
        }
      } catch (e) {
        const errText = e instanceof Error ? e.message : 'Erro ao contatar Raspberry Pi';
        if (fromRecoveryCard) setRecoveryFeedback({ text: errText, kind: 'error' });
        onToast(`WoL ${targetName}: ${errText}`, 'error');
      } finally {
        if (fromRecoveryCard) setRecoveryBusy(null);
        else setBusyAction(null);
      }
    },
    [settings, onToast, onRefresh, node, loadLanSummary]
  );

  const handleFileVaultUnlock = useCallback(
    async (password: string, username?: string) => {
      setRecoveryBusy('filevault');
      setRecoveryFeedback({
        text: 'Conectando via SSH pré-boot pelo Raspberry Pi para destravar o FileVault...',
        kind: 'info',
      });
      try {
        const res = await runLanDeviceAction(
          {
            deviceId: 'mac',
            action: 'unlock-filevault',
            password,
            ...(username ? { username } : {}),
          },
          settings
        );
        setFvModalOpen(false);
        if (res.ok && res.unlocked !== false) {
          const msg =
            res.output ||
            'FileVault desbloqueado! O macOS está inicializando e o agente subirá em breve.';
          setRecoveryFeedback({ text: msg, kind: 'success' });
          onToast(msg, 'success');
          onRefresh();
        } else {
          const errMsg = res.error || res.output || 'Não foi possível desbloquear o FileVault';
          setRecoveryFeedback({ text: errMsg, kind: 'error' });
          onToast(errMsg, 'error');
        }
      } catch (e) {
        setFvModalOpen(false);
        const errMsg = e instanceof Error ? e.message : 'Erro ao desbloquear FileVault';
        setRecoveryFeedback({ text: errMsg, kind: 'error' });
        onToast(errMsg, 'error');
      } finally {
        setRecoveryBusy(null);
      }
    },
    [settings, onToast, onRefresh]
  );

  const handleToggleKeepAwake = async () => {
    try {
      if (keepAwake) {
        await deactivateKeepAwake('homelab_s24');
        setKeepAwake(false);
        onToast('Tela volta a suspender normalmente', 'info');
      } else {
        await activateKeepAwakeAsync('homelab_s24');
        setKeepAwake(true);
        onToast('Keep Awake ativado no Galaxy S24', 'success');
      }
    } catch {
      onToast('Não foi possível alterar Keep Awake', 'error');
    }
  };

  const handleSetBrightness = async (next: number) => {
    const val = clamp(next, 0.05, 1);
    setBrightness(val);
    try {
      await Brightness.setBrightnessAsync(val);
    } catch {
      // ignore
    }
  };

  const handleClearS24Cache = async () => {
    setBusyAction('clear-cache');
    try {
      const res = await clearS24AppCache();
      onToast(
        res.ok
          ? `Cache limpo (${res.freedMB.toFixed(2)} MB liberados)`
          : 'Não foi possível limpar o cache',
        res.ok ? 'success' : 'error'
      );
      onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handlePingMesh = async () => {
    setBusyAction('ping-mesh');
    try {
      const res = await pingMeshNodes(settings);
      setMeshPing(res);
      onToast(
        `Lab: ${res.homelab.online ? `${res.homelab.latencyMs}ms` : 'off'} · Mac: ${res.mac.online ? `${res.mac.latencyMs}ms` : 'off'} · RPi: ${res.rpi.online ? `${res.rpi.latencyMs}ms` : 'off'}`,
        res.homelab.online || res.mac.online || res.rpi.online ? 'success' : 'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const m = probe?.metrics;
  const memPct =
    m?.memTotalMB && m?.memUsedMB != null ? (m.memUsedMB / m.memTotalMB) * 100 : 0;
  const cpuPct = m?.cpuPercent ?? 0;
  const failedTotal =
    (m?.failedSystem ?? system?.failedSystem ?? 0) +
    (m?.failedUser ?? system?.failedUser ?? 0);

  // Health score calculation (0-100)
  let healthScore = 100;
  if (node === 's24') {
    if (memPct > 85) healthScore -= 18;
    else if (memPct > 75) healthScore -= 8;
    if ((m?.batteryLevel ?? 100) < 15) healthScore -= 20;
    if (m?.thermalStatus && !['none', 'light'].includes(m.thermalStatus)) healthScore -= 20;
    if (!m?.tailscaleIP) healthScore -= 10;
  } else {
    if (!statuses[node].online) healthScore = 0;
    else {
      if (cpuPct > 85) healthScore -= 18;
      else if (cpuPct > 70) healthScore -= 8;
      if (memPct > 88) healthScore -= 20;
      else if (memPct > 78) healthScore -= 10;
      if (failedTotal > 0) healthScore -= Math.min(25, failedTotal * 10);
      if (system?.rebootRequired) healthScore -= 8;
    }
  }
  healthScore = clamp(healthScore, 0, 100);
  const healthColor =
    healthScore >= 85 ? GLASS.success : healthScore >= 60 ? GLASS.warning : GLASS.danger;

  const disks = m?.disks || [];
  const mainDisk = disks[0];
  const mainDiskPct =
    mainDisk && mainDisk.totalGB > 0 ? (mainDisk.usedGB / mainDisk.totalGB) * 100 : 0;
  const netTotalKbps = (m?.rxKbps || 0) + (m?.txKbps || 0);

  const showOfflineRecovery =
    (node === 'homelab' || node === 'mac') && (!statuses[node].online || Boolean(error));

  const lanDevices = lanSummary?.devices || [];
  const lanOnlineCount = lanDevices.filter((d) => d.online).length;
  const lanOfflineCount = lanDevices.length - lanOnlineCount;
  const lanFilevaultLocked = lanDevices.some((d) => d.filevaultLocked);

  return (
    <>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={ACCENT} />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={onRefresh} /> : null}

        {/* Contextual Recovery Card when Home Lab or Mac mini is offline */}
        {showOfflineRecovery ? (
          <GlassCard strong style={styles.recoveryCard}>
            <View style={styles.rowBetween}>
              <View style={styles.rowGap}>
                <Ionicons name="power" size={18} color={GLASS.warning} />
                <Text style={styles.cardTitle}>
                  Recuperação · {NODES[node].name}
                </Text>
              </View>
              <Badge
                label={statuses.rpi.online ? 'RPi Online' : 'RPi Fallback'}
                color={statuses.rpi.online ? GLASS.success : GLASS.warning}
              />
            </View>
            <Text style={styles.recoveryDesc}>
              {node === 'mac'
                ? 'O Mac mini parece suspenso, desligado ou aguardando desbloqueio do FileVault após reinicialização.'
                : 'O Home Lab está offline ou suspenso. Você pode enviar um pacote Wake-on-LAN diretamente pelo Raspberry Pi.'}
            </Text>

            {recoveryFeedback ? (
              <View
                style={[
                  styles.recoveryFeedbackBox,
                  {
                    borderColor:
                      recoveryFeedback.kind === 'success'
                        ? `${GLASS.success}66`
                        : recoveryFeedback.kind === 'error'
                          ? `${GLASS.danger}66`
                          : `${ACCENT}55`,
                  },
                ]}
              >
                <StatusDot
                  color={
                    recoveryFeedback.kind === 'success'
                      ? GLASS.success
                      : recoveryFeedback.kind === 'error'
                        ? GLASS.danger
                        : ACCENT
                  }
                  size={7}
                  pulse={recoveryBusy !== null}
                />
                <Text style={styles.recoveryFeedbackText}>{recoveryFeedback.text}</Text>
              </View>
            ) : null}

            <View style={styles.recoveryBtns}>
              <ActionButton
                label={
                  recoveryBusy === 'wol'
                    ? 'Acordando e aguardando...'
                    : 'Acordar via Raspberry Pi (WoL)'
                }
                icon="power-outline"
                color={GLASS.success}
                busy={recoveryBusy === 'wol'}
                disabled={recoveryBusy !== null}
                onPress={() => handleWakeManagedHost(node, true)}
              />
              {node === 'mac' ? (
                <ActionButton
                  label="Desbloquear FileVault (SSH pré-boot)"
                  icon="lock-open-outline"
                  color={GLASS.warning}
                  busy={recoveryBusy === 'filevault'}
                  disabled={recoveryBusy !== null}
                  onPress={() => setFvModalOpen(true)}
                />
              ) : null}
            </View>
          </GlassCard>
        ) : null}

        {/* Hero Health Card */}
        <GlassCard strong style={styles.heroCard}>
          <View style={styles.heroRow}>
            <RingGauge
              value={healthScore}
              size={88}
              strokeWidth={8}
              color={healthColor}
              centerText={`${Math.round(healthScore)}%`}
              subLabel="saúde"
            />
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.heroTitleRow}>
                <Text style={styles.heroTitle} numberOfLines={1}>
                  {probe?.hostname || NODES[node].name}
                </Text>
                {probe?.viaProxy ? <Badge label="PROXY" color={GLASS.warning} /> : null}
              </View>
              <Text style={styles.heroSub} numberOfLines={1}>
                {m?.osName || NODES[node].subtitle}
              </Text>
              <View style={styles.heroChips}>
                <View style={styles.miniChip}>
                  <Ionicons name="time-outline" size={12} color={ACCENT} />
                  <Text style={styles.miniChipText}>
                    {formatUptime(probe?.uptimeSeconds)}
                  </Text>
                </View>
                {node === 's24' ? (
                  <View style={styles.miniChip}>
                    <Ionicons
                      name="thermometer-outline"
                      size={12}
                      color={statusColor(m?.thermalStatus)}
                    />
                    <Text style={styles.miniChipText}>
                      {(m?.thermalStatus || 'none').toUpperCase()}
                    </Text>
                  </View>
                ) : m?.loads?.length ? (
                  <View style={styles.miniChip}>
                    <Ionicons name="speedometer-outline" size={12} color={ACCENT} />
                    <Text style={styles.miniChipText}>
                      load {m.loads[0].toFixed(2)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          </View>

          {/* Alerts strip */}
          {(failedTotal > 0 || system?.rebootRequired || (system?.securityUpdates || 0) > 0) && (
            <View style={styles.alertStrip}>
              {failedTotal > 0 ? (
                <Badge label={`${failedTotal} unidade(s) falha(s)`} color={GLASS.danger} />
              ) : null}
              {system?.rebootRequired ? (
                <Badge label="Reinicialização pendente" color={GLASS.warning} />
              ) : null}
              {(system?.securityUpdates || 0) > 0 ? (
                <Badge label={`${system?.securityUpdates} seg. updates`} color={GLASS.info} />
              ) : null}
            </View>
          )}
        </GlassCard>

        {/* RPi LAN Devices Quick Card / Shortcut */}
        {node === 'rpi' ? (
          <GlassCard strong onPress={onOpenLanDevices} style={styles.lanShortcutCard}>
            <View style={styles.rowBetween}>
              <View style={styles.rowGap}>
                <View style={styles.lanIconBadge}>
                  <Ionicons name="git-network-outline" size={19} color={GLASS.success} />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Dispositivos da LAN</Text>
                  <Text style={styles.lanShortcutSub}>
                    {lanSummary?.subnet || '192.168.1.0/24'} · WoL, Energia & FileVault
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={GLASS.textSecondary} />
            </View>

            <View style={styles.lanCountRow}>
              <View style={styles.lanCountChip}>
                <StatusDot color={GLASS.success} size={7} pulse={lanOnlineCount > 0} />
                <Text style={styles.lanCountText}>
                  {lanSummaryLoading && lanDevices.length === 0
                    ? 'Carregando...'
                    : `${lanOnlineCount} online`}
                </Text>
              </View>
              <View style={styles.lanCountChip}>
                <StatusDot color={GLASS.textMuted} size={7} />
                <Text style={styles.lanCountText}>{lanOfflineCount} offline</Text>
              </View>
              {lanFilevaultLocked ? (
                <Badge label="FileVault travado" color={GLASS.warning} />
              ) : null}
            </View>
          </GlassCard>
        ) : null}

        {/* 2x2 Metric Grid with SVG Sparklines */}
        <View style={styles.grid}>
          {/* Card 1: CPU or RAM on S24 */}
          <GlassCard style={styles.metricCard} padding={14}>
            <View style={styles.metricHeader}>
              <Text style={styles.metricLabel}>
                {node === 's24' ? 'RAM ATIVA' : 'CPU'}
              </Text>
              <Ionicons
                name={node === 's24' ? 'albums-outline' : 'hardware-chip-outline'}
                size={15}
                color={ACCENT}
              />
            </View>
            <Text style={styles.metricValue}>
              {node === 's24' ? `${Math.round(memPct)}%` : `${Math.round(cpuPct)}%`}
            </Text>
            <Text style={styles.metricMeta} numberOfLines={1}>
              {node === 's24'
                ? `${formatMB(m?.memUsedMB)} / ${formatMB(m?.memTotalMB)}`
                : `${m?.cpuCores || '—'} cores${m?.cpuTemp != null ? ` · ${Math.round(m.cpuTemp)}°C` : ''}`}
            </Text>
            <View style={styles.sparkWrap}>
              <Sparkline
                data={node === 's24' ? history.mem : history.cpu}
                color={ACCENT}
                width={132}
                height={34}
                maxValue={100}
              />
            </View>
          </GlassCard>

          {/* Card 2: Memory or Battery on S24 */}
          <GlassCard style={styles.metricCard} padding={14}>
            <View style={styles.metricHeader}>
              <Text style={styles.metricLabel}>
                {node === 's24' ? 'BATERIA' : 'MEMÓRIA'}
              </Text>
              <Ionicons
                name={node === 's24' ? 'battery-charging-outline' : 'albums-outline'}
                size={15}
                color="#A6F7B8"
              />
            </View>
            <Text style={styles.metricValue}>
              {node === 's24'
                ? m?.batteryLevel != null && m.batteryLevel >= 0
                  ? `${Math.round(m.batteryLevel)}%`
                  : '—'
                : `${Math.round(memPct)}%`}
            </Text>
            <Text style={styles.metricMeta} numberOfLines={1}>
              {node === 's24'
                ? `${m?.batteryTempC ? `${m.batteryTempC.toFixed(1)}°C · ` : ''}${m?.batteryPlugged || 'Bateria'}`
                : `${formatMB(m?.memUsedMB)} / ${formatMB(m?.memTotalMB)}`}
            </Text>
            <View style={styles.sparkWrap}>
              <Sparkline
                data={node === 's24' ? history.gpu : history.mem}
                color="#A6F7B8"
                width={132}
                height={34}
                maxValue={100}
              />
            </View>
          </GlassCard>

          {/* Card 3: GPU or Storage on S24 */}
          <GlassCard style={styles.metricCard} padding={14}>
            <View style={styles.metricHeader}>
              <Text style={styles.metricLabel}>
                {node === 's24' ? 'ARMAZENAMENTO' : m?.gpu?.name ? 'GPU' : 'DISCO /'}
              </Text>
              <Ionicons
                name={node === 's24' ? 'save-outline' : m?.gpu?.name ? 'flash-outline' : 'disc-outline'}
                size={15}
                color="#FFB0C8"
              />
            </View>
            <Text style={styles.metricValue}>
              {node === 's24'
                ? `${Math.round(mainDiskPct)}%`
                : m?.gpu?.name
                  ? `${Math.round(m.gpu.util ?? 0)}%`
                  : `${Math.round(mainDiskPct)}%`}
            </Text>
            <Text style={styles.metricMeta} numberOfLines={1}>
              {node === 's24'
                ? `${formatGB(mainDisk?.usedGB)} / ${formatGB(mainDisk?.totalGB)}`
                : m?.gpu?.name
                  ? `${m.gpu.temp != null ? `${Math.round(m.gpu.temp)}°C · ` : ''}${formatMB(m.gpu.memUsedMB)}`
                  : `${formatGB(mainDisk?.usedGB)} / ${formatGB(mainDisk?.totalGB)}`}
            </Text>
            <View style={styles.sparkWrap}>
              <Sparkline
                data={m?.gpu?.name ? history.gpu : [mainDiskPct, mainDiskPct]}
                color="#FFB0C8"
                width={132}
                height={34}
                maxValue={100}
              />
            </View>
          </GlassCard>

          {/* Card 4: Network or Mesh Latency on S24 */}
          <GlassCard style={styles.metricCard} padding={14}>
            <View style={styles.metricHeader}>
              <Text style={styles.metricLabel}>
                {node === 's24' ? 'TAILSCALE MESH' : 'REDE'}
              </Text>
              <Ionicons name="swap-vertical-outline" size={15} color="#FFC98A" />
            </View>
            <Text style={styles.metricValue} numberOfLines={1}>
              {node === 's24'
                ? m?.tailscaleIP
                  ? 'ATIVO'
                  : 'OFF'
                : formatRateKbps(netTotalKbps)}
            </Text>
            <Text style={styles.metricMeta} numberOfLines={1}>
              {node === 's24'
                ? m?.tailscaleIP || m?.networkType || 'Sem túnel'
                : `↓ ${formatRateKbps(m?.rxKbps)} · ↑ ${formatRateKbps(m?.txKbps)}`}
            </Text>
            <View style={styles.sparkWrap}>
              <Sparkline
                data={history.net}
                color="#FFC98A"
                width={132}
                height={34}
              />
            </View>
          </GlassCard>
        </View>

        {/* Quick Action Orbs */}
        <SectionTitle title="Ações Rápidas" accent={ACCENT} />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.orbRow}
        >
          {node === 'homelab' ? (
            <>
              <ActionOrb
                icon="water-outline"
                label="Limpar Cache"
                accent={ACCENT}
                busy={busyAction === 'drop-caches'}
                onPress={() => execSystemAction('drop-caches', 'Limpar Cache')}
              />
              <ActionOrb
                icon="tv-outline"
                label="Reiniciar RDP"
                accent={ACCENT}
                busy={busyAction === 'restart-sharing'}
                onPress={() => execSystemAction('restart-sharing', 'Reiniciar RDP')}
              />
              <ActionOrb
                icon="cube-outline"
                label="Docker Prune"
                accent={ACCENT}
                busy={busyAction === 'docker-prune'}
                onPress={() => execSystemAction('docker-prune', 'Docker Prune')}
              />
              <ActionOrb
                icon="bandage-outline"
                label="Reset Falhas"
                accent={ACCENT}
                busy={busyAction === 'reset-failed'}
                onPress={() => execSystemAction('reset-failed', 'Resetar Falhas')}
              />
              <ActionOrb
                icon="lock-open-outline"
                label="Desbloquear"
                accent={ACCENT}
                busy={busyAction === 'unlock-screen'}
                onPress={() => execSimpleCommand('unlock-screen', 'Desbloquear Tela')}
              />
              <ActionOrb
                icon="moon-outline"
                label="Suspender"
                accent={GLASS.warning}
                busy={busyAction === 'suspend'}
                onPress={() => confirmPowerAction('suspend')}
              />
              <ActionOrb
                icon="refresh-circle-outline"
                label="Reiniciar"
                accent={GLASS.warning}
                busy={busyAction === 'reboot'}
                onPress={() => confirmPowerAction('reboot')}
              />
              <ActionOrb
                icon="power-outline"
                label="Desligar"
                accent={ACCENT}
                danger
                busy={busyAction === 'poweroff'}
                onPress={() => confirmPowerAction('poweroff')}
              />
            </>
          ) : null}

          {node === 'rpi' ? (
            <>
              <ActionOrb
                icon="power-outline"
                label="Acordar Lab"
                accent="#4ADE80"
                busy={busyAction === 'wake-homelab'}
                onPress={() => handleWakeManagedHost('homelab', false)}
              />
              <ActionOrb
                icon="desktop-outline"
                label="Acordar Mac"
                accent="#5CE1FF"
                busy={busyAction === 'wake-mac'}
                onPress={() => handleWakeManagedHost('mac', false)}
              />
              <ActionOrb
                icon="git-network-outline"
                label="Dispositivos"
                accent="#FFB0C8"
                onPress={() => onOpenLanDevices?.()}
              />
              <ActionOrb
                icon="water-outline"
                label="Limpar Cache"
                accent={ACCENT}
                busy={busyAction === 'drop-caches'}
                onPress={() => execSystemAction('drop-caches', 'Limpar Cache')}
              />
              <ActionOrb
                icon="cube-outline"
                label="Docker Prune"
                accent={ACCENT}
                busy={busyAction === 'docker-prune'}
                onPress={() => execSystemAction('docker-prune', 'Docker Prune')}
              />
              <ActionOrb
                icon="bandage-outline"
                label="Reset Falhas"
                accent={ACCENT}
                busy={busyAction === 'reset-failed'}
                onPress={() => execSystemAction('reset-failed', 'Resetar Falhas')}
              />
              <ActionOrb
                icon="moon-outline"
                label="Suspender"
                accent={GLASS.warning}
                busy={busyAction === 'suspend'}
                onPress={() => confirmPowerAction('suspend')}
              />
              <ActionOrb
                icon="refresh-circle-outline"
                label="Reiniciar"
                accent={GLASS.warning}
                busy={busyAction === 'reboot'}
                onPress={() => confirmPowerAction('reboot')}
              />
              <ActionOrb
                icon="power-outline"
                label="Desligar"
                accent={ACCENT}
                danger
                busy={busyAction === 'poweroff'}
                onPress={() => confirmPowerAction('poweroff')}
              />
            </>
          ) : null}

          {node === 'mac' ? (
            <>
              <ActionOrb
                icon="globe-outline"
                label="Limpar DNS"
                accent={ACCENT}
                busy={busyAction === 'flush-dns'}
                onPress={() => execSystemAction('flush-dns', 'Flush DNS')}
              />
              <ActionOrb
                icon="beer-outline"
                label="Brew Upgrade"
                accent={ACCENT}
                busy={busyAction === 'brew-upgrade'}
                onPress={() => execSystemAction('brew-upgrade', 'Homebrew Upgrade')}
              />
              <ActionOrb
                icon="cube-outline"
                label="Docker Prune"
                accent={ACCENT}
                busy={busyAction === 'docker-prune'}
                onPress={() => execSystemAction('docker-prune', 'Docker Prune')}
              />
              <ActionOrb
                icon="copy-outline"
                label="Copiar IP"
                accent={ACCENT}
                onPress={() =>
                  copyText(
                    'Tailscale IP',
                    m?.tailscaleIP || settings.macUrl.replace(/^https?:\/\//, '').split(':')[0]
                  )
                }
              />
              <ActionOrb
                icon="lock-open-outline"
                label="FileVault"
                accent={GLASS.warning}
                busy={recoveryBusy === 'filevault'}
                onPress={() => setFvModalOpen(true)}
              />
              <ActionOrb
                icon="moon-outline"
                label="Suspender"
                accent={GLASS.warning}
                busy={busyAction === 'suspend'}
                onPress={() => confirmPowerAction('suspend')}
              />
              <ActionOrb
                icon="refresh-circle-outline"
                label="Reiniciar"
                accent={GLASS.warning}
                busy={busyAction === 'reboot'}
                onPress={() => confirmPowerAction('reboot')}
              />
              <ActionOrb
                icon="power-outline"
                label="Desligar"
                accent={ACCENT}
                danger
                busy={busyAction === 'poweroff'}
                onPress={() => confirmPowerAction('poweroff')}
              />
            </>
          ) : null}

          {node === 's24' ? (
            <>
              <ActionOrb
                icon={keepAwake ? 'sunny' : 'sunny-outline'}
                label={keepAwake ? 'Tela Ativa' : 'Keep Awake'}
                accent={ACCENT}
                active={keepAwake}
                onPress={handleToggleKeepAwake}
              />
              <ActionOrb
                icon="sparkles-outline"
                label="Limpar Cache"
                accent={ACCENT}
                busy={busyAction === 'clear-cache'}
                onPress={handleClearS24Cache}
              />
              <ActionOrb
                icon="pulse-outline"
                label="Ping Mesh"
                accent={ACCENT}
                busy={busyAction === 'ping-mesh'}
                onPress={handlePingMesh}
              />
              <ActionOrb
                icon="git-network-outline"
                label="Dispositivos"
                accent="#FFB0C8"
                onPress={() => onOpenLanDevices?.()}
              />
              <ActionOrb
                icon="shield-outline"
                label="Tailscale"
                accent={ACCENT}
                onPress={() => openAndroidSetting('tailscale')}
              />
              <ActionOrb
                icon="wifi-outline"
                label="Wi-Fi"
                accent={ACCENT}
                onPress={() => openAndroidSetting('wifi')}
              />
              <ActionOrb
                icon="battery-half-outline"
                label="Bateria"
                accent={ACCENT}
                onPress={() => openAndroidSetting('battery')}
              />
            </>
          ) : null}
        </ScrollView>

        {/* S24 Brightness Control Card */}
        {node === 's24' ? (
          <GlassCard style={{ marginTop: 12 }}>
            <View style={styles.rowBetween}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="sunny" size={17} color="#FFC98A" />
                <Text style={styles.cardTitle}>Brilho da Tela (Galaxy S24)</Text>
              </View>
              <Text style={styles.monoStrong}>{Math.round(brightness * 100)}%</Text>
            </View>
            <View style={styles.brightRow}>
              <TouchableOpacity
                onPress={() => handleSetBrightness(brightness - 0.1)}
                style={styles.brightStepBtn}
              >
                <Ionicons name="remove" size={16} color="#FFF" />
              </TouchableOpacity>
              {[0.15, 0.35, 0.55, 0.78, 1.0].map((level) => {
                const active = Math.abs(brightness - level) < 0.11;
                return (
                  <TouchableOpacity
                    key={level}
                    onPress={() => handleSetBrightness(level)}
                    style={[
                      styles.brightPill,
                      active && {
                        backgroundColor: 'rgba(255, 201, 138, 0.28)',
                        borderColor: '#FFC98A',
                      },
                    ]}
                  >
                    <Text style={[styles.brightPillText, active && { color: '#FFC98A' }]}>
                      {Math.round(level * 100)}%
                    </Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                onPress={() => handleSetBrightness(brightness + 0.1)}
                style={styles.brightStepBtn}
              >
                <Ionicons name="add" size={16} color="#FFF" />
              </TouchableOpacity>
            </View>
          </GlassCard>
        ) : null}

        {/* S24 Mesh Quick Status Card */}
        {node === 's24' && meshPing ? (
          <GlassCard style={{ marginTop: 12 }}>
            <Text style={styles.cardTitle}>Latência Tailscale Mesh</Text>
            <View style={{ gap: 8, marginTop: 10 }}>
              <View style={styles.rowBetween}>
                <View style={styles.rowGap}>
                  <StatusDot color={meshPing.homelab.online ? GLASS.success : GLASS.danger} />
                  <Text style={styles.rowLabel}>Home Lab (Ubuntu)</Text>
                </View>
                <Text style={styles.monoStrong}>
                  {meshPing.homelab.online
                    ? `${meshPing.homelab.latencyMs}ms${meshPing.homelab.viaProxy ? ' · proxy' : ''}`
                    : 'Offline'}
                </Text>
              </View>
              <View style={styles.rowBetween}>
                <View style={styles.rowGap}>
                  <StatusDot color={meshPing.mac.online ? GLASS.success : GLASS.danger} />
                  <Text style={styles.rowLabel}>Mac mini (M4)</Text>
                </View>
                <Text style={styles.monoStrong}>
                  {meshPing.mac.online ? `${meshPing.mac.latencyMs}ms` : 'Offline'}
                </Text>
              </View>
              <View style={styles.rowBetween}>
                <View style={styles.rowGap}>
                  <StatusDot color={meshPing.rpi.online ? GLASS.success : GLASS.danger} />
                  <Text style={styles.rowLabel}>Raspberry Pi (DiegoRPi)</Text>
                </View>
                <Text style={styles.monoStrong}>
                  {meshPing.rpi.online
                    ? `${meshPing.rpi.latencyMs}ms${meshPing.rpi.viaProxy ? ' · proxy' : ''}`
                    : 'Offline'}
                </Text>
              </View>
            </View>
          </GlassCard>
        ) : null}

        {/* Disks / Storage */}
        {disks.length > 0 ? (
          <>
            <SectionTitle title="Armazenamento" accent={ACCENT} />
            <GlassCard>
              <View style={{ gap: 14 }}>
                {disks.map((d) => {
                  const pct = d.totalGB > 0 ? (d.usedGB / d.totalGB) * 100 : 0;
                  const barColor =
                    pct > 88 ? GLASS.danger : pct > 75 ? GLASS.warning : ACCENT;
                  return (
                    <View key={d.mount} style={{ gap: 6 }}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.monoLabel}>{d.mount}</Text>
                        <Text style={styles.monoMeta}>
                          {formatGB(d.usedGB)} / {formatGB(d.totalGB)} ({Math.round(pct)}%)
                        </Text>
                      </View>
                      <ProgressBar percent={pct} color={barColor} height={8} />
                    </View>
                  );
                })}
              </View>
            </GlassCard>
          </>
        ) : null}

        {/* Remote Access & Tailscale */}
        <SectionTitle title="Acesso Remoto & Endereços" accent={ACCENT} />
        <GlassCard>
          <View style={{ gap: 10 }}>
            <TouchableOpacity
              style={styles.rowBetween}
              onPress={() => copyText('Tailscale IP', m?.tailscaleIP)}
            >
              <View style={styles.rowGap}>
                <Ionicons name="shield-checkmark-outline" size={16} color={ACCENT} />
                <Text style={styles.rowLabel}>Tailscale IP</Text>
              </View>
              <View style={styles.rowGap}>
                <Text style={styles.monoStrong}>{m?.tailscaleIP || '—'}</Text>
                {m?.tailscaleIP ? (
                  <Ionicons name="copy-outline" size={14} color={GLASS.textMuted} />
                ) : null}
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.rowBetween}
              onPress={() => copyText('LAN IP', m?.lanIP)}
            >
              <View style={styles.rowGap}>
                <Ionicons name="wifi-outline" size={16} color="#A6F7B8" />
                <Text style={styles.rowLabel}>IP Local (LAN)</Text>
              </View>
              <View style={styles.rowGap}>
                <Text style={styles.monoStrong}>{m?.lanIP || '—'}</Text>
                {m?.lanIP ? (
                  <Ionicons name="copy-outline" size={14} color={GLASS.textMuted} />
                ) : null}
              </View>
            </TouchableOpacity>

            {node === 'homelab' ? (
              <View style={styles.rowBetween}>
                <View style={styles.rowGap}>
                  <Ionicons name="desktop-outline" size={16} color="#FFB0C8" />
                  <Text style={styles.rowLabel}>Remote Desktop (RDP)</Text>
                </View>
                <Badge
                  label={probe?.remoteDesktopActive ? 'Ativo' : 'Inativo'}
                  color={probe?.remoteDesktopActive ? GLASS.success : GLASS.textMuted}
                />
              </View>
            ) : null}

            {m?.containers != null ? (
              <View style={styles.rowBetween}>
                <View style={styles.rowGap}>
                  <Ionicons name="cube-outline" size={16} color="#A9DCFF" />
                  <Text style={styles.rowLabel}>Containers em execução</Text>
                </View>
                <Text style={styles.monoStrong}>{m.containers}</Text>
              </View>
            ) : null}
          </View>
        </GlassCard>

        {/* Updates & Power Profile */}
        {node !== 's24' && system ? (
          <>
            <SectionTitle title="Sistema & Atualizações" accent={ACCENT} />
            <GlassCard>
              <View style={{ gap: 12 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.rowLabel}>Pacotes pendentes</Text>
                  <View style={styles.rowGap}>
                    <Badge
                      label={`${system.updates ?? 0} updates`}
                      color={(system.updates || 0) > 0 ? GLASS.warning : GLASS.success}
                    />
                    {(system.securityUpdates || 0) > 0 ? (
                      <Badge
                        label={`${system.securityUpdates} seg.`}
                        color={GLASS.danger}
                      />
                    ) : null}
                  </View>
                </View>

                {system.cacheMB != null ? (
                  <View style={styles.rowBetween}>
                    <Text style={styles.rowLabel}>Cache de memória</Text>
                    <Text style={styles.monoStrong}>{formatMB(system.cacheMB)}</Text>
                  </View>
                ) : null}

                {system.powerProfiles && system.powerProfiles.length > 0 ? (
                  <View style={{ gap: 8 }}>
                    <Text style={styles.rowLabel}>Perfil de Energia</Text>
                    <View style={styles.profileRow}>
                      {system.powerProfiles.map((prof) => {
                        const active = system.powerProfile === prof;
                        return (
                          <TouchableOpacity
                            key={prof}
                            onPress={() =>
                              execSystemAction('power-profile', `Perfil: ${prof}`, {
                                profile: prof,
                              })
                            }
                            style={[
                              styles.profilePill,
                              active && {
                                backgroundColor: `${ACCENT}28`,
                                borderColor: ACCENT,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.profileText,
                                active && { color: ACCENT, fontWeight: '800' },
                              ]}
                            >
                              {prof}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            </GlassCard>
          </>
        ) : null}

        {/* Top Processes preview */}
        {m?.top && m.top.length > 0 ? (
          <>
            <SectionTitle title="Top Processos" accent={ACCENT} />
            <GlassCard>
              <View style={{ gap: 10 }}>
                {m.top.slice(0, 5).map((proc) => (
                  <View key={proc.pid} style={styles.rowBetween}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text style={styles.procName} numberOfLines={1}>
                        {proc.name}
                      </Text>
                      <Text style={styles.procPid}>PID {proc.pid}</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={[styles.monoStrong, { color: ACCENT }]}>
                        {proc.cpu.toFixed(1)}% CPU
                      </Text>
                      <Text style={styles.procPid}>{formatMB(proc.memMB)}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </GlassCard>
          </>
        ) : null}
      </ScrollView>

      <FileVaultUnlockModal
        visible={fvModalOpen}
        deviceName="Mac mini"
        loading={recoveryBusy === 'filevault'}
        onCancel={() => setFvModalOpen(false)}
        onSubmit={handleFileVaultUnlock}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 10,
  },
  recoveryCard: {
    gap: 10,
    borderColor: 'rgba(251, 191, 36, 0.42)',
    backgroundColor: 'rgba(251, 191, 36, 0.08)',
  },
  recoveryDesc: {
    color: GLASS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  recoveryFeedbackBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.34)',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  recoveryFeedbackText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 17,
  },
  recoveryBtns: {
    gap: 8,
  },
  lanShortcutCard: {
    gap: 10,
    borderColor: 'rgba(74, 222, 128, 0.32)',
  },
  lanIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(74, 222, 128, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lanShortcutSub: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    marginTop: 1,
  },
  lanCountRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  lanCountChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.26)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  lanCountText: {
    color: GLASS.textSecondary,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroCard: {
    gap: 12,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  heroTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    flexShrink: 1,
  },
  heroSub: {
    color: GLASS.textSecondary,
    fontSize: 12,
  },
  heroChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  miniChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  miniChipText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  alertStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  metricCard: {
    width: '48.4%',
    gap: 3,
  },
  metricHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricLabel: {
    color: GLASS.textMuted,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  metricValue: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  metricMeta: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  sparkWrap: {
    marginTop: 6,
    alignItems: 'center',
    overflow: 'hidden',
  },
  orbRow: {
    gap: 10,
    paddingVertical: 4,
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
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  rowLabel: {
    color: GLASS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  monoLabel: {
    color: '#FFFFFF',
    fontSize: 13,
    fontFamily: 'monospace',
    fontWeight: '700',
  },
  monoMeta: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  monoStrong: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  brightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
  },
  brightStepBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brightPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
  },
  brightPillText: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  profileRow: {
    flexDirection: 'row',
    gap: 8,
  },
  profilePill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
  },
  profileText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  procName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  procPid: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontFamily: 'monospace',
  },
});
