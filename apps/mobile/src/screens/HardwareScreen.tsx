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
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { RingGauge, StackedBar } from '../components/Charts';
import {
  ActionButton,
  Badge,
  EmptyState,
  ErrorBanner,
  GlassCard,
  ProgressBar,
  SectionTitle,
  SegmentedTabs,
} from '../components/GlassUI';
import { runAgentCommand } from '../services/api';
import {
  buildS24Hardware,
  buildS24Memory,
  clearS24AppCache,
  getS24Metrics,
} from '../services/localDevice';
import { GLASS, SECTION_THEMES } from '../theme/theme';
import {
  ActionResponse,
  AgentSettings,
  HardwareResponse,
  isServerNode,
  MemoryResponse,
  NodeId,
} from '../types/homelab';
import { formatMB } from '../utils/format';
import { DeepAnalysisView } from './DeepAnalysisView';
import { MaintenanceView } from './MaintenanceView';
import { S24StorageView } from './S24StorageView';

type HwSubTab = 'memory' | 'hardware' | 'cleanup' | 'deep' | 'packages';

interface HardwareScreenProps {
  node: NodeId;
  settings: AgentSettings;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  runWithSudo: (
    label: string,
    exec: (password: string) => Promise<ActionResponse>
  ) => Promise<void>;
}

const ACCENT = SECTION_THEMES.hardware.accent;

