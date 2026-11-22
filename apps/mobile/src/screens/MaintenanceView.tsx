import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Haptics from 'expo-haptics';
import * as IntentLauncher from 'expo-intent-launcher';
import { RingGauge } from '../components/Charts';
import { JobConsoleModal, RecentJobsCard, useJobRunner } from '../components/JobsUI';
import {
  ActionButton,
  Badge,
  EmptyState,
  ErrorBanner,
  GlassCard,
  MONO_FONT,
  ProgressBar,
  SectionTitle,
} from '../components/GlassUI';
import { runAgentCommand } from '../services/api';
import { describeJobOutcome, jobToActionResponse } from '../services/jobs';
import {
  clearS24AppCache,
  getS24Metrics,
  openAndroidSetting,
} from '../services/localDevice';
import { GLASS, NODES, SECTION_THEMES } from '../theme/theme';
import {
  ActionResponse,
  AgentSettings,
  CleanupCategory,
  CleanupRunResponse,
  CleanupScanResponse,
  isServerNode,
  MaintenanceTask,
  NodeId,
  PackageItem,
  PackageManagerInfo,
  PackagesResponse,
  S24NativeMetrics,
} from '../types/homelab';
import { formatGB, formatMB } from '../utils/format';

export interface MaintenanceViewProps {
  mode: 'cleanup' | 'packages';
  node: NodeId;
  settings: AgentSettings;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  runWithSudo: (
    label: string,
    exec: (password: string) => Promise<ActionResponse>
  ) => Promise<void>;
}

const ACCENT = SECTION_THEMES.hardware.accent;
const PAGE_SIZE = 80;
/** How long to wait for a job to fail fast (e.g. sudo password needed) before backgrounding it. */
const EARLY_WAIT_MS = 4000;

type IoniconName = keyof typeof Ionicons.glyphMap;

function resolveIonicon(raw?: string, fallback: IoniconName = 'sparkles-outline'): IoniconName {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (trimmed in Ionicons.glyphMap) {
    return trimmed as IoniconName;
  }
  const s = trimmed.toLowerCase();
  if (s.includes('brew') || s.includes('mug') || s.includes('cup')) return 'cafe-outline';
  if (s.includes('cask') || s.includes('macwindow') || s.includes('app')) return 'apps-outline';
  if (s.includes('mise') || s.includes('wrench') || s.includes('hammer') || s.includes('tool')) {
    return 'construct-outline';
  }
  if (s.includes('npm') || s.includes('node') || s.includes('js')) return 'logo-nodejs';
  if (s.includes('apt') || s.includes('dpkg') || s.includes('shippingbox') || s.includes('pkg')) {
    return 'cube-outline';
  }
  if (s.includes('docker') || s.includes('container') || s.includes('layer')) {
    return 'layers-outline';
  }
  if (s.includes('trash') || s.includes('delete') || s.includes('bin')) return 'trash-outline';
  if (s.includes('memory') || s.includes('ram') || s.includes('cpu') || s.includes('chip')) {
    return 'hardware-chip-outline';
  }
  if (s.includes('dns') || s.includes('network') || s.includes('globe') || s.includes('wifi')) {
    return 'globe-outline';
  }
  if (s.includes('log') || s.includes('journal') || s.includes('doc')) {
    return 'document-text-outline';
  }
  if (s.includes('folder') || s.includes('dir')) return 'folder-outline';
  if (s.includes('download') || s.includes('arrow.down')) return 'cloud-download-outline';
  if (s.includes('xcode') || s.includes('code') || s.includes('chevron') || s.includes('terminal')) {
    return 'code-slash-outline';
  }
  if (s.includes('cache') || s.includes('disk') || s.includes('drive') || s.includes('storage')) {
    return 'server-outline';
  }
  if (s.includes('flame') || s.includes('bolt') || s.includes('flash') || s.includes('speed')) {
    return 'flash-outline';
  }
  if (s.includes('refresh') || s.includes('arrow.triangle') || s.includes('sync')) {
    return 'refresh-outline';
  }
  if (s.includes('sparkle') || s.includes('wand') || s.includes('clean') || s.includes('broom')) {
    return 'sparkles-outline';
  }
  return fallback;
}

function formatReclaimable(mb?: number | null): string {
  if (mb == null || !Number.isFinite(mb) || mb <= 0) return '0 MB';
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb >= 10240 ? 1 : 2)} GB`;
  if (mb < 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(mb)} MB`;
}

function formatScannedTime(scannedAt?: string | number): string | null {
  if (!scannedAt) return null;
  const date =
    typeof scannedAt === 'number'
      ? new Date(scannedAt > 1e12 ? scannedAt : scannedAt * 1000)
      : new Date(scannedAt);
  if (Number.isNaN(date.getTime())) return null;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `Analisado às ${hh}:${mm}`;
}

