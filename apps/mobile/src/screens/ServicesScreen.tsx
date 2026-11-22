import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
import { runAgentCommand } from '../services/api';
import {
  getS24Metrics,
  openAndroidSetting,
  pingMeshNodes,
} from '../services/localDevice';
import { GLASS, SECTION_THEMES } from '../theme/theme';
import {
  ActionResponse,
  AgentSettings,
  ContainerDetailResponse,
  ContainerItem,
  ContainersResponse,
  DockerImageItem,
  DockerImagesResponse,
  DockerInspectResponse,
  isServerNode,
  NodeId,
  ProcessItem,
  ProcessesResponse,
  S24NativeMetrics,
  ServiceUnit,
  ServicesResponse,
} from '../types/homelab';
import { formatMB, formatUptime, statusColor } from '../utils/format';

type SubTab = 'services' | 'containers' | 'processes' | 'images';

interface ServicesScreenProps {
  node: NodeId;
  settings: AgentSettings;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  runWithSudo: (
    label: string,
    exec: (password: string) => Promise<ActionResponse>
  ) => Promise<void>;
}

const ACCENT = SECTION_THEMES.services.accent;

export function ServicesScreen({
  node,
  settings,
  onToast,
  runWithSudo,
}: ServicesScreenProps) {
  const [subTab, setSubTab] = useState<SubTab>('services');
  const [query, setQuery] = useState('');
  const [svcFilter, setSvcFilter] = useState<'all' | 'active' | 'failed'>('all');
  const [procSort, setProcSort] = useState<'cpu' | 'mem'>('cpu');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [services, setServices] = useState<ServiceUnit[]>([]);
  const [containers, setContainers] = useState<ContainerItem[]>([]);
  const [dockerAvailable, setDockerAvailable] = useState(true);
  const [processes, setProcesses] = useState<ProcessItem[]>([]);
  const [images, setImages] = useState<DockerImageItem[]>([]);

  // Detail modal states
  const [selectedService, setSelectedService] = useState<ServiceUnit | null>(null);
  const [serviceLogs, setServiceLogs] = useState<string>('');
  const [logsLoading, setLogsLoading] = useState(false);

  const [selectedContainer, setSelectedContainer] = useState<ContainerItem | null>(null);
  const [containerDetail, setContainerDetail] = useState<ContainerDetailResponse | null>(null);
  const [containerInspect, setContainerInspect] = useState<DockerInspectResponse | null>(null);
  const [containerTab, setContainerTab] = useState<'logs' | 'inspect' | 'exec'>('logs');
  const [execCmd, setExecCmd] = useState('');
  const [execOutput, setExecOutput] = useState('');
  const [execBusy, setExecBusy] = useState(false);

  const [selectedProcess, setSelectedProcess] = useState<ProcessItem | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // S24 state
  const [s24Metrics, setS24Metrics] = useState<S24NativeMetrics | null>(null);
  const [meshStatus, setMeshStatus] = useState<{
    homelab: { online: boolean; latencyMs: number | null; viaProxy?: boolean; error?: string };
    mac: { online: boolean; latencyMs: number | null; error?: string };
    rpi: { online: boolean; latencyMs: number | null; viaProxy?: boolean; error?: string };
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (node === 's24') {
        const [m, mesh] = await Promise.all([
          getS24Metrics(),
          pingMeshNodes(settings),
        ]);
        setS24Metrics(m);
        setMeshStatus(mesh);
        return;
      }

      if (!isServerNode(node)) return;

      if (subTab === 'services') {
        const res = await runAgentCommand<ServicesResponse>(node, 'services', {}, settings);
        setServices(res.data.units || []);
      } else if (subTab === 'containers') {
        const res = await runAgentCommand<ContainersResponse>(node, 'containers', {}, settings);
        setDockerAvailable(res.data.available !== false);
        setContainers(res.data.containers || []);
        if (res.data.error) setError(res.data.error);
      } else if (subTab === 'processes') {
        const res = await runAgentCommand<ProcessesResponse>(
          node,
          'processes',
          { limit: 50, sort: procSort },
          settings
        );
        setProcesses(res.data.processes || []);
      } else if (subTab === 'images') {
        const res = await runAgentCommand<DockerImagesResponse>(node, 'docker-images', {}, settings);
        setDockerAvailable(res.data.available !== false);
        setImages(res.data.images || []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar dados');
    } finally {
      setLoading(false);
    }
  }, [node, subTab, procSort, settings]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const openServiceModal = async (unit: ServiceUnit) => {
    setSelectedService(unit);
    setServiceLogs('');
    if (!isServerNode(node)) return;
    setLogsLoading(true);
    try {
      const res = await runAgentCommand<{ ok: boolean; text: string }>(
        node,
        'service-logs',
        { scope: unit.scope, unit: unit.name, lines: 150 },
        settings
      );
      setServiceLogs(res.data.text || '(sem logs)');
    } catch (e) {
      setServiceLogs(`Erro ao carregar logs: ${e instanceof Error ? e.message : 'erro'}`);
    } finally {
      setLogsLoading(false);
    }
  };

  const handleServiceAction = async (
    action: 'start' | 'stop' | 'restart' | 'enable' | 'disable' | 'reset-failed'
  ) => {
    if (!selectedService || !isServerNode(node)) return;
    setActionBusy(true);
    try {
      await runWithSudo(`${action} ${selectedService.name}`, async (password) => {
        const res = await runAgentCommand<ActionResponse>(
          node,
          'service-action',
          {
            scope: selectedService.scope,
            unit: selectedService.name,
            action,
            ...(password ? { password } : {}),
          },
          settings
        );
        return res.data;
      });
      await loadData();
    } finally {
      setActionBusy(false);
    }
  };

  const openContainerModal = async (c: ContainerItem) => {
    setSelectedContainer(c);
    setContainerTab('logs');
    setContainerDetail(null);
    setContainerInspect(null);
    setExecOutput('');
    if (!isServerNode(node)) return;
    setLogsLoading(true);
    try {
      const [det, insp] = await Promise.all([
        runAgentCommand<ContainerDetailResponse>(
          node,
          'container-detail',
          { name: c.name, lines: 150 },
          settings
        ),
        runAgentCommand<DockerInspectResponse>(
          node,
          'docker-inspect',
          { name: c.name },
          settings
        ).catch(() => null),
      ]);
      setContainerDetail(det.data);
      if (insp) setContainerInspect(insp.data);
    } catch (e) {
      setContainerDetail({
        ok: false,
        text: `Erro: ${e instanceof Error ? e.message : 'falhou'}`,
      });
    } finally {
      setLogsLoading(false);
    }
  };

  const handleContainerAction = async (action: 'start' | 'stop' | 'restart') => {
    if (!selectedContainer || !isServerNode(node)) return;
    setActionBusy(true);
    try {
      const res = await runAgentCommand<ActionResponse>(
        node,
        'container-action',
        { name: selectedContainer.name, action },
        settings,
        30_000
      );
      onToast(
        res.data.ok
          ? `Container ${selectedContainer.name}: ${action} OK`
          : res.data.output || 'Falha na ação',
        res.data.ok ? 'success' : 'error'
      );
      await loadData();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDockerExec = async () => {
    if (!selectedContainer || !execCmd.trim() || !isServerNode(node)) return;
    setExecBusy(true);
    try {
      const res = await runAgentCommand<ActionResponse>(
        node,
        'docker-exec',
        { name: selectedContainer.name, command: execCmd.trim() },
        settings,
        30_000
      );
      setExecOutput(res.data.output || (res.data.ok ? '(concluído sem saída)' : 'Erro'));
    } catch (e) {
      setExecOutput(`Erro: ${e instanceof Error ? e.message : 'falhou'}`);
    } finally {
      setExecBusy(false);
    }
  };

  const handleKillProcess = async (signal: 'TERM' | 'KILL') => {
    if (!selectedProcess || !isServerNode(node)) return;
    setActionBusy(true);
    try {
      await runWithSudo(`Sinal ${signal} PID ${selectedProcess.pid}`, async (password) => {
        const res = await runAgentCommand<ActionResponse>(
          node,
          'process-kill',
          { pid: selectedProcess.pid, signal, ...(password ? { password } : {}) },
          settings
        );
        return res.data;
      });
      setSelectedProcess(null);
      await loadData();
    } finally {
      setActionBusy(false);
    }
  };

  const filteredServices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return services.filter((u) => {
      if (svcFilter === 'active' && u.active !== 'active') return false;
      if (svcFilter === 'failed' && u.active !== 'failed') return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        (u.description || '').toLowerCase().includes(q)
      );
    });
  }, [services, query, svcFilter]);

  const filteredContainers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return containers.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.image.toLowerCase().includes(q) ||
        (c.project || '').toLowerCase().includes(q)
    );
  }, [containers, query]);

  const filteredProcesses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return processes.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.command || '').toLowerCase().includes(q) ||
        String(p.pid).includes(q)
    );
  }, [processes, query]);

  const filteredImages = useMemo(() => {
    const q = query.trim().toLowerCase();
    return images.filter((i) => !q || i.name.toLowerCase().includes(q));
  }, [images, query]);

  // Galaxy S24 specialized Android Diagnostics & Quick Intents view
  if (node === 's24') {
    const tsIface = s24Metrics?.interfaces.find((i) => i.isTailscale);
    const intents: {
      key: Parameters<typeof openAndroidSetting>[0];
      label: string;
      icon: keyof typeof Ionicons.glyphMap;
      desc: string;
    }[] = [
      { key: 'tailscale', label: 'Tailscale App', icon: 'shield-checkmark', desc: 'Abrir app / VPN' },
      { key: 'vpn', label: 'Config. VPN', icon: 'lock-closed', desc: 'Túneis Android' },
      { key: 'wifi', label: 'Wi-Fi', icon: 'wifi', desc: 'Redes locais' },
      { key: 'battery', label: 'Bateria', icon: 'battery-charging', desc: 'Energia & economia' },
      { key: 'storage', label: 'Armazenamento', icon: 'save', desc: 'Espaço interno' },
      { key: 'apps', label: 'Aplicativos', icon: 'apps', desc: 'Gerenciar apps' },
      { key: 'display', label: 'Tela', icon: 'sunny', desc: 'Brilho & taxa' },
      { key: 'developer', label: 'Opções Dev', icon: 'code-slash', desc: 'ADB & depuração' },
    ];

    return (
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={loadData} tintColor={ACCENT} />
        }
      >
        <SectionTitle title="Diagnóstico do Galaxy S24" accent={ACCENT} />
        <GlassCard>
          <View style={{ gap: 10 }}>
            <View style={styles.rowBetween}>
              <Text style={styles.rowLabel}>Módulo Nativo S24Inspector</Text>
              <Badge
                label={s24Metrics?.nativeAvailable ? 'ATIVO (KOTLIN)' : 'JS FALLBACK'}
                color={s24Metrics?.nativeAvailable ? GLASS.success : GLASS.warning}
              />
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.rowLabel}>Túnel Tailscale (tun0)</Text>
              <Badge
                label={tsIface ? tsIface.ip : 'Desconectado'}
                color={tsIface ? GLASS.success : GLASS.danger}
              />
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.rowLabel}>Estado Térmico</Text>
              <Badge
                label={(s24Metrics?.thermalStatus || 'none').toUpperCase()}
                color={statusColor(s24Metrics?.thermalStatus)}
              />
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.rowLabel}>Pressão de Memória</Text>
              <Badge
                label={s24Metrics?.lowMemory ? 'ALTA (LOW MEM)' : 'SAUDÁVEL'}
                color={s24Metrics?.lowMemory ? GLASS.danger : GLASS.success}
              />
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.rowLabel}>Bateria & Saúde</Text>
              <Text style={styles.monoStrong}>
                {s24Metrics ? `${Math.round(s24Metrics.batteryLevel)}% · ${s24Metrics.batteryTempC.toFixed(1)}°C · ${s24Metrics.batteryHealth}` : '—'}
              </Text>
            </View>
          </View>
        </GlassCard>

        <SectionTitle title="Saúde da Malha Tailscale" accent={ACCENT} />
        <GlassCard>
          <View style={{ gap: 10 }}>
            <View style={styles.rowBetween}>
              <View style={styles.rowGap}>
                <StatusDot color={meshStatus?.homelab.online ? GLASS.success : GLASS.danger} pulse />
                <Text style={styles.itemTitle}>Home Lab (Ubuntu)</Text>
              </View>
              <Text style={styles.monoStrong}>
                {meshStatus?.homelab.online
                  ? `${meshStatus.homelab.latencyMs}ms${meshStatus.homelab.viaProxy ? ' (proxy)' : ''}`
                  : meshStatus?.homelab.error || 'Offline'}
              </Text>
            </View>
            <View style={styles.rowBetween}>
              <View style={styles.rowGap}>
                <StatusDot color={meshStatus?.mac.online ? GLASS.success : GLASS.danger} pulse />
                <Text style={styles.itemTitle}>Mac mini (Apple M4)</Text>
              </View>
              <Text style={styles.monoStrong}>
                {meshStatus?.mac.online
                  ? `${meshStatus.mac.latencyMs}ms`
                  : meshStatus?.mac.error || 'Offline'}
              </Text>
            </View>
            <View style={styles.rowBetween}>
              <View style={styles.rowGap}>
                <StatusDot color={meshStatus?.rpi.online ? GLASS.success : GLASS.danger} pulse />
                <Text style={styles.itemTitle}>Raspberry Pi (DiegoRPi)</Text>
              </View>
              <Text style={styles.monoStrong}>
                {meshStatus?.rpi.online
                  ? `${meshStatus.rpi.latencyMs}ms${meshStatus.rpi.viaProxy ? ' (proxy)' : ''}`
                  : meshStatus?.rpi.error || 'Offline'}
              </Text>
            </View>
          </View>
        </GlassCard>

        <SectionTitle title="Atalhos do Sistema Android" accent={ACCENT} />
        <View style={styles.intentGrid}>
          {intents.map((item) => (
            <GlassCard
              key={item.key}
              style={styles.intentCard}
              padding={13}
              onPress={() => openAndroidSetting(item.key)}
            >
              <View style={styles.intentIcon}>
                <Ionicons name={item.icon} size={20} color={ACCENT} />
              </View>
              <Text style={styles.intentLabel}>{item.label}</Text>
              <Text style={styles.intentDesc} numberOfLines={1}>
                {item.desc}
              </Text>
            </GlassCard>
          ))}
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.topControls}>
        <SegmentedTabs
          value={subTab}
          onChange={setSubTab}
          accent={ACCENT}
          options={[
            { key: 'services', label: 'Serviços', badge: services.length || undefined },
            { key: 'containers', label: 'Docker', badge: containers.length || undefined },
            { key: 'processes', label: 'Procs' },
            { key: 'images', label: 'Imagens' },
          ]}
        />

        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <Ionicons name="search" size={16} color={GLASS.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Filtrar por nome, imagem, PID..."
              placeholderTextColor={GLASS.textMuted}
              style={styles.searchInput}
            />
            {query ? (
              <TouchableOpacity onPress={() => setQuery('')}>
                <Ionicons name="close-circle" size={16} color={GLASS.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        {subTab === 'services' ? (
          <View style={styles.filterPills}>
            {(['all', 'active', 'failed'] as const).map((f) => (
              <TouchableOpacity
                key={f}
                onPress={() => setSvcFilter(f)}
                style={[
                  styles.filterPill,
                  svcFilter === f && {
                    backgroundColor: `${ACCENT}26`,
                    borderColor: ACCENT,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    svcFilter === f && { color: ACCENT, fontWeight: '800' },
                  ]}
                >
                  {f === 'all' ? 'Todos' : f === 'active' ? 'Ativos' : 'Falhos'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        {subTab === 'processes' ? (
          <View style={styles.filterPills}>
            {(['cpu', 'mem'] as const).map((s) => (
              <TouchableOpacity
                key={s}
                onPress={() => setProcSort(s)}
                style={[
                  styles.filterPill,
                  procSort === s && {
                    backgroundColor: `${ACCENT}26`,
                    borderColor: ACCENT,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    procSort === s && { color: ACCENT, fontWeight: '800' },
                  ]}
                >
                  Ordenar por {s === 'cpu' ? 'CPU' : 'Memória'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={loadData} tintColor={ACCENT} />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={loadData} /> : null}

        {subTab === 'services' &&
          (filteredServices.length === 0 && !loading ? (
            <EmptyState icon="layers-outline" title="Nenhum serviço encontrado" />
          ) : (
            filteredServices.map((u) => (
              <GlassCard
                key={`${u.scope}:${u.name}`}
                padding={13}
                onPress={() => openServiceModal(u)}
              >
                <View style={styles.rowBetween}>
                  <View style={[styles.rowGap, { flex: 1, paddingRight: 8 }]}>
                    <StatusDot color={statusColor(u.active)} pulse={u.active === 'active'} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemTitle} numberOfLines={1}>
                        {u.name}
                      </Text>
                      {u.description ? (
                        <Text style={styles.itemSub} numberOfLines={1}>
                          {u.description}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <Badge label={u.sub || u.active} color={statusColor(u.active)} />
                </View>
                <View style={styles.itemMetaRow}>
                  <Text style={styles.metaChip}>{u.scope}</Text>
                  {u.memoryMB ? <Text style={styles.metaChip}>{formatMB(u.memoryMB)}</Text> : null}
                  {u.activeSeconds ? (
                    <Text style={styles.metaChip}>{formatUptime(u.activeSeconds)}</Text>
                  ) : null}
                  {u.restarts ? (
                    <Text style={[styles.metaChip, { color: GLASS.warning }]}>
                      {u.restarts} restarts
                    </Text>
                  ) : null}
                </View>
              </GlassCard>
            ))
          ))}

        {subTab === 'containers' &&
          (!dockerAvailable ? (
            <EmptyState icon="cube-outline" title="Docker não disponível neste nó" />
          ) : filteredContainers.length === 0 && !loading ? (
            <EmptyState icon="cube-outline" title="Nenhum container encontrado" />
          ) : (
            filteredContainers.map((c) => (
              <GlassCard key={c.id || c.name} padding={13} onPress={() => openContainerModal(c)}>
                <View style={styles.rowBetween}>
                  <View style={[styles.rowGap, { flex: 1, paddingRight: 8 }]}>
                    <StatusDot color={statusColor(c.state)} pulse={c.state === 'running'} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemTitle} numberOfLines={1}>
                        {c.name}
                      </Text>
                      <Text style={styles.itemSub} numberOfLines={1}>
                        {c.image}
                      </Text>
                    </View>
                  </View>
                  <Badge label={c.state} color={statusColor(c.state)} />
                </View>
                <View style={styles.itemMetaRow}>
                  <Text style={styles.metaChip} numberOfLines={1}>
                    {c.status}
                  </Text>
                  {c.project ? <Text style={[styles.metaChip, { color: ACCENT }]}>{c.project}</Text> : null}
                </View>
              </GlassCard>
            ))
          ))}

        {subTab === 'processes' &&
          filteredProcesses.map((p) => (
            <GlassCard key={p.pid} padding={13} onPress={() => setSelectedProcess(p)}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={styles.itemTitle} numberOfLines={1}>
                    {p.name}
                  </Text>
                  <Text style={styles.itemSub} numberOfLines={1}>
                    PID {p.pid} · {p.user || '—'} · {p.command || ''}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.monoStrong, { color: ACCENT }]}>
                    {p.cpu.toFixed(1)}%
                  </Text>
                  <Text style={styles.metaChip}>{formatMB(p.memMB)}</Text>
                </View>
              </View>
            </GlassCard>
          ))}

        {subTab === 'images' &&
          (filteredImages.length === 0 && !loading ? (
            <EmptyState icon="albums-outline" title="Nenhuma imagem Docker encontrada" />
          ) : (
            filteredImages.map((img) => (
              <GlassCard key={img.id + img.name} padding={13}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {img.name}
                    </Text>
                    <Text style={styles.itemSub}>
                      {img.id.slice(0, 12)} · {img.created || ''}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Text style={styles.monoStrong}>{String(img.size)}</Text>
                    <Badge
                      label={img.inUse ? 'Em uso' : 'Livre'}
                      color={img.inUse ? GLASS.success : GLASS.textMuted}
                    />
                  </View>
                </View>
              </GlassCard>
            ))
          ))}
      </ScrollView>

      {/* Service Detail Modal */}
      <Modal
        visible={Boolean(selectedService)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedService(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {selectedService?.name}
                </Text>
                <Text style={styles.modalSub} numberOfLines={2}>
                  {selectedService?.description || selectedService?.scope}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setSelectedService(null)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <View style={styles.actionWrap}>
              <ActionButton
                label="Start"
                icon="play"
                color={GLASS.success}
                compact
                busy={actionBusy}
                onPress={() => handleServiceAction('start')}
              />
              <ActionButton
                label="Restart"
                icon="refresh"
                color={ACCENT}
                compact
                busy={actionBusy}
                onPress={() => handleServiceAction('restart')}
              />
              <ActionButton
                label="Stop"
                icon="stop"
                color={GLASS.danger}
                compact
                busy={actionBusy}
                onPress={() => handleServiceAction('stop')}
              />
              <ActionButton
                label="Enable"
                color={GLASS.info}
                compact
                busy={actionBusy}
                onPress={() => handleServiceAction('enable')}
              />
              <ActionButton
                label="Disable"
                color={GLASS.warning}
                compact
                busy={actionBusy}
                onPress={() => handleServiceAction('disable')}
              />
            </View>

            <Text style={styles.logHeader}>Logs Recentes (150 linhas)</Text>
            <ScrollView style={styles.logBox}>
              {logsLoading ? (
                <ActivityIndicator color={ACCENT} style={{ marginTop: 20 }} />
              ) : (
                <Text style={styles.logText} selectable>
                  {serviceLogs}
                </Text>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Container Detail Modal */}
      <Modal
        visible={Boolean(selectedContainer)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedContainer(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {selectedContainer?.name}
                </Text>
                <Text style={styles.modalSub} numberOfLines={1}>
                  {selectedContainer?.image}
                  {containerDetail?.cpu ? ` · CPU ${containerDetail.cpu}` : ''}
                  {containerDetail?.memory ? ` · RAM ${containerDetail.memory}` : ''}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setSelectedContainer(null)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <View style={styles.actionWrap}>
              <ActionButton
                label="Start"
                icon="play"
                color={GLASS.success}
                compact
                busy={actionBusy}
                onPress={() => handleContainerAction('start')}
              />
              <ActionButton
                label="Restart"
                icon="refresh"
                color={ACCENT}
                compact
                busy={actionBusy}
                onPress={() => handleContainerAction('restart')}
              />
              <ActionButton
                label="Stop"
                icon="stop"
                color={GLASS.danger}
                compact
                busy={actionBusy}
                onPress={() => handleContainerAction('stop')}
              />
            </View>

            <View style={{ marginVertical: 10 }}>
              <SegmentedTabs
                value={containerTab}
                onChange={setContainerTab}
                accent={ACCENT}
                options={[
                  { key: 'logs', label: 'Logs' },
                  { key: 'inspect', label: 'Inspect' },
                  { key: 'exec', label: 'Exec' },
                ]}
              />
            </View>

            {containerTab === 'logs' ? (
              <ScrollView style={styles.logBox}>
                {logsLoading ? (
                  <ActivityIndicator color={ACCENT} style={{ marginTop: 20 }} />
                ) : (
                  <Text style={styles.logText} selectable>
                    {containerDetail?.text || '(sem logs)'}
                  </Text>
                )}
              </ScrollView>
            ) : null}

            {containerTab === 'inspect' ? (
              <ScrollView style={styles.logBox}>
                <Text style={styles.logText} selectable>
                  {containerInspect
                    ? JSON.stringify(containerInspect, null, 2)
                    : 'Sem dados de inspect'}
                </Text>
              </ScrollView>
            ) : null}

            {containerTab === 'exec' ? (
              <View style={{ flex: 1, gap: 10 }}>
                <View style={styles.execRow}>
                  <TextInput
                    value={execCmd}
                    onChangeText={setExecCmd}
                    placeholder="Ex: ls -la /app ou env"
                    placeholderTextColor={GLASS.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.execInput}
                    onSubmitEditing={handleDockerExec}
                  />
                  <ActionButton
                    label="Exec"
                    color={ACCENT}
                    compact
                    busy={execBusy}
                    onPress={handleDockerExec}
                  />
                </View>
                <ScrollView style={styles.logBox}>
                  <Text style={styles.logText} selectable>
                    {execOutput || 'Digite um comando para executar dentro do container.'}
                  </Text>
                </ScrollView>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>

      {/* Process Kill Modal */}
      <Modal
        visible={Boolean(selectedProcess)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedProcess(null)}
      >
        <View style={styles.centerBackdrop}>
          <View style={styles.dialog}>
            <Text style={styles.modalTitle}>
              {selectedProcess?.name} (PID {selectedProcess?.pid})
            </Text>
            <Text style={styles.procCmd} selectable>
              {selectedProcess?.command || selectedProcess?.name}
            </Text>
            <View style={styles.itemMetaRow}>
              <Text style={styles.metaChip}>
                CPU: {selectedProcess?.cpu.toFixed(1)}%
              </Text>
              <Text style={styles.metaChip}>
                RAM: {formatMB(selectedProcess?.memMB)}
              </Text>
              <Text style={styles.metaChip}>User: {selectedProcess?.user}</Text>
            </View>
            <View style={[styles.actionWrap, { marginTop: 14 }]}>
              <ActionButton
                label="SIGTERM"
                icon="hand-left-outline"
                color={GLASS.warning}
                compact
                busy={actionBusy}
                onPress={() => handleKillProcess('TERM')}
              />
              <ActionButton
                label="SIGKILL"
                icon="skull-outline"
                color={GLASS.danger}
                compact
                busy={actionBusy}
                onPress={() => handleKillProcess('KILL')}
              />
              <ActionButton
                label="Fechar"
                color={GLASS.textSecondary}
                compact
                onPress={() => setSelectedProcess(null)}
              />
            </View>
          </View>
        </View>
      </Modal>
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
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 8,
  },
  searchRow: {
    flexDirection: 'row',
    gap: 8,
  },
  searchBox: {
    flex: 1,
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
  filterPills: {
    flexDirection: 'row',
    gap: 8,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  filterPillText: {
    color: GLASS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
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
  rowLabel: {
    color: GLASS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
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
  itemMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  metaChip: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontFamily: 'monospace',
  },
  monoStrong: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  intentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  intentCard: {
    width: '48.4%',
    gap: 5,
  },
  intentIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(166, 247, 184, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  intentLabel: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  intentDesc: {
    color: GLASS.textMuted,
    fontSize: 11,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3, 8, 6, 0.8)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    height: '82%',
    backgroundColor: '#0A1E13',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(166, 247, 184, 0.24)',
    padding: 18,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  modalSub: {
    color: GLASS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  logHeader: {
    color: ACCENT,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 14,
    marginBottom: 6,
  },
  logBox: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 10,
  },
  logText: {
    color: '#E2FBE8',
    fontSize: 11,
    fontFamily: 'monospace',
    lineHeight: 16,
  },
  execRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  execInput: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#FFFFFF',
    fontSize: 12.5,
    fontFamily: 'monospace',
  },
  centerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 14, 0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  dialog: {
    width: '100%',
    backgroundColor: '#0D2116',
    borderWidth: 1,
    borderColor: 'rgba(166, 247, 184, 0.28)',
    borderRadius: 22,
    padding: 18,
  },
  procCmd: {
    color: GLASS.textSecondary,
    fontSize: 11.5,
    fontFamily: 'monospace',
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderRadius: 12,
    padding: 10,
    marginTop: 10,
  },
});