export function HardwareScreen({
  node,
  settings,
  onToast,
  runWithSudo,
}: HardwareScreenProps) {
  const [subTab, setSubTab] = useState<HwSubTab>('memory');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [memData, setMemData] = useState<MemoryResponse | null>(null);
  const [hwData, setHwData] = useState<HardwareResponse | null>(null);
  const [activeSectionId, setActiveSectionId] = useState<string>('all');

  const loadData = useCallback(async () => {
    if (subTab === 'cleanup' || subTab === 'packages' || subTab === 'deep') {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (node === 's24') {
        const m = await getS24Metrics();
        setMemData(buildS24Memory(m));
        setHwData(buildS24Hardware(m));
        return;
      }

      if (!isServerNode(node)) return;

      if (subTab === 'memory') {
        const res = await runAgentCommand<MemoryResponse>(node, 'memory', { limit: 18 }, settings);
        setMemData(res.data);
      } else {
        const res = await runAgentCommand<HardwareResponse>(node, 'hardware', {}, settings, 35_000);
        setHwData(res.data);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar telemetria');
    } finally {
      setLoading(false);
    }
  }, [node, subTab, settings]);

  useEffect(() => {
    (async () => {
      await loadData();
    })();
  }, [loadData]);

  const copyRow = async (label: string, value: string | number) => {
    const str = String(value);
    await Clipboard.setStringAsync(str);
    Haptics.selectionAsync().catch(() => {});
    onToast(`${label} copiado`, 'success');
  };

  const handleMemoryAction = async (
    action: 'drop-pagecache' | 'drop-all' | 'compact' | 'swap-reset' | 'full-clean',
    label: string
  ) => {
    if (node === 's24') {
      setBusyAction('s24-clean');
      try {
        const res = await clearS24AppCache();
        onToast(
          res.ok
            ? `Cache liberado (${res.freedMB.toFixed(2)} MB)`
            : 'Não foi possível limpar o cache',
          res.ok ? 'success' : 'error'
        );
        await loadData();
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (!isServerNode(node)) return;

    setBusyAction(action);
    try {
      await runWithSudo(label, async (password) => {
        const res = await runAgentCommand<ActionResponse>(
          node,
          'memory-action',
          { action, ...(password ? { password } : {}) },
          settings,
          90_000
        );
        return res.data;
      });
      await loadData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleKillConsumer = (pid: number, name: string) => {
    if (!isServerNode(node) || !pid) return;
    Alert.alert(`Encerrar ${name}?`, `Enviar SIGTERM para PID ${pid}?`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Encerrar',
        style: 'destructive',
        onPress: async () => {
          await runWithSudo(`SIGTERM ${name}`, async (password) => {
            const res = await runAgentCommand<ActionResponse>(
              node,
              'process-kill',
              { pid, signal: 'TERM', ...(password ? { password } : {}) },
              settings
            );
            return res.data;
          });
          await loadData();
        },
      },
    ]);
  };

  // Compute memory breakdown from meminfo (KB)
  const mi = memData?.meminfo || {};
  const totalMB = (mi.MemTotal || 0) / 1024;
  const availMB = (mi.MemAvailable || mi.MemFree || 0) / 1024;
  const freeMB = (mi.MemFree || 0) / 1024;
  const cachedMB = ((mi.Cached || 0) + (mi.SReclaimable || 0)) / 1024;
  const buffersMB = (mi.Buffers || 0) / 1024;
  const activeMB = Math.max(0, totalMB - availMB);
  const usedPct = totalMB > 0 ? (activeMB / totalMB) * 100 : 0;

  // A section id from another node/sub-tab falls back to "Tudo".
  const sectionFilter =
    activeSectionId !== 'all' && (hwData?.sections || []).some((s) => s.id === activeSectionId)
      ? activeSectionId
      : 'all';
  const visibleSections = (hwData?.sections || []).filter(
    (s) => sectionFilter === 'all' || s.id === sectionFilter
  );

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.topControls}>
        <SegmentedTabs
          value={subTab}
          onChange={(next) => {
            setActiveSectionId('all');
            setSubTab(next);
          }}
          accent={ACCENT}
          options={[
            { key: 'memory', label: 'Memória' },
            { key: 'hardware', label: 'Hardware' },
            { key: 'cleanup', label: 'Limpeza' },
            { key: 'deep', label: 'Análise' },
            { key: 'packages', label: 'Pacotes' },
          ]}
        />
      </View>

      {subTab === 'deep' ? (
        !isServerNode(node) ? (
          <S24StorageView settings={settings} onToast={onToast} />
        ) : (
          <DeepAnalysisView key={node} node={node} settings={settings} onToast={onToast} />
        )
      ) : subTab === 'cleanup' || subTab === 'packages' ? (
        <MaintenanceView
          key={`${node}-${subTab}`}
          mode={subTab}
          node={node}
          settings={settings}
          onToast={onToast}
          runWithSudo={runWithSudo}
        />
      ) : (
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={loadData} tintColor={ACCENT} />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={loadData} /> : null}

        {/* MEMORY SUBTAB */}
        {subTab === 'memory' && memData ? (
          <>
            <GlassCard strong>
              <View style={styles.memHero}>
                <RingGauge
                  value={usedPct}
                  size={84}
                  strokeWidth={8}
                  color={usedPct > 85 ? GLASS.danger : usedPct > 70 ? GLASS.warning : ACCENT}
                  centerText={`${Math.round(usedPct)}%`}
                  subLabel="em uso"
                />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.cardTitle}>Composição de RAM</Text>
                  <Text style={styles.bigStat}>
                    {formatMB(activeMB)} / {formatMB(totalMB)}
                  </Text>
                  <Text style={styles.subText}>
                    Disponível: {formatMB(availMB)} · Cache: {formatMB(cachedMB)}
                  </Text>
                </View>
              </View>

              <View style={{ marginTop: 14 }}>
                <StackedBar
                  total={totalMB || 1}
                  segments={[
                    { label: 'Ativa', value: activeMB, color: '#5CE1FF', detail: formatMB(activeMB) },
                    { label: 'Cache', value: cachedMB, color: '#A6F7B8', detail: formatMB(cachedMB) },
                    { label: 'Buffers', value: buffersMB, color: '#FFC98A', detail: formatMB(buffersMB) },
                    { label: 'Livre', value: freeMB, color: 'rgba(255,255,255,0.22)', detail: formatMB(freeMB) },
                  ]}
                />
              </View>
            </GlassCard>

            {/* Cleanup actions */}
            <SectionTitle title="Limpeza & Otimização" accent={ACCENT} />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.btnScroll}
            >
              {node === 's24' ? (
                <ActionButton
                  label="Limpar Cache do App"
                  icon="sparkles-outline"
                  color={ACCENT}
                  busy={busyAction === 's24-clean'}
                  onPress={() => handleMemoryAction('drop-pagecache', 'Limpar Cache')}
                />
              ) : (
                <>
                  <ActionButton
                    label="Drop Cache"
                    icon="water-outline"
                    color={ACCENT}
                    compact
                    busy={busyAction === 'drop-pagecache'}
                    onPress={() => handleMemoryAction('drop-pagecache', 'Limpar Page Cache')}
                  />
                  <ActionButton
                    label="Compactar"
                    icon="contract-outline"
                    color="#A6F7B8"
                    compact
                    busy={busyAction === 'compact'}
                    onPress={() => handleMemoryAction('compact', 'Compactar Memória')}
                  />
                  <ActionButton
                    label="Esvaziar Swap"
                    icon="swap-horizontal-outline"
                    color="#FFC98A"
                    compact
                    busy={busyAction === 'swap-reset'}
                    onPress={() => handleMemoryAction('swap-reset', 'Esvaziar Swap')}
                  />
                  <ActionButton
                    label="Limpeza Completa"
                    icon="sparkles-outline"
                    color="#FFB0C8"
                    compact
                    busy={busyAction === 'full-clean'}
                    onPress={() => handleMemoryAction('full-clean', 'Limpeza Completa')}
                  />
                </>
              )}
            </ScrollView>

            {/* Swap */}
            {memData.swaps && memData.swaps.length > 0 ? (
              <>
                <SectionTitle title="Swap & ZRAM" accent={ACCENT} />
                <GlassCard>
                  <View style={{ gap: 12 }}>
                    {memData.swaps.map((sw) => {
                      const pct = sw.sizeMB > 0 ? (sw.usedMB / sw.sizeMB) * 100 : 0;
                      return (
                        <View key={sw.name} style={{ gap: 5 }}>
                          <View style={styles.rowBetween}>
                            <Text style={styles.monoLabel}>
                              {sw.name} ({sw.type})
                            </Text>
                            <Text style={styles.monoMeta}>
                              {formatMB(sw.usedMB)} / {formatMB(sw.sizeMB)}
                            </Text>
                          </View>
                          <ProgressBar percent={pct} color="#FFC98A" height={7} />
                        </View>
                      );
                    })}
                  </View>
                </GlassCard>
              </>
            ) : null}

            {/* PSI Pressure & Tunables */}
            {(memData.pressure && Object.keys(memData.pressure).length > 0) ||
            (memData.tunables && Object.keys(memData.tunables).length > 0) ? (
              <GlassCard>
                <Text style={styles.cardTitle}>Pressão & Parâmetros</Text>
                <View style={{ gap: 7, marginTop: 10 }}>
                  {Object.entries(memData.pressure || {}).map(([k, v]) => (
                    <View key={k} style={styles.rowBetween}>
                      <Text style={styles.rowLabel}>PSI {k}</Text>
                      <Text style={styles.monoStrong}>{Number(v).toFixed(2)}%</Text>
                    </View>
                  ))}
                  {Object.entries(memData.tunables || {}).map(([k, v]) => (
                    <View key={k} style={styles.rowBetween}>
                      <Text style={styles.rowLabel}>{k}</Text>
                      <Text style={styles.monoStrong}>{String(v)}</Text>
                    </View>
                  ))}
                </View>
              </GlassCard>
            ) : null}

            {/* Container Memory */}
            {memData.containers && memData.containers.length > 0 ? (
              <>
                <SectionTitle title="RAM por Container" accent={ACCENT} />
                <GlassCard>
                  <View style={{ gap: 10 }}>
                    {memData.containers.slice(0, 8).map((c) => (
                      <View key={c.name} style={styles.rowBetween}>
                        <Text style={styles.itemTitle} numberOfLines={1}>
                          {c.name}
                        </Text>
                        <Text style={[styles.monoStrong, { color: ACCENT }]}>
                          {formatMB(c.memMB)}
                          {c.limitMB ? ` / ${formatMB(c.limitMB)}` : ''}
                        </Text>
                      </View>
                    ))}
                  </View>
                </GlassCard>
              </>
            ) : null}

            {/* Top RAM Processes */}
            <SectionTitle title="Maiores Consumidores de RAM" accent={ACCENT} />
            {(memData.processes || []).map((proc) => (
              <GlassCard
                key={`${proc.pid}-${proc.name}`}
                padding={12}
                onPress={
                  node !== 's24' && proc.pid
                    ? () => handleKillConsumer(proc.pid, proc.name)
                    : undefined
                }
              >
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {proc.name}
                    </Text>
                    <Text style={styles.subText} numberOfLines={1}>
                      {proc.pid ? `PID ${proc.pid} · ` : ''}
                      {proc.user || '—'} · {proc.command || ''}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[styles.monoStrong, { color: ACCENT }]}>
                      {formatMB(proc.rssMB)}
                    </Text>
                    {proc.swapMB ? (
                      <Text style={styles.subText}>swap {formatMB(proc.swapMB)}</Text>
                    ) : null}
                  </View>
                </View>
              </GlassCard>
            ))}
          </>
        ) : null}

        {/* HARDWARE SUBTAB */}
        {subTab === 'hardware' && hwData ? (
          <>
            {/* Summary strip */}
            {hwData.summary ? (
              <GlassCard strong>
                <Text style={styles.hwHeroTitle}>
                  {[hwData.summary.vendor, hwData.summary.product]
                    .filter(Boolean)
                    .join(' ') || hwData.summary.hostname || 'Hardware'}
                </Text>
                <Text style={styles.subText}>
                  {hwData.summary.os || '—'} · {hwData.summary.kernel || '—'}
                </Text>
                <View style={styles.summaryGrid}>
                  <View style={styles.summaryPill}>
                    <Text style={styles.summaryKey}>CPU</Text>
                    <Text style={styles.summaryVal} numberOfLines={2}>
                      {hwData.summary.cpu || '—'}
                    </Text>
                  </View>
                  <View style={styles.summaryPill}>
                    <Text style={styles.summaryKey}>RAM</Text>
                    <Text style={styles.summaryVal}>
                      {hwData.summary.memoryGB ? `${hwData.summary.memoryGB} GB` : '—'}{' '}
                      {hwData.summary.memoryType || ''}
                    </Text>
                  </View>
                  {hwData.summary.gpu ? (
                    <View style={styles.summaryPill}>
                      <Text style={styles.summaryKey}>GPU</Text>
                      <Text style={styles.summaryVal} numberOfLines={2}>
                        {hwData.summary.gpu}
                      </Text>
                    </View>
                  ) : null}
                  {hwData.summary.storage ? (
                    <View style={styles.summaryPill}>
                      <Text style={styles.summaryKey}>Armazenamento</Text>
                      <Text style={styles.summaryVal} numberOfLines={2}>
                        {hwData.summary.storage}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </GlassCard>
            ) : null}

            {/* Sensors */}
            {hwData.sensors && hwData.sensors.length > 0 ? (
              <>
                <SectionTitle title="Sensores ao Vivo" accent={ACCENT} />
                <View style={styles.sensorGrid}>
                  {hwData.sensors.slice(0, 12).map((s, idx) => (
                    <GlassCard key={`${s.chip}-${s.label}-${idx}`} style={styles.sensorCard} padding={12}>
                      <Text style={styles.sensorChip} numberOfLines={1}>
                        {s.chip}
                      </Text>
                      <Text style={styles.sensorLabel} numberOfLines={1}>
                        {s.label}
                      </Text>
                      <Text style={[styles.sensorVal, { color: ACCENT }]}>
                        {typeof s.value === 'number'
                          ? `${s.value.toFixed(1)}${s.kind === 'temp' ? ' °C' : ''}`
                          : String(s.value)}
                      </Text>
                    </GlassCard>
                  ))}
                </View>
              </>
            ) : null}

            {/* Section filter chips */}
            {hwData.sections && hwData.sections.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                <TouchableOpacity
                  onPress={() => setActiveSectionId('all')}
                  style={[
                    styles.catChip,
                    sectionFilter === 'all' && {
                      backgroundColor: `${ACCENT}26`,
                      borderColor: ACCENT,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.catChipText,
                      sectionFilter === 'all' && { color: ACCENT, fontWeight: '800' },
                    ]}
                  >
                    Tudo
                  </Text>
                </TouchableOpacity>
                {hwData.sections.map((sec) => (
                  <TouchableOpacity
                    key={sec.id}
                    onPress={() => setActiveSectionId(sec.id)}
                    style={[
                      styles.catChip,
                      sectionFilter === sec.id && {
                        backgroundColor: `${ACCENT}26`,
                        borderColor: ACCENT,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.catChipText,
                        sectionFilter === sec.id && { color: ACCENT, fontWeight: '800' },
                      ]}
                    >
                      {sec.title}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}

            {/* Detailed groups with copyable rows */}
            {visibleSections.map((sec) => (
              <View key={sec.id} style={{ gap: 8 }}>
                <SectionTitle
                  title={sec.title}
                  accent={ACCENT}
                  right={
                    sec.summary ? (
                      <Text style={styles.subText} numberOfLines={1}>
                        {sec.summary}
                      </Text>
                    ) : null
                  }
                />
                {sec.groups.map((grp, gIdx) => (
                  <GlassCard key={`${sec.id}-${grp.title}-${gIdx}`} padding={14}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.cardTitle}>{grp.title}</Text>
                      {grp.subtitle ? <Badge label={grp.subtitle} color={ACCENT} /> : null}
                    </View>
                    <View style={{ gap: 8, marginTop: 10 }}>
                      {grp.rows.map(([k, v], rIdx) => (
                        <TouchableOpacity
                          key={`${k}-${rIdx}`}
                          activeOpacity={0.7}
                          onPress={() => copyRow(k, v)}
                          style={styles.kvRow}
                        >
                          <Text style={styles.kvKey}>{k}</Text>
                          <Text style={styles.kvVal} numberOfLines={2}>
                            {String(v)}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </GlassCard>
                ))}
              </View>
            ))}

            {/* Upgrades */}
            {hwData.upgrades && hwData.upgrades.length > 0 ? (
              <>
                <SectionTitle title="Sugestões & Upgrades" accent={ACCENT} />
                <GlassCard>
                  <View style={{ gap: 8 }}>
                    {hwData.upgrades.map((u, idx) => (
                      <View key={idx} style={styles.upgradeRow}>
                        <Ionicons name="sparkles" size={14} color={ACCENT} />
                        <Text style={styles.upgradeText}>
                          {typeof u === 'string'
                            ? u
                            : u.title
                              ? `${u.title}${u.detail ? ` — ${u.detail}` : ''}`
                              : u.text || ''}
                        </Text>
                      </View>
                    ))}
                  </View>
                </GlassCard>
              </>
            ) : null}
          </>
        ) : null}

        {!loading && ((subTab === 'memory' && !memData) || (subTab === 'hardware' && !hwData)) ? (
          <EmptyState icon="hardware-chip-outline" title="Sem dados disponíveis" />
        ) : null}
      </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  topControls: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 10,
  },
  memHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  bigStat: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  subText: {
    color: GLASS.textMuted,
    fontSize: 11.5,
  },
  btnScroll: {
    gap: 8,
    paddingVertical: 2,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowLabel: {
    color: GLASS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  monoLabel: {
    color: '#FFFFFF',
    fontSize: 12.5,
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
  itemTitle: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  hwHeroTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  summaryPill: {
    width: '48.2%',
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderRadius: 14,
    padding: 10,
    gap: 3,
  },
  summaryKey: {
    color: GLASS.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  summaryVal: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  sensorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sensorCard: {
    width: '48.4%',
    gap: 2,
  },
  sensorChip: {
    color: GLASS.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  sensorLabel: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  sensorVal: {
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 3,
  },
  chipRow: {
    gap: 8,
    paddingVertical: 4,
  },
  catChip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  catChipText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  kvKey: {
    color: GLASS.textSecondary,
    fontSize: 12,
    flex: 0.44,
  },
  kvVal: {
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: 'monospace',
    textAlign: 'right',
    flex: 0.56,
  },
  upgradeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  upgradeText: {
    flex: 1,
    color: GLASS.textSecondary,
    fontSize: 12.5,
    lineHeight: 17,
  },
});