export function MaintenanceView({
  mode,
  node,
  settings,
  onToast,
  runWithSudo,
}: MaintenanceViewProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [lastOutput, setLastOutput] = useState<{ title: string; text: string } | null>(null);

  // S24 local metrics
  const [s24Metrics, setS24Metrics] = useState<S24NativeMetrics | null>(null);

  // Remote Cleanup state
  const [scanData, setScanData] = useState<CleanupScanResponse | null>(null);
  const [selectedCatIds, setSelectedCatIds] = useState<Record<string, boolean>>({});

  // Remote Packages state
  const [pkgData, setPkgData] = useState<PackagesResponse | null>(null);
  const [selectedManagerId, setSelectedManagerId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [pkgFilter, setPkgFilter] = useState<'all' | 'outdated'>('all');
  const [installName, setInstallName] = useState('');
  // Page size resets whenever the manager / search / filter changes (keyed state, no effect).
  const listKey = `${selectedManagerId}|${searchQuery}|${pkgFilter}`;
  const [limitState, setLimitState] = useState({ key: '', limit: PAGE_SIZE });
  const visibleLimit = limitState.key === listKey ? limitState.limit : PAGE_SIZE;

  // Long actions run as agent jobs (≥ 2.2) with a live log; older agents use /cmd.
  const jobs = useJobRunner(isServerNode(node) ? node : null, settings, onToast);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (node === 's24') {
        const m = await getS24Metrics();
        setS24Metrics(m);
        return;
      }

      if (!isServerNode(node)) return;

      if (mode === 'cleanup') {
        const res = await runAgentCommand<CleanupScanResponse>(
          node,
          'cleanup-scan',
          {},
          settings,
          45_000
        );
        const data = res.data;
        setScanData(data);
        const defaults: Record<string, boolean> = {};
        for (const cat of data.categories || []) {
          defaults[cat.id] = Boolean(cat.safe);
        }
        setSelectedCatIds(defaults);
      } else {
        const res = await runAgentCommand<PackagesResponse>(
          node,
          'packages',
          {},
          settings,
          45_000
        );
        const managers = res.data?.managers || [];
        setPkgData({ managers });
        setSelectedManagerId((prev) =>
          managers.some((m) => m.id === prev) ? prev : managers[0]?.id || ''
        );
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : mode === 'cleanup'
            ? 'Erro ao analisar limpeza'
            : 'Erro ao carregar pacotes'
      );
    } finally {
      setLoading(false);
    }
  }, [mode, node, settings]);

  // The parent keys this view by node + mode, so per-node UI state starts fresh.
  useEffect(() => {
    (async () => {
      await loadData();
    })();
  }, [loadData]);

  // --- S24 Local Helpers ---
  const handleClearS24Cache = async () => {
    setBusyKey('s24-cache');
    try {
      const res = await clearS24AppCache();
      Haptics.notificationAsync(
        res.ok
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Error
      ).catch(() => {});
      onToast(
        res.ok
          ? `Cache limpo (${res.freedMB.toFixed(2)} MB liberados)`
          : 'Não foi possível limpar o cache do app',
        res.ok ? 'success' : 'error'
      );
      await loadData();
    } finally {
      setBusyKey(null);
    }
  };

  const openS24Shortcut = async (
    target: 'device-care' | 'storage' | 'apps' | 'battery' | 'app-details' | 'play-updates'
  ) => {
    Haptics.selectionAsync().catch(() => {});
    try {
      if (Platform.OS !== 'android') {
        await Linking.openSettings();
        return;
      }
      if (target === 'device-care') {
        try {
          await IntentLauncher.startActivityAsync('com.samsung.android.sm.ACTION_DASHBOARD');
          return;
        } catch {
          try {
            IntentLauncher.openApplication('com.samsung.android.lool');
            return;
          } catch {
            await openAndroidSetting('storage');
            return;
          }
        }
      }
      if (target === 'storage') {
        await IntentLauncher.startActivityAsync(
          IntentLauncher.ActivityAction.INTERNAL_STORAGE_SETTINGS
        );
        return;
      }
      if (target === 'apps') {
        await IntentLauncher.startActivityAsync(
          IntentLauncher.ActivityAction.MANAGE_APPLICATIONS_SETTINGS
        );
        return;
      }
      if (target === 'battery') {
        await openAndroidSetting('battery');
        return;
      }
      if (target === 'app-details') {
        const pkg = Application.applicationId || 'com.diego.homelab';
        await IntentLauncher.startActivityAsync(
          IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS,
          { data: `package:${pkg}` }
        );
        return;
      }
      if (target === 'play-updates') {
        try {
          const canOpen = await Linking.canOpenURL('market://myapps');
          if (canOpen) {
            await Linking.openURL('market://myapps');
            return;
          }
        } catch {
          // fallback below
        }
        try {
          IntentLauncher.openApplication('com.android.vending');
          return;
        } catch {
          await Linking.openURL('https://play.google.com/store/apps');
        }
      }
    } catch (e) {
      onToast(
        e instanceof Error ? e.message : 'Não foi possível abrir o atalho do Android',
        'error'
      );
    }
  };

  /**
   * Runs `command` through runWithSudo. On agents ≥ 2.2 it becomes a job with a live log:
   * fast failures (like "needs sudo") come back within EARLY_WAIT_MS so the sudo prompt
   * still works; otherwise the job continues in the console and this resolves when it ends.
   */
  const runLong = async (
    label: string,
    command: string,
    params: Record<string, unknown>,
    opts: {
      fallbackTimeoutMs: number;
      timeoutSec?: number;
      onLegacyResult?: (data: CleanupRunResponse) => ActionResponse;
    }
  ): Promise<void> => {
    if (!isServerNode(node)) return;
    let pending: Promise<unknown> | null = null;
    await runWithSudo(label, async (password) => {
      const full = { ...params, ...(password ? { password } : {}) };
      if (await jobs.ensureSupported()) {
        const { done } = await jobs.start({
          label,
          command,
          params: full,
          timeoutSec: opts.timeoutSec,
          notify: false,
        });
        const early = await Promise.race([
          done,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), EARLY_WAIT_MS)),
        ]);
        if (early) {
          const resp = jobToActionResponse(early);
          // The sudo prompt (App level) takes over; the failed job stays in "Tarefas recentes".
          if (resp.auth === false) jobs.close();
          return resp;
        }
        pending = done.then((job) => {
          const ok = job.status === 'succeeded';
          Haptics.notificationAsync(
            ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error
          ).catch(() => {});
          onToast(`${label}: ${describeJobOutcome(job)}`, ok ? 'success' : 'error');
        });
        return { ok: true, output: 'em execução no nó, acompanhe o log' };
      }
      try {
        const res = await runAgentCommand<CleanupRunResponse>(
          node,
          command,
          full,
          settings,
          opts.fallbackTimeoutMs
        );
        return opts.onLegacyResult ? opts.onLegacyResult(res.data) : res.data;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'erro';
        if (/tempo esgotado/i.test(msg)) {
          throw new Error(
            `${msg}. Este agente não envia log ao vivo (atualize para 2.2); o comando pode continuar rodando no ${NODES[node].name}.`
          );
        }
        throw err;
      }
    });
    if (pending) await pending;
  };

  // --- Remote Cleanup Actions ---
  const categories = useMemo(() => scanData?.categories || [], [scanData]);
  const selectedCategories = useMemo(
    () => categories.filter((c) => selectedCatIds[c.id]),
    [categories, selectedCatIds]
  );
  const selectedTotalMB = useMemo(
    () => selectedCategories.reduce((acc, c) => acc + (Number(c.sizeMB) || 0), 0),
    [selectedCategories]
  );

  const toggleCategory = (id: string) => {
    Haptics.selectionAsync().catch(() => {});
    setSelectedCatIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const selectSafeOnly = () => {
    Haptics.selectionAsync().catch(() => {});
    const next: Record<string, boolean> = {};
    for (const c of categories) {
      next[c.id] = Boolean(c.safe);
    }
    setSelectedCatIds(next);
  };

  const clearSelection = () => {
    Haptics.selectionAsync().catch(() => {});
    setSelectedCatIds({});
  };

  const handleRunSelectedCleanup = () => {
    if (node === 's24' || selectedCategories.length === 0) return;
    const hasReviewItems = selectedCategories.some((c) => !c.safe);
    const ids = selectedCategories.map((c) => c.id);
    const msg =
      `Remover ${ids.length} categoria(s) (~${formatReclaimable(selectedTotalMB)}) em ${NODES[node].name}?` +
      (hasReviewItems
        ? '\n\nAtenção: inclui categorias marcadas como "Revisar".'
        : '');

    Alert.alert('Limpar Selecionados', msg, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Limpar Agora',
        style: hasReviewItems ? 'destructive' : 'default',
        onPress: async () => {
          setBusyKey('cleanup-selected');
          try {
            await runLong(
              'Limpeza Inteligente',
              'cleanup-run',
              { ids },
              {
                fallbackTimeoutMs: 120_000,
                timeoutSec: 3600,
                onLegacyResult: (data) => {
                  if (!data.ok) return data;
                  const freed =
                    data.freedMB != null
                      ? `${formatReclaimable(data.freedMB)} liberados`
                      : 'Limpeza concluída';
                  if (data.output) {
                    setLastOutput({ title: freed, text: data.output });
                  }
                  return { ...data, output: data.freedMB != null ? freed : data.output };
                },
              }
            );
            await loadData();
          } finally {
            setBusyKey(null);
          }
        },
      },
    ]);
  };

  const handleRunMaintenance = async (task: MaintenanceTask) => {
    if (node === 's24') return;
    setBusyKey(`maint-${task.id}`);
    try {
      await runLong(
        task.title,
        'cleanup-run',
        { maintenanceId: task.id },
        {
          fallbackTimeoutMs: 120_000,
          timeoutSec: 3600,
          onLegacyResult: (data) => {
            if (data.ok && data.output) {
              const freedPrefix =
                data.freedMB != null && data.freedMB > 0
                  ? ` · ${formatReclaimable(data.freedMB)} liberados`
                  : '';
              setLastOutput({ title: `${task.title}${freedPrefix}`, text: data.output });
            }
            return data;
          },
        }
      );
      await loadData();
    } finally {
      setBusyKey(null);
    }
  };

  // --- Remote Package Actions ---
  const managers: PackageManagerInfo[] = useMemo(() => pkgData?.managers || [], [pkgData]);
  const activeManager = useMemo(
    () => managers.find((m) => m.id === selectedManagerId) || managers[0] || null,
    [managers, selectedManagerId]
  );

  const filteredPackages = useMemo(() => {
    if (!activeManager) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = (activeManager.items || []).filter((item) => {
      if (pkgFilter === 'outdated' && !item.outdated) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q) ||
        (item.kind || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (a.outdated !== b.outdated) return a.outdated ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [activeManager, searchQuery, pkgFilter]);

  const executePackageAction = async (
    managerId: string,
    action: 'upgrade' | 'upgrade-all' | 'uninstall' | 'install' | 'cleanup' | 'prune',
    label: string,
    name?: string
  ) => {
    if (node === 's24') return;
    const key = `pkg-${managerId}-${action}-${name || 'all'}`;
    setBusyKey(key);
    try {
      await runLong(
        label,
        'package-action',
        { manager: managerId, action, ...(name ? { name } : {}) },
        {
          fallbackTimeoutMs: 180_000,
          timeoutSec: action === 'upgrade-all' ? 7200 : 3600,
          onLegacyResult: (data) => {
            if (data.output) {
              setLastOutput({ title: label, text: data.output });
            }
            return data;
          },
        }
      );
      if (action === 'install') {
        setInstallName('');
      }
      await loadData();
    } finally {
      setBusyKey(null);
    }
  };

  const handleInstallPackage = () => {
    if (!activeManager) return;
    const pkg = installName.trim();
    if (!pkg) {
      onToast('Digite o nome do pacote para instalar', 'info');
      return;
    }
    executePackageAction(
      activeManager.id,
      'install',
      `Instalar ${pkg} (${activeManager.name})`,
      pkg
    );
  };

  const handleUpgradeAll = () => {
    if (!activeManager) return;
    Alert.alert(
      `Atualizar todos (${activeManager.name})?`,
      `Executar atualização em ${activeManager.outdatedCount} pacote(s) desatualizado(s) em ${NODES[node].name}?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Atualizar Todos',
          onPress: () =>
            executePackageAction(
              activeManager.id,
              'upgrade-all',
              `Atualizar todos (${activeManager.name})`
            ),
        },
      ]
    );
  };

  const handleUninstallPackage = (item: PackageItem) => {
    const mgrId = item.manager || activeManager?.id || '';
    Alert.alert(
      `Remover ${item.name}?`,
      `Desinstalar "${item.name}" (${item.version}) via ${activeManager?.name || mgrId} em ${NODES[node].name}?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Remover',
          style: 'destructive',
          onPress: () =>
            executePackageAction(mgrId, 'uninstall', `Remover ${item.name}`, item.name),
        },
      ]
    );
  };

  const handleCleanupOrPrune = () => {
    if (!activeManager) return;
    const isPrune = activeManager.id.toLowerCase().includes('mise');
    const action = isPrune ? 'prune' : 'cleanup';
    const label = isPrune
      ? `Prune (${activeManager.name})`
      : `Cleanup (${activeManager.name})`;
    executePackageAction(activeManager.id, action, label);
  };

  // ============================================================================
  // RENDER: GALAXY S24 LOCAL MODE
  // ============================================================================
  if (node === 's24') {
    const m = s24Metrics;
    const storageTotal = m?.storageTotalGB || 0;
    const storageUsed = m?.storageUsedGB || 0;
    const storageAvail = m?.storageAvailGB || 0;
    const storagePct = storageTotal > 0 ? (storageUsed / storageTotal) * 100 : 0;
    const storageColor =
      storagePct > 88 ? GLASS.danger : storagePct > 75 ? GLASS.warning : ACCENT;

    if (mode === 'cleanup') {
      return (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={loading} onRefresh={loadData} tintColor={ACCENT} />
          }
        >
          {error ? <ErrorBanner message={error} onRetry={loadData} /> : null}

          <GlassCard strong>
            <View style={styles.heroRow}>
              <RingGauge
                value={storagePct}
                size={90}
                strokeWidth={8}
                color={storageColor}
                centerText={`${Math.round(storagePct)}%`}
                subLabel="usado"
              />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.eyebrow}>ANALISADOR · GALAXY S24</Text>
                <Text style={styles.giantStat}>{formatGB(storageAvail)}</Text>
                <Text style={styles.subText}>
                  livres de {formatGB(storageTotal)} · {formatGB(storageUsed)} em uso
                </Text>
                <View style={styles.inlineBadges}>
                  <Badge
                    label={`Cache App: ${(m?.appCacheMB ?? 0).toFixed(1)} MB`}
                    color={GLASS.success}
                  />
                  {m?.thermalStatus ? (
                    <Badge label={`Térmico: ${m.thermalStatus}`} color={ACCENT} />
                  ) : null}
                </View>
              </View>
            </View>

            <View style={{ marginTop: 14, gap: 6 }}>
              <View style={styles.rowBetween}>
                <Text style={styles.rowLabel}>Armazenamento Interno (/data)</Text>
                <Text style={styles.monoMeta}>
                  {formatGB(storageUsed)} / {formatGB(storageTotal)}
                </Text>
              </View>
              <ProgressBar percent={storagePct} color={storageColor} height={8} />
            </View>

            <View style={styles.heroActions}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Limpar Cache do App"
                  icon="sparkles"
                  color={GLASS.success}
                  busy={busyKey === 's24-cache'}
                  onPress={handleClearS24Cache}
                />
              </View>
              <ActionButton
                label="Reanalisar"
                icon="refresh-outline"
                color={ACCENT}
                busy={loading}
                onPress={loadData}
              />
            </View>
          </GlassCard>

          <SectionTitle title="Manutenção do Aparelho (Android)" accent={ACCENT} />
          <View style={{ gap: 8 }}>
            <GlassCard padding={13} onPress={() => openS24Shortcut('device-care')}>
              <View style={styles.shortcutRow}>
                <View style={[styles.iconBox, { backgroundColor: `${GLASS.success}22` }]}>
                  <Ionicons name="shield-checkmark-outline" size={20} color={GLASS.success} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemTitle}>Assistência do Aparelho</Text>
                  <Text style={styles.subText}>
                    Otimização One UI, limpeza de RAM, bateria e proteção
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={GLASS.textMuted} />
              </View>
            </GlassCard>

            <GlassCard padding={13} onPress={() => openS24Shortcut('storage')}>
              <View style={styles.shortcutRow}>
                <View style={[styles.iconBox, { backgroundColor: `${ACCENT}22` }]}>
                  <Ionicons name="server-outline" size={20} color={ACCENT} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemTitle}>Armazenamento do Sistema</Text>
                  <Text style={styles.subText}>
                    Inspecionar arquivos grandes, lixeira, mídia e caches
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={GLASS.textMuted} />
              </View>
            </GlassCard>

            <GlassCard padding={13} onPress={() => openS24Shortcut('apps')}>
              <View style={styles.shortcutRow}>
                <View style={[styles.iconBox, { backgroundColor: `${GLASS.warning}22` }]}>
                  <Ionicons name="apps-outline" size={20} color={GLASS.warning} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemTitle}>Aplicativos & Cache por App</Text>
                  <Text style={styles.subText}>
                    Abrir gerenciador de apps para limpar dados ou desinstalar
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={GLASS.textMuted} />
              </View>
            </GlassCard>

            <GlassCard padding={13} onPress={() => openS24Shortcut('battery')}>
              <View style={styles.shortcutRow}>
                <View style={[styles.iconBox, { backgroundColor: 'rgba(166,247,184,0.18)' }]}>
                  <Ionicons name="battery-charging-outline" size={20} color="#A6F7B8" />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemTitle}>Economia de Energia & Bateria</Text>
                  <Text style={styles.subText}>
                    {m && m.batteryLevel >= 0
                      ? `Carga atual: ${Math.round(m.batteryLevel)}% · ${m.batteryPlugged}`
                      : 'Gerenciar consumo em segundo plano'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={GLASS.textMuted} />
              </View>
            </GlassCard>
          </View>
        </ScrollView>
      );
    }

    // S24 mode === 'packages'
    const appVersion = `${Application.nativeApplicationVersion || '1.0.0'} (build ${Application.nativeBuildVersion || '1'})`;
    const packageId = Application.applicationId || 'com.diego.homelab';

    return (
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={loadData} tintColor={ACCENT} />
        }
      >
        <GlassCard strong>
          <View style={styles.shortcutRow}>
            <View style={[styles.iconBoxLarge, { backgroundColor: `${ACCENT}24` }]}>
              <Ionicons name="logo-android" size={26} color={ACCENT} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.eyebrow}>RUNTIME LOCAL · ANDROID</Text>
              <Text style={styles.cardTitle}>
                {m ? `${m.brand.toUpperCase()} ${m.model}` : Device.modelName || 'Galaxy S24'}
              </Text>
              <Text style={styles.subText}>
                Android {m?.androidVersion || Device.osVersion || '—'} · API{' '}
                {m?.sdkInt || Device.platformApiLevel || '—'}
              </Text>
            </View>
            <Badge
              label={m?.nativeAvailable ? 'Nativo' : 'Expo JS'}
              color={m?.nativeAvailable ? GLASS.success : GLASS.warning}
            />
          </View>

          <View style={styles.kvBlock}>
            <View style={styles.kvRow}>
              <Text style={styles.kvKey}>Pacote do App</Text>
              <Text style={styles.kvVal} numberOfLines={1}>
                {packageId}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={styles.kvKey}>Versão Instalada</Text>
              <Text style={styles.kvVal}>{appVersion}</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={styles.kvKey}>Runtime</Text>
              <Text style={styles.kvVal}>Expo SDK 58 · RN 0.88</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={styles.kvKey}>ABIs Suportadas</Text>
              <Text style={styles.kvVal}>
                {(m?.abis || Device.supportedCpuArchitectures || ['arm64-v8a']).join(', ')}
              </Text>
            </View>
            <View style={[styles.kvRow, { borderBottomWidth: 0 }]}>
              <Text style={styles.kvKey}>Build do Sistema</Text>
              <Text style={styles.kvVal} numberOfLines={1}>
                {Device.osBuildId || '—'}
              </Text>
            </View>
          </View>
        </GlassCard>

        <SectionTitle title="Apps & Atualizações do S24" accent={ACCENT} />
        <View style={{ gap: 8 }}>
          <GlassCard padding={14}>
            <Text style={styles.subText}>
              O Android isola a lista de pacotes de terceiros por privacidade. Use os atalhos
              diretos abaixo para atualizar apps ou gerenciar permissões e instalações.
            </Text>
            <View style={[styles.heroActions, { marginTop: 12 }]}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Play Store"
                  icon="cloud-download-outline"
                  color={GLASS.success}
                  onPress={() => openS24Shortcut('play-updates')}
                />
              </View>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Gerenciar Apps"
                  icon="apps-outline"
                  color={ACCENT}
                  onPress={() => openS24Shortcut('apps')}
                />
              </View>
            </View>
          </GlassCard>

          <GlassCard padding={13} onPress={() => openS24Shortcut('app-details')}>
            <View style={styles.shortcutRow}>
              <View style={[styles.iconBox, { backgroundColor: `${ACCENT}22` }]}>
                <Ionicons name="information-circle-outline" size={20} color={ACCENT} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.itemTitle}>Informações do Home Lab App</Text>
                <Text style={styles.subText}>
                  Permissões, bateria irrestrita, armazenamento e cache
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={GLASS.textMuted} />
            </View>
          </GlassCard>

          <GlassCard padding={13} onPress={() => openS24Shortcut('storage')}>
            <View style={styles.shortcutRow}>
              <View style={[styles.iconBox, { backgroundColor: `${GLASS.warning}22` }]}>
                <Ionicons name="folder-open-outline" size={20} color={GLASS.warning} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.itemTitle}>Armazenamento & Pacotes</Text>
                <Text style={styles.subText}>
                  Ver espaço ocupado por cada aplicativo no S24
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={GLASS.textMuted} />
            </View>
          </GlassCard>
        </View>
      </ScrollView>
    );
  }

  // ============================================================================
  // RENDER: REMOTE CLEANUP MODE (Home Lab, Mac mini, Raspberry Pi)
  // ============================================================================
  if (mode === 'cleanup') {
    const totalMB = scanData?.totalReclaimableMB ?? 0;
    const selectedPct =
      totalMB > 0
        ? Math.min(100, (selectedTotalMB / totalMB) * 100)
        : selectedCategories.length > 0
          ? 100
          : 0;
    const scannedLabel = formatScannedTime(scanData?.scannedAt);
    const topFolders = scanData?.topFolders || [];
    const maxFolderMB = topFolders.reduce((mx, f) => Math.max(mx, f.sizeMB || 0), 1);
    const maintenanceTasks = scanData?.maintenance || [];

    return (
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={loadData} tintColor={ACCENT} />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={loadData} /> : null}

        {loading && !scanData ? (
          <GlassCard style={styles.loadingCard}>
            <ActivityIndicator size="large" color={ACCENT} />
            <Text style={styles.cardTitle}>Analisando {NODES[node].name}...</Text>
            <Text style={styles.subText}>
              Verificando caches, logs, artefatos e pastas pesadas
            </Text>
          </GlassCard>
        ) : null}

        {scanData ? (
          <>
            {/* CleanMyMac Hero Card */}
            <GlassCard strong>
              <View style={styles.heroRow}>
                <RingGauge
                  value={selectedPct}
                  size={92}
                  strokeWidth={8}
                  color={totalMB > 2048 ? GLASS.warning : GLASS.success}
                  centerText={
                    categories.length > 0
                      ? `${selectedCategories.length}/${categories.length}`
                      : '0'
                  }
                  subLabel="selec."
                />
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={styles.eyebrow}>
                    LIMPEZA INTELIGENTE · {NODES[node].name.toUpperCase()}
                  </Text>
                  <Text style={styles.giantStat}>{formatReclaimable(totalMB)}</Text>
                  <Text style={styles.subText}>
                    Recuperáveis · Selecionado: {formatReclaimable(selectedTotalMB)}
                  </Text>
                  {scannedLabel ? <Text style={styles.tinyMuted}>{scannedLabel}</Text> : null}
                </View>
              </View>

              <View style={styles.heroActions}>
                <ActionButton
                  label="Reanalisar"
                  icon="scan-outline"
                  color={ACCENT}
                  busy={loading}
                  disabled={busyKey !== null}
                  onPress={loadData}
                />
                <View style={{ flex: 1 }}>
                  <ActionButton
                    label={
                      selectedCategories.length > 0
                        ? `Limpar Selecionados (${formatReclaimable(selectedTotalMB)})`
                        : 'Limpar Selecionados'
                    }
                    icon="sparkles"
                    color={GLASS.success}
                    busy={busyKey === 'cleanup-selected'}
                    disabled={selectedCategories.length === 0 || (busyKey !== null && busyKey !== 'cleanup-selected')}
                    onPress={handleRunSelectedCleanup}
                  />
                </View>
              </View>
            </GlassCard>

            {/* Last action output */}
            <RecentJobsCard runner={jobs} accent={ACCENT} />
            <JobConsoleModal runner={jobs} accent={ACCENT} />

            {lastOutput ? (
              <GlassCard padding={12} style={styles.outputCard}>
                <View style={styles.rowBetween}>
                  <View style={styles.inlineRow}>
                    <Ionicons name="checkmark-circle" size={16} color={GLASS.success} />
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {lastOutput.title}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setLastOutput(null)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close" size={16} color={GLASS.textMuted} />
                  </TouchableOpacity>
                </View>
                <Text style={styles.outputText} numberOfLines={6}>
                  {lastOutput.text.trim()}
                </Text>
              </GlassCard>
            ) : null}

            {/* Selectable Cleanup Categories */}
            <SectionTitle
              title={`Categorias (${categories.length})`}
              accent={ACCENT}
              right={
                categories.length > 0 ? (
                  <View style={styles.inlineRow}>
                    <TouchableOpacity onPress={selectSafeOnly} style={styles.tinyPill}>
                      <Text style={[styles.tinyPillText, { color: GLASS.success }]}>Seguros</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={clearSelection} style={styles.tinyPill}>
                      <Text style={styles.tinyPillText}>Nenhum</Text>
                    </TouchableOpacity>
                  </View>
                ) : null
              }
            />

            {categories.length === 0 ? (
              <EmptyState
                icon="sparkles-outline"
                title="Sistema limpo"
                subtitle="Nenhuma categoria de arquivos temporários encontrada."
              />
            ) : (
              <View style={{ gap: 8 }}>
                {categories.map((cat: CleanupCategory) => {
                  const checked = Boolean(selectedCatIds[cat.id]);
                  const iconName = resolveIonicon(cat.icon, 'trash-outline');
                  return (
                    <GlassCard
                      key={cat.id}
                      padding={12}
                      onPress={() => toggleCategory(cat.id)}
                      style={
                        checked
                          ? {
                              borderColor: cat.safe
                                ? `${GLASS.success}66`
                                : `${GLASS.warning}66`,
                              backgroundColor: 'rgba(255, 255, 255, 0.11)',
                            }
                          : undefined
                      }
                    >
                      <View style={styles.catRow}>
                        <View
                          style={[
                            styles.checkbox,
                            checked && {
                              backgroundColor: cat.safe ? GLASS.success : GLASS.warning,
                              borderColor: cat.safe ? GLASS.success : GLASS.warning,
                            },
                          ]}
                        >
                          {checked ? (
                            <Ionicons name="checkmark" size={14} color="#06121A" />
                          ) : null}
                        </View>

                        <View
                          style={[
                            styles.iconBoxSmall,
                            {
                              backgroundColor: cat.safe
                                ? `${ACCENT}1E`
                                : `${GLASS.warning}1E`,
                            },
                          ]}
                        >
                          <Ionicons
                            name={iconName}
                            size={17}
                            color={cat.safe ? ACCENT : GLASS.warning}
                          />
                        </View>

                        <View style={{ flex: 1, gap: 2 }}>
                          <View style={styles.catTitleRow}>
                            <Text style={styles.itemTitle} numberOfLines={1}>
                              {cat.title}
                            </Text>
                            <Badge
                              label={cat.safe ? 'Seguro' : 'Revisar'}
                              color={cat.safe ? GLASS.success : GLASS.warning}
                            />
                          </View>
                          <Text style={styles.subText} numberOfLines={2}>
                            {cat.subtitle}
                            {cat.itemCount != null ? ` · ${cat.itemCount} itens` : ''}
                          </Text>
                          {cat.path ? (
                            <Text style={styles.pathText} numberOfLines={1}>
                              {cat.path}
                            </Text>
                          ) : null}
                          {cat.detail ? (
                            <Text style={styles.tinyMuted} numberOfLines={1}>
                              {cat.detail}
                            </Text>
                          ) : null}
                        </View>

                        <Text
                          style={[
                            styles.sizeText,
                            { color: cat.sizeMB >= 500 ? GLASS.warning : '#FFFFFF' },
                          ]}
                        >
                          {formatReclaimable(cat.sizeMB)}
                        </Text>
                      </View>
                    </GlassCard>
                  );
                })}
              </View>
            )}

            {/* Heavy Folders */}
            {topFolders.length > 0 ? (
              <>
                <SectionTitle title="Maiores Pastas" accent={ACCENT} />
                <GlassCard padding={14}>
                  <View style={{ gap: 12 }}>
                    {topFolders.map((folder, idx) => {
                      const pct = maxFolderMB > 0 ? (folder.sizeMB / maxFolderMB) * 100 : 0;
                      const barColor =
                        idx === 0 ? '#FB7185' : idx === 1 ? '#FFC98A' : ACCENT;
                      return (
                        <View key={`${folder.path}-${idx}`} style={{ gap: 5 }}>
                          <View style={styles.rowBetween}>
                            <View style={[styles.inlineRow, { flex: 1, paddingRight: 8 }]}>
                              <Ionicons name="folder-open-outline" size={15} color={barColor} />
                              <View style={{ flex: 1 }}>
                                <Text style={styles.itemTitle} numberOfLines={1}>
                                  {folder.name}
                                </Text>
                                <Text style={styles.pathText} numberOfLines={1}>
                                  {folder.path}
                                </Text>
                              </View>
                            </View>
                            <Text style={[styles.monoStrong, { color: barColor }]}>
                              {formatMB(folder.sizeMB)}
                            </Text>
                          </View>
                          <ProgressBar percent={pct} color={barColor} height={6} />
                        </View>
                      );
                    })}
                  </View>
                </GlassCard>
              </>
            ) : null}

            {/* Quick Maintenance Tasks */}
            {maintenanceTasks.length > 0 ? (
              <>
                <SectionTitle title="Manutenção Rápida" accent={ACCENT} />
                <View style={{ gap: 8 }}>
                  {maintenanceTasks.map((task) => {
                    const taskBusy = busyKey === `maint-${task.id}`;
                    return (
                      <GlassCard key={task.id} padding={12}>
                        <View style={styles.maintRow}>
                          <View style={[styles.iconBoxSmall, { backgroundColor: `${ACCENT}1E` }]}>
                            <Ionicons
                              name={resolveIonicon(task.icon, 'flash-outline')}
                              size={18}
                              color={ACCENT}
                            />
                          </View>
                          <View style={{ flex: 1, gap: 2 }}>
                            <View style={styles.catTitleRow}>
                              <Text style={styles.itemTitle} numberOfLines={1}>
                                {task.title}
                              </Text>
                              {task.needsSudo ? (
                                <Badge label="sudo" color={GLASS.warning} />
                              ) : null}
                            </View>
                            <Text style={styles.subText} numberOfLines={2}>
                              {task.subtitle}
                            </Text>
                          </View>
                          <ActionButton
                            label="Executar"
                            icon="play"
                            color={ACCENT}
                            compact
                            busy={taskBusy}
                            disabled={busyKey !== null && !taskBusy}
                            onPress={() => handleRunMaintenance(task)}
                          />
                        </View>
                      </GlassCard>
                    );
                  })}
                </View>
              </>
            ) : null}
          </>
        ) : !loading ? (
          <EmptyState
            icon="sparkles-outline"
            title="Sem dados de limpeza"
            subtitle={`Puxe para baixo para analisar ${NODES[node].name}.`}
          />
        ) : null}
      </ScrollView>
    );
  }

  // ============================================================================
  // RENDER: REMOTE PACKAGES MODE (Home Lab, Mac mini, Raspberry Pi)
  // ============================================================================
  const visiblePackages = filteredPackages.slice(0, visibleLimit);
  const remainingCount = Math.max(0, filteredPackages.length - visiblePackages.length);
  const isMise = activeManager ? activeManager.id.toLowerCase().includes('mise') : false;

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl refreshing={loading} onRefresh={loadData} tintColor={ACCENT} />
      }
    >
      {error ? <ErrorBanner message={error} onRetry={loadData} /> : null}

      {loading && !pkgData ? (
        <GlassCard style={styles.loadingCard}>
          <ActivityIndicator size="large" color={ACCENT} />
          <Text style={styles.cardTitle}>Carregando pacotes de {NODES[node].name}...</Text>
          <Text style={styles.subText}>Consultando gerenciadores instalados e atualizações</Text>
        </GlassCard>
      ) : null}

      {managers.length > 0 ? (
        <>
          {/* Horizontal Manager Pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.managerPillRow}
          >
            {managers.map((mgr) => {
              const active = mgr.id === activeManager?.id;
              return (
                <TouchableOpacity
                  key={mgr.id}
                  activeOpacity={0.78}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setSelectedManagerId(mgr.id);
                  }}
                  style={[
                    styles.managerPill,
                    active && {
                      backgroundColor: `${ACCENT}26`,
                      borderColor: `${ACCENT}99`,
                    },
                  ]}
                >
                  <Ionicons
                    name={resolveIonicon(mgr.icon, 'cube-outline')}
                    size={15}
                    color={active ? ACCENT : GLASS.textSecondary}
                  />
                  <Text
                    style={[
                      styles.managerPillText,
                      active && { color: '#FFFFFF', fontWeight: '800' },
                    ]}
                  >
                    {mgr.name}
                  </Text>
                  <View style={styles.countChip}>
                    <Text style={styles.countChipText}>{mgr.installedCount}</Text>
                  </View>
                  {mgr.outdatedCount > 0 ? (
                    <View style={styles.outdatedChip}>
                      <Text style={styles.outdatedChipText}>↑{mgr.outdatedCount}</Text>
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Last action output */}
          <RecentJobsCard runner={jobs} accent={ACCENT} />
          <JobConsoleModal runner={jobs} accent={ACCENT} />

          {lastOutput ? (
            <GlassCard padding={12} style={styles.outputCard}>
              <View style={styles.rowBetween}>
                <View style={styles.inlineRow}>
                  <Ionicons name="terminal-outline" size={15} color={ACCENT} />
                  <Text style={styles.itemTitle} numberOfLines={1}>
                    {lastOutput.title}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setLastOutput(null)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={16} color={GLASS.textMuted} />
                </TouchableOpacity>
              </View>
              <Text style={styles.outputText} numberOfLines={6}>
                {lastOutput.text.trim()}
              </Text>
            </GlassCard>
          ) : null}

          {activeManager ? (
            <>
              {/* Active Manager Summary + Controls */}
              <GlassCard strong padding={14}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.inlineRow}>
                      <Ionicons
                        name={resolveIonicon(activeManager.icon, 'cube-outline')}
                        size={18}
                        color={ACCENT}
                      />
                      <Text style={styles.cardTitle}>{activeManager.name}</Text>
                      {activeManager.version ? (
                        <Badge label={activeManager.version} color={ACCENT} />
                      ) : null}
                    </View>
                    <Text style={styles.subText}>
                      {activeManager.installedCount} instalados ·{' '}
                      {activeManager.outdatedCount > 0
                        ? `${activeManager.outdatedCount} desatualizado(s)`
                        : 'tudo em dia'}
                    </Text>
                  </View>
                </View>

                {/* Search + Filter toggle */}
                <View style={styles.searchBox}>
                  <Ionicons name="search" size={16} color={GLASS.textMuted} />
                  <TextInput
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder={`Buscar em ${activeManager.name}...`}
                    placeholderTextColor={GLASS.textMuted}
                    style={styles.searchInput}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  {searchQuery ? (
                    <TouchableOpacity onPress={() => setSearchQuery('')}>
                      <Ionicons name="close-circle" size={16} color={GLASS.textMuted} />
                    </TouchableOpacity>
                  ) : null}
                </View>

                <View style={styles.filterRow}>
                  <TouchableOpacity
                    onPress={() => setPkgFilter('all')}
                    style={[
                      styles.filterPill,
                      pkgFilter === 'all' && {
                        backgroundColor: `${ACCENT}26`,
                        borderColor: ACCENT,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        pkgFilter === 'all' && { color: ACCENT, fontWeight: '800' },
                      ]}
                    >
                      Todos ({activeManager.items?.length ?? activeManager.installedCount})
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setPkgFilter('outdated')}
                    style={[
                      styles.filterPill,
                      pkgFilter === 'outdated' && {
                        backgroundColor: `${GLASS.warning}26`,
                        borderColor: GLASS.warning,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        pkgFilter === 'outdated' && {
                          color: GLASS.warning,
                          fontWeight: '800',
                        },
                      ]}
                    >
                      Desatualizados ({activeManager.outdatedCount})
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Inline Install Bar */}
                {activeManager.canInstall !== false ? (
                  <View style={styles.installRow}>
                    <View style={[styles.searchBox, { flex: 1, marginTop: 0 }]}>
                      <Ionicons name="add-circle-outline" size={16} color={GLASS.textMuted} />
                      <TextInput
                        value={installName}
                        onChangeText={setInstallName}
                        placeholder={`Instalar pacote via ${activeManager.name}...`}
                        placeholderTextColor={GLASS.textMuted}
                        style={styles.searchInput}
                        autoCapitalize="none"
                        autoCorrect={false}
                        returnKeyType="done"
                        onSubmitEditing={handleInstallPackage}
                      />
                    </View>
                    <ActionButton
                      label="Instalar"
                      icon="download-outline"
                      color={GLASS.success}
                      compact
                      busy={busyKey === `pkg-${activeManager.id}-install-${installName.trim()}`}
                      disabled={!installName.trim() || busyKey !== null}
                      onPress={handleInstallPackage}
                    />
                  </View>
                ) : null}

                {/* Bulk Actions */}
                <View style={styles.bulkRow}>
                  <View style={{ flex: 1 }}>
                    <ActionButton
                      label={
                        activeManager.outdatedCount > 0
                          ? `Atualizar Todos (${activeManager.outdatedCount})`
                          : 'Atualizar Todos'
                      }
                      icon="arrow-up-circle-outline"
                      color={GLASS.warning}
                      compact
                      busy={busyKey === `pkg-${activeManager.id}-upgrade-all-all`}
                      disabled={activeManager.outdatedCount === 0 || busyKey !== null}
                      onPress={handleUpgradeAll}
                    />
                  </View>
                  {activeManager.canCleanup !== false ? (
                    <ActionButton
                      label={isMise ? 'Prune' : 'Cleanup'}
                      icon="sparkles-outline"
                      color={ACCENT}
                      compact
                      busy={
                        busyKey ===
                        `pkg-${activeManager.id}-${isMise ? 'prune' : 'cleanup'}-all`
                      }
                      disabled={busyKey !== null}
                      onPress={handleCleanupOrPrune}
                    />
                  ) : null}
                </View>
              </GlassCard>

              {/* Package List */}
              <SectionTitle
                title={
                  pkgFilter === 'outdated'
                    ? `Desatualizados (${filteredPackages.length})`
                    : `Pacotes (${filteredPackages.length})`
                }
                accent={ACCENT}
              />

              {visiblePackages.length === 0 ? (
                <EmptyState
                  icon={pkgFilter === 'outdated' ? 'checkmark-circle-outline' : 'cube-outline'}
                  title={
                    pkgFilter === 'outdated'
                      ? 'Nenhum pacote desatualizado'
                      : 'Nenhum pacote encontrado'
                  }
                  subtitle={
                    searchQuery
                      ? `Sem resultados para "${searchQuery}"`
                      : `Todos os pacotes de ${activeManager.name} estão atualizados.`
                  }
                />
              ) : (
                <View style={{ gap: 8 }}>
                  {visiblePackages.map((item) => {
                    const mgrId = item.manager || activeManager.id;
                    const upgBusy = busyKey === `pkg-${mgrId}-upgrade-${item.name}`;
                    const delBusy = busyKey === `pkg-${mgrId}-uninstall-${item.name}`;
                    return (
                      <GlassCard
                        key={`${mgrId}-${item.name}-${item.version}`}
                        padding={12}
                        style={
                          item.outdated
                            ? { borderColor: `${GLASS.warning}55` }
                            : undefined
                        }
                      >
                        <View style={styles.pkgTopRow}>
                          <View style={{ flex: 1, gap: 3, paddingRight: 8 }}>
                            <View style={styles.catTitleRow}>
                              <Text style={styles.pkgName} numberOfLines={1}>
                                {item.name}
                              </Text>
                              {item.kind ? <Badge label={item.kind} color={ACCENT} /> : null}
                              {item.outdated ? (
                                <Badge label="Update" color={GLASS.warning} />
                              ) : null}
                            </View>

                            <View style={styles.versionRow}>
                              <Text style={styles.versionMono} numberOfLines={1}>
                                {item.version || '—'}
                              </Text>
                              {item.outdated && item.latest ? (
                                <>
                                  <Ionicons
                                    name="arrow-forward"
                                    size={12}
                                    color={GLASS.warning}
                                  />
                                  <Text style={styles.latestMono} numberOfLines={1}>
                                    {item.latest}
                                  </Text>
                                </>
                              ) : null}
                            </View>

                            {item.description ? (
                              <Text style={styles.subText} numberOfLines={2}>
                                {item.description}
                              </Text>
                            ) : null}
                          </View>

                          <View style={styles.pkgActions}>
                            {item.outdated ? (
                              <ActionButton
                                label="Atualizar"
                                icon="arrow-up-outline"
                                color={GLASS.warning}
                                compact
                                busy={upgBusy}
                                disabled={busyKey !== null && !upgBusy}
                                onPress={() =>
                                  executePackageAction(
                                    mgrId,
                                    'upgrade',
                                    `Atualizar ${item.name}`,
                                    item.name
                                  )
                                }
                              />
                            ) : null}
                            <TouchableOpacity
                              activeOpacity={0.75}
                              disabled={busyKey !== null && !delBusy}
                              onPress={() => handleUninstallPackage(item)}
                              style={[
                                styles.iconDangerBtn,
                                busyKey !== null && !delBusy && { opacity: 0.45 },
                              ]}
                            >
                              {delBusy ? (
                                <ActivityIndicator size="small" color={GLASS.danger} />
                              ) : (
                                <Ionicons
                                  name="trash-outline"
                                  size={16}
                                  color={GLASS.danger}
                                />
                              )}
                            </TouchableOpacity>
                          </View>
                        </View>
                      </GlassCard>
                    );
                  })}

                  {remainingCount > 0 ? (
                    <ActionButton
                      label={`Mostrar mais (${remainingCount} restantes)`}
                      icon="chevron-down-outline"
                      color={ACCENT}
                      onPress={() => setLimitState({ key: listKey, limit: visibleLimit + PAGE_SIZE })}
                    />
                  ) : null}
                </View>
              )}
            </>
          ) : null}
        </>
      ) : !loading ? (
        <EmptyState
          icon="cube-outline"
          title="Nenhum gerenciador detectado"
          subtitle={`Não foram encontrados pacotes em ${NODES[node].name}.`}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 10,
  },
  loadingCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
    gap: 8,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  eyebrow: {
    color: ACCENT,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  giantStat: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  itemTitle: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  subText: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    lineHeight: 16,
  },
  tinyMuted: {
    color: GLASS.textMuted,
    fontSize: 10.5,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowLabel: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  monoMeta: {
    color: GLASS.textSecondary,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  monoStrong: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inlineBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  heroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  outputCard: {
    backgroundColor: 'rgba(7, 12, 24, 0.6)',
    borderColor: `${ACCENT}44`,
    gap: 6,
  },
  outputText: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontFamily: MONO_FONT,
    lineHeight: 16,
  },
  tinyPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
  },
  tinyPillText: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  catTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.34)',
    backgroundColor: 'rgba(0,0,0,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxSmall: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxLarge: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pathText: {
    color: 'rgba(169, 220, 255, 0.72)',
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  sizeText: {
    fontSize: 13.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginLeft: 4,
  },
  maintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  shortcutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  kvBlock: {
    marginTop: 14,
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.22)',
    borderRadius: 14,
    padding: 12,
  },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  kvKey: {
    color: GLASS.textSecondary,
    fontSize: 12,
  },
  kvVal: {
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: MONO_FONT,
    flexShrink: 1,
    textAlign: 'right',
  },
  managerPillRow: {
    gap: 8,
    paddingVertical: 2,
  },
  managerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  managerPillText: {
    color: GLASS.textSecondary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  countChip: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.32)',
  },
  countChipText: {
    color: GLASS.textSecondary,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  outdatedChip: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: `${GLASS.warning}29`,
    borderWidth: 1,
    borderColor: `${GLASS.warning}66`,
  },
  outdatedChipText: {
    color: GLASS.warning,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    fontWeight: '800',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    paddingVertical: 0,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  filterPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  filterPillText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  installRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  bulkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  pkgTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pkgName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    flexShrink: 1,
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  versionMono: {
    color: GLASS.textSecondary,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
  },
  latestMono: {
    color: GLASS.warning,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  pkgActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconDangerBtn: {
    width: 34,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: `${GLASS.danger}1F`,
    borderWidth: 1,
    borderColor: `${GLASS.danger}55`,
  },
});
