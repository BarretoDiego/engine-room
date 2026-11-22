import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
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
  MONO_FONT,
  SectionTitle,
  SegmentedTabs,
  StatusDot,
} from '../components/GlassUI';
import { JobConsoleModal, RecentJobsCard, useJobRunner } from '../components/JobsUI';
import { runAgentCommand } from '../services/api';
import { jobToActionResponse } from '../services/jobs';
import { GLASS, NODES, SECTION_THEMES } from '../theme/theme';
import {
  AIAgentActionResponse,
  AIAgentInfo,
  AIAgentsResponse,
  AgentSettings,
  isServerNode,
  NodeId,
  ServerNodeId,
} from '../types/homelab';

export interface AIAgentsViewProps {
  node: NodeId;
  settings: AgentSettings;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

type RemoteNodeId = ServerNodeId;
type AgentFilter = 'installed' | 'all';
type IoniconName = keyof typeof Ionicons.glyphMap;

interface PromptTurn {
  id: string;
  agentId: string;
  agentName: string;
  agentAccent: string;
  nodeName: string;
  cwd: string;
  prompt: string;
  output: string;
  ok: boolean;
  durationMs?: number;
  timestamp: string;
}

const ACCENT = SECTION_THEMES.terminal.accent;

const REMOTE_NODE_CHOICES: { id: RemoteNodeId; label: string; icon: IoniconName }[] = [
  { id: 'mac', label: 'Mac mini', icon: 'desktop-outline' },
  { id: 'homelab', label: 'Home Lab', icon: 'server-outline' },
  { id: 'rpi', label: 'Raspberry Pi', icon: 'hardware-chip-outline' },
];

const QUICK_PROMPTS = [
  'Resuma o status do repositório git atual',
  'Liste os últimos 5 commits com resumo',
  'Verifique se há erros ou processos travados',
];

const AGENT_ACCENT_FALLBACKS: Record<string, string> = {
  claude: '#E89B6C',
  'app-claude': '#E89B6C',
  codex: '#6EE7B7',
  opencode: '#FCD34D',
  'app-opencode': '#FCD34D',
  gemini: '#7DD3FC',
  antigravity: '#C4B5FD',
  t3: '#5CE1FF',
  'app-t3': '#5CE1FF',
  cline: '#F472B6',
  copilot: '#A5B4FC',
  pi: '#FDA4AF',
  grok: '#FB923C',
  ollama: '#FDE68A',
};

function resolveAgentAccent(agent: AIAgentInfo): string {
  if (agent.accent && /^#[0-9A-Fa-f]{6}$/.test(agent.accent.trim())) {
    return agent.accent.trim();
  }
  const idLower = agent.id.toLowerCase();
  if (AGENT_ACCENT_FALLBACKS[idLower]) {
    return AGENT_ACCENT_FALLBACKS[idLower];
  }
  for (const [key, color] of Object.entries(AGENT_ACCENT_FALLBACKS)) {
    if (idLower.includes(key)) return color;
  }
  return ACCENT;
}

function resolveAgentIcon(agent: AIAgentInfo): IoniconName {
  if (agent.icon) {
    const trimmed = agent.icon.trim();
    if (trimmed in Ionicons.glyphMap) {
      return trimmed as IoniconName;
    }
    const lower = trimmed.toLowerCase();
    if (lower.includes('sparkle') || lower.includes('wand') || lower.includes('star')) {
      return 'sparkles-outline';
    }
    if (lower.includes('terminal') || lower.includes('console') || lower.includes('prompt')) {
      return 'terminal-outline';
    }
    if (lower.includes('code') || lower.includes('chevron')) return 'code-slash-outline';
    if (lower.includes('planet') || lower.includes('orbit') || lower.includes('rocket')) {
      return 'planet-outline';
    }
    if (lower.includes('desktop') || lower.includes('mac') || lower.includes('window')) {
      return 'desktop-outline';
    }
    if (lower.includes('cube') || lower.includes('box') || lower.includes('llama')) {
      return 'cube-outline';
    }
    if (lower.includes('flash') || lower.includes('bolt')) return 'flash-outline';
    if (lower.includes('chat') || lower.includes('bubble')) return 'chatbubbles-outline';
  }

  const id = agent.id.toLowerCase();
  if (agent.kind === 'app' || id.startsWith('app-')) return 'apps-outline';
  if (id.includes('claude')) return 'sparkles-outline';
  if (id.includes('codex')) return 'code-slash-outline';
  if (id.includes('opencode')) return 'terminal-outline';
  if (id.includes('gemini')) return 'diamond-outline';
  if (id.includes('antigravity')) return 'planet-outline';
  if (id.includes('t3')) return 'layers-outline';
  if (id.includes('cline')) return 'git-branch-outline';
  if (id.includes('copilot')) return 'airplane-outline';
  if (id.includes('ollama')) return 'cube-outline';
  if (id.includes('grok')) return 'flash-outline';
  if (id.includes('pi')) return 'hardware-chip-outline';
  return agent.kind === 'service' ? 'server-outline' : 'terminal-outline';
}

function formatDuration(ms?: number): string {
  if (ms == null || !Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)}s`;
}

function nowTimeLabel(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function defaultCwdForNode(target: RemoteNodeId): string {
  if (target === 'mac') return '~/Developer/personal/homelab';
  return '~';
}

export function AIAgentsView({ node, settings, onToast }: AIAgentsViewProps) {
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const promptSectionY = useRef(0);

  // When on Galaxy S24, allow querying Mac mini / Home Lab / RPi directly from this screen
  const [s24TargetNode, setS24TargetNode] = useState<RemoteNodeId>('mac');
  const effectiveNode: RemoteNodeId = isServerNode(node) ? node : s24TargetNode;

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agents, setAgents] = useState<AIAgentInfo[]>([]);
  const [meta, setMeta] = useState<{ latencyMs?: number; viaProxy?: boolean } | null>(null);
  const [filter, setFilter] = useState<AgentFilter>('installed');

  // Action states
  const [busyAgentId, setBusyAgentId] = useState<string | null>(null);
  const [busyActionKind, setBusyActionKind] = useState<'install' | 'update' | 'launch' | null>(null);
  const [updatingAll, setUpdatingAll] = useState<{
    current: number;
    total: number;
    agentName: string;
  } | null>(null);
  const [lastUpdateLog, setLastUpdateLog] = useState<{
    title: string;
    text: string;
    ok: boolean;
  } | null>(null);

  // Prompt runner state
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [cwd, setCwd] = useState<string>(defaultCwdForNode(effectiveNode));
  const [promptText, setPromptText] = useState('');
  const [promptRunning, setPromptRunning] = useState(false);
  const [promptStartedAt, setPromptStartedAt] = useState(0);
  const [clockNow, setClockNow] = useState(0);
  const elapsedSec =
    promptRunning && promptStartedAt > 0
      ? Math.max(0, Math.floor((clockNow - promptStartedAt) / 1000))
      : 0;
  const [history, setHistory] = useState<PromptTurn[]>([]);

  // Install / update run as agent jobs (≥ 2.2) with a live log; older agents use /cmd.
  const jobs = useJobRunner(effectiveNode, settings, onToast);

  const runAgentAction = async (
    agent: AIAgentInfo,
    action: 'install' | 'update',
    label: string
  ): Promise<AIAgentActionResponse> => {
    if (await jobs.ensureSupported()) {
      const timeout = action === 'install' ? 900 : 600;
      const { done } = await jobs.start({
        label,
        command: 'ai-agent-action',
        params: { id: agent.id, action, timeout },
        timeoutSec: timeout + 60,
        notify: false,
      });
      const job = await done;
      const r = jobToActionResponse(job);
      const resultOutput = job.result?.output;
      return {
        ok: r.ok,
        version: r.version,
        output: r.ok && typeof resultOutput === 'string' ? resultOutput : undefined,
        error: r.ok ? undefined : r.error,
      };
    }
    const res = await runAgentCommand<AIAgentActionResponse>(
      effectiveNode,
      'ai-agent-action',
      { id: agent.id, action, timeout: action === 'install' ? 240 : 115 },
      settings,
      action === 'install' ? 250_000 : 120_000
    );
    return res.data;
  };

  const loadAgents = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await runAgentCommand<AIAgentsResponse>(
          effectiveNode,
          'ai-agents',
          {},
          settings,
          30_000
        );
        const list = Array.isArray(res.data?.agents) ? res.data.agents : [];
        setAgents(list);
        setMeta({ latencyMs: res.latencyMs, viaProxy: res.viaProxy });

        const nextDefaultCwd = res.data?.defaultCwd || defaultCwdForNode(effectiveNode);
        setCwd(nextDefaultCwd);

        const promptable = list.filter((a) => a.installed && a.canRunPrompt);
        setSelectedAgentId((prev) => {
          if (prev && promptable.some((a) => a.id === prev)) return prev;
          const claude = promptable.find((a) => a.id.toLowerCase() === 'claude');
          return claude?.id || promptable[0]?.id || '';
        });
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : `Não foi possível listar agentes IA em ${NODES[effectiveNode].name}`
        );
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [effectiveNode, settings]
  );

  // Per-node resets happen where the target changes (parent key / target picker).
  useEffect(() => {
    (async () => {
      await loadAgents();
    })();
  }, [loadAgents]);

  useEffect(() => {
    if (!promptRunning) return;
    const timer = setInterval(() => setClockNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [promptRunning]);

  const installedAgents = useMemo(() => agents.filter((a) => a.installed), [agents]);
  const promptCapableAgents = useMemo(
    () => installedAgents.filter((a) => a.canRunPrompt),
    [installedAgents]
  );
  const updatableCliAgents = useMemo(
    () => installedAgents.filter((a) => a.canUpdate && a.kind !== 'app'),
    [installedAgents]
  );
  const runningCount = useMemo(
    () => installedAgents.filter((a) => a.running).length,
    [installedAgents]
  );

  const visibleAgents = useMemo(() => {
    const base = filter === 'installed' ? installedAgents : agents;
    return [...base].sort((a, b) => {
      if (a.installed !== b.installed) return a.installed ? -1 : 1;
      if (Boolean(a.running) !== Boolean(b.running)) return a.running ? -1 : 1;
      if (Boolean(a.canRunPrompt) !== Boolean(b.canRunPrompt)) return a.canRunPrompt ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [agents, filter, installedAgents]);

  const selectedAgent = useMemo(
    () =>
      promptCapableAgents.find((a) => a.id === selectedAgentId) ||
      promptCapableAgents[0] ||
      null,
    [promptCapableAgents, selectedAgentId]
  );

  const handleSelectPromptAgent = (agent: AIAgentInfo, shouldScroll = false) => {
    Haptics.selectionAsync().catch(() => {});
    setSelectedAgentId(agent.id);
    if (shouldScroll && scrollRef.current && promptSectionY.current > 0) {
      scrollRef.current.scrollTo({
        y: Math.max(0, promptSectionY.current - 12),
        animated: true,
      });
    }
  };

  const handleInstallSingle = async (agent: AIAgentInfo) => {
    if (busyAgentId || updatingAll) return;
    setBusyAgentId(agent.id);
    setBusyActionKind('install');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onToast(`Instalando ${agent.name} em ${NODES[effectiveNode].name}...`, 'info');
    try {
      const data = await runAgentAction(agent, 'install', `Instalar ${agent.name}`);
      if (data.ok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        const verSuffix = data.version ? ` (${data.version})` : '';
        onToast(`${agent.name} instalado${verSuffix}!`, 'success');
        if (data.output) {
          setLastUpdateLog({
            title: `Instalação ${agent.name}${verSuffix}`,
            text: data.output,
            ok: true,
          });
        }
        await loadAgents(true);
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        const errMsg = data.error || data.output || 'Falha ao instalar';
        onToast(`${agent.name}: ${errMsg.slice(0, 90)}`, 'error');
        setLastUpdateLog({
          title: `Erro ao instalar ${agent.name}`,
          text: errMsg,
          ok: false,
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao instalar agente';
      onToast(`${agent.name}: ${msg}`, 'error');
      setLastUpdateLog({
        title: `Erro ao instalar ${agent.name}`,
        text: msg,
        ok: false,
      });
    } finally {
      setBusyAgentId(null);
      setBusyActionKind(null);
    }
  };

  const handleUpdateSingle = async (agent: AIAgentInfo) => {
    if (busyAgentId || updatingAll) return;
    setBusyAgentId(agent.id);
    setBusyActionKind('update');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onToast(`Atualizando ${agent.name}...`, 'info');
    try {
      const data = await runAgentAction(agent, 'update', `Atualizar ${agent.name}`);
      if (data.ok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        const verSuffix = data.version ? ` → ${data.version}` : '';
        onToast(`${agent.name} atualizado${verSuffix}`, 'success');
        if (data.version) {
          setAgents((prev) =>
            prev.map((item) =>
              item.id === agent.id ? { ...item, version: data.version || item.version } : item
            )
          );
        }
        if (data.output) {
          setLastUpdateLog({
            title: `Update ${agent.name}${verSuffix}`,
            text: data.output,
            ok: true,
          });
        }
        await loadAgents(true);
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        const errMsg = data.error || data.output || 'Falha ao atualizar';
        onToast(`${agent.name}: ${errMsg.slice(0, 90)}`, 'error');
        setLastUpdateLog({
          title: `Erro ao atualizar ${agent.name}`,
          text: errMsg,
          ok: false,
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao atualizar agente';
      onToast(`${agent.name}: ${msg}`, 'error');
      setLastUpdateLog({
        title: `Erro ao atualizar ${agent.name}`,
        text: msg,
        ok: false,
      });
    } finally {
      setBusyAgentId(null);
      setBusyActionKind(null);
    }
  };

  const handleUpdateAll = async () => {
    if (updatingAll || busyAgentId) return;
    const targets = updatableCliAgents;
    if (targets.length === 0) {
      onToast('Nenhum agente CLI atualizável instalado neste nó', 'info');
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    const logs: string[] = [];
    let okCount = 0;
    let failCount = 0;

    for (let i = 0; i < targets.length; i += 1) {
      const agent = targets[i];
      setUpdatingAll({ current: i + 1, total: targets.length, agentName: agent.name });
      onToast(`Atualizando (${i + 1}/${targets.length}): ${agent.name}...`, 'info');
      try {
        const data = await runAgentAction(
          agent,
          'update',
          `Atualizar ${agent.name} (${i + 1}/${targets.length})`
        );
        if (data.ok) {
          okCount += 1;
          const ver = data.version ? ` (${data.version})` : '';
          logs.push(`✓ ${agent.name}${ver}`);
        } else {
          failCount += 1;
          logs.push(`✕ ${agent.name}: ${data.error || data.output || 'falha'}`);
        }
      } catch (e) {
        failCount += 1;
        logs.push(`✕ ${agent.name}: ${e instanceof Error ? e.message : 'erro'}`);
      }
    }

    setUpdatingAll(null);
    Haptics.notificationAsync(
      failCount === 0
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Warning
    ).catch(() => {});
    onToast(
      failCount === 0
        ? `${okCount} agente(s) atualizado(s) com sucesso`
        : `${okCount} ok · ${failCount} falha(s) ao atualizar`,
      failCount === 0 ? 'success' : 'error'
    );
    setLastUpdateLog({
      title: `Atualizar Todos · ${okCount}/${targets.length} ok`,
      text: logs.join('\n'),
      ok: failCount === 0,
    });
    await loadAgents(true);
  };

  const handleLaunchApp = async (agent: AIAgentInfo) => {
    if (busyAgentId || updatingAll) return;
    setBusyAgentId(agent.id);
    setBusyActionKind('launch');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      const res = await runAgentCommand<AIAgentActionResponse>(
        effectiveNode,
        'ai-agent-action',
        { id: agent.id, action: 'launch', timeout: 25 },
        settings,
        30_000
      );
      if (res.data.ok) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onToast(`${agent.name} aberto em ${NODES[effectiveNode].name}`, 'success');
        await loadAgents(true);
      } else {
        onToast(res.data.error || `Falha ao abrir ${agent.name}`, 'error');
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : `Erro ao abrir ${agent.name}`, 'error');
    } finally {
      setBusyAgentId(null);
      setBusyActionKind(null);
    }
  };

  const handleSendPrompt = async (promptOverride?: string) => {
    const cleanPrompt = (promptOverride ?? promptText).trim();
    if (!selectedAgent || !cleanPrompt || promptRunning) return;

    const agent = selectedAgent;
    const agentAccent = resolveAgentAccent(agent);
    const activeCwd = cwd.trim() || defaultCwdForNode(effectiveNode);

    setPromptStartedAt(Date.now());
    setClockNow(Date.now());
    setPromptRunning(true);
    setPromptText('');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const startedAt = Date.now();

    try {
      const res = await runAgentCommand<AIAgentActionResponse>(
        effectiveNode,
        'ai-agent-action',
        {
          id: agent.id,
          action: 'prompt',
          prompt: cleanPrompt,
          cwd: activeCwd,
          timeout: 115,
        },
        settings,
        120_000
      );
      const data = res.data;
      const durationMs = data.durationMs ?? Date.now() - startedAt;
      const text =
        (data.ok ? data.output : data.error || data.output) ||
        (data.ok ? '(sem saída)' : 'Falha ao executar prompt');

      const turn: PromptTurn = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        agentId: agent.id,
        agentName: agent.name,
        agentAccent,
        nodeName: NODES[effectiveNode].name,
        cwd: activeCwd,
        prompt: cleanPrompt,
        output: text,
        ok: Boolean(data.ok),
        durationMs,
        timestamp: nowTimeLabel(),
      };
      setHistory((prev) => [turn, ...prev].slice(0, 20));
      Haptics.notificationAsync(
        data.ok
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Error
      ).catch(() => {});
    } catch (e) {
      const errText = e instanceof Error ? e.message : 'Erro de conexão com o agente';
      const turn: PromptTurn = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        agentId: agent.id,
        agentName: agent.name,
        agentAccent,
        nodeName: NODES[effectiveNode].name,
        cwd: activeCwd,
        prompt: cleanPrompt,
        output: errText,
        ok: false,
        durationMs: Date.now() - startedAt,
        timestamp: nowTimeLabel(),
      };
      setHistory((prev) => [turn, ...prev].slice(0, 20));
      onToast(errText, 'error');
    } finally {
      setPromptRunning(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    await Clipboard.setStringAsync(text);
    Haptics.selectionAsync().catch(() => {});
    onToast(`${label} copiada`, 'success');
  };

  const activeAgentAccent = selectedAgent ? resolveAgentAccent(selectedAgent) : ACCENT;

  return (
    <ScrollView
      ref={scrollRef}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl refreshing={loading} onRefresh={() => loadAgents()} tintColor={ACCENT} />
      }
    >
      {/* S24 Remote Node Picker Banner */}
      {node === 's24' ? (
        <GlassCard strong padding={14} style={styles.s24Banner}>
          <View style={styles.s24Header}>
            <View style={[styles.iconBadge, { backgroundColor: `${ACCENT}24`, borderColor: `${ACCENT}55` }]}>
              <Ionicons name="sparkles" size={18} color={ACCENT} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.s24Title}>Agentes IA Remotos via Tailscale</Text>
              <Text style={styles.s24Sub}>
                Seus agentes rodam no Mac mini, Home Lab ou Raspberry Pi. Escolha um nó para operar
                direto do Galaxy S24:
              </Text>
            </View>
          </View>
          <View style={styles.s24NodeRow}>
            {REMOTE_NODE_CHOICES.map((opt) => {
              const active = s24TargetNode === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  activeOpacity={0.8}
                  onPress={() => {
                    if (!active) {
                      Haptics.selectionAsync().catch(() => {});
                      setS24TargetNode(opt.id);
                      setLastUpdateLog(null);
                      setCwd(defaultCwdForNode(opt.id));
                    }
                  }}
                  style={[
                    styles.s24NodePill,
                    active && {
                      backgroundColor: `${ACCENT}2A`,
                      borderColor: `${ACCENT}88`,
                    },
                  ]}
                >
                  <Ionicons
                    name={opt.icon}
                    size={13}
                    color={active ? ACCENT : GLASS.textSecondary}
                  />
                  <Text style={[styles.s24NodeText, active && { color: ACCENT }]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </GlassCard>
      ) : null}

      {error ? <ErrorBanner message={error} onRetry={() => loadAgents()} /> : null}

      {/* Header Summary Card */}
      <GlassCard strong padding={15} style={{ gap: 12 }}>
        <View style={styles.heroTop}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.eyebrow}>
              AI AGENTS HUB · {NODES[effectiveNode].name.toUpperCase()}
            </Text>
            <View style={styles.heroCountRow}>
              <Text style={styles.heroCount}>{installedAgents.length}</Text>
              <Text style={styles.heroCountLabel}>
                {installedAgents.length === 1 ? 'agente instalado' : 'agentes instalados'}
              </Text>
            </View>
            <View style={styles.heroBadges}>
              <Badge
                label={`${promptCapableAgents.length} prompt`}
                color={ACCENT}
              />
              {runningCount > 0 ? (
                <Badge label={`${runningCount} ativo${runningCount > 1 ? 's' : ''}`} color={GLASS.success} />
              ) : null}
              {meta?.latencyMs ? (
                <Badge label={`${meta.latencyMs}ms`} color={GLASS.info} />
              ) : null}
              {meta?.viaProxy ? <Badge label="PROXY" color={GLASS.warning} /> : null}
            </View>
          </View>

          <View style={[styles.heroOrb, { borderColor: `${ACCENT}55`, backgroundColor: `${ACCENT}1A` }]}>
            <Ionicons name="sparkles" size={26} color={ACCENT} />
          </View>
        </View>

        {updatingAll ? (
          <View style={styles.progressBanner}>
            <ActivityIndicator size="small" color={ACCENT} />
            <Text style={styles.progressText} numberOfLines={2}>
              Atualizando {updatingAll.current}/{updatingAll.total}: {updatingAll.agentName}...
            </Text>
          </View>
        ) : null}

        <View style={styles.heroActions}>
          <View style={{ flex: 1 }}>
            <ActionButton
              label="Atualizar lista"
              icon="refresh-outline"
              color={ACCENT}
              compact
              busy={loading}
              disabled={Boolean(updatingAll)}
              onPress={() => loadAgents()}
            />
          </View>
          <View style={{ flex: 1 }}>
            <ActionButton
              label={
                updatingAll
                  ? `${updatingAll.current}/${updatingAll.total}...`
                  : `Atualizar Todos${updatableCliAgents.length > 0 ? ` (${updatableCliAgents.length})` : ''}`
              }
              icon="cloud-download-outline"
              color={GLASS.success}
              compact
              busy={Boolean(updatingAll)}
              disabled={updatableCliAgents.length === 0 || Boolean(busyAgentId)}
              onPress={handleUpdateAll}
            />
          </View>
        </View>
      </GlassCard>

      <JobConsoleModal runner={jobs} accent={ACCENT} />
      <RecentJobsCard runner={jobs} accent={ACCENT} />

      {/* Update Log Output Box (when present) */}
      {lastUpdateLog ? (
        <GlassCard
          padding={13}
          style={{
            gap: 8,
            borderColor: lastUpdateLog.ok ? 'rgba(74, 222, 128, 0.35)' : 'rgba(251, 113, 133, 0.4)',
          }}
        >
          <View style={styles.rowBetween}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 }}>
              <StatusDot color={lastUpdateLog.ok ? GLASS.success : GLASS.danger} size={7} />
              <Text style={styles.logTitle} numberOfLines={1}>
                {lastUpdateLog.title}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setLastUpdateLog(null)}
              style={styles.miniIconBtn}
            >
              <Ionicons name="close" size={14} color={GLASS.textSecondary} />
            </TouchableOpacity>
          </View>
          <View style={styles.logConsole}>
            <Text style={styles.logText} selectable>
              {lastUpdateLog.text.slice(0, 2400)}
            </Text>
          </View>
        </GlassCard>
      ) : null}

      {/* Filter Toggle */}
      <SegmentedTabs
        value={filter}
        onChange={setFilter}
        accent={ACCENT}
        options={[
          { key: 'installed', label: 'Instalados', badge: installedAgents.length },
          { key: 'all', label: 'Todos', badge: agents.length },
        ]}
      />

      {/* Agent Cards List */}
      <SectionTitle
        title={`Agentes em ${NODES[effectiveNode].name}`}
        accent={ACCENT}
        right={
          <Text style={styles.countMeta}>
            {visibleAgents.length} exibido{visibleAgents.length === 1 ? '' : 's'}
          </Text>
        }
      />

      {loading && agents.length === 0 ? (
        <GlassCard padding={24} style={styles.loadingCard}>
          <ActivityIndicator size="small" color={ACCENT} />
          <Text style={styles.loadingText}>
            Descobrindo agentes IA em {NODES[effectiveNode].name}...
          </Text>
        </GlassCard>
      ) : visibleAgents.length === 0 ? (
        <EmptyState
          icon="sparkles-outline"
          title={filter === 'installed' ? 'Nenhum agente instalado detectado' : 'Nenhum agente retornado'}
          subtitle={
            filter === 'installed'
              ? 'Toque em "Todos" para ver os agentes suportados ou atualize a lista.'
              : 'Verifique se o agente homelab está atualizado neste nó.'
          }
        />
      ) : (
        <View style={{ gap: 9 }}>
          {visibleAgents.map((agent) => {
            const agentColor = resolveAgentAccent(agent);
            const iconName = resolveAgentIcon(agent);
            const isSelected = selectedAgent?.id === agent.id && agent.installed && agent.canRunPrompt;
            const isInstallingThis = busyAgentId === agent.id && busyActionKind === 'install';
            const isUpdatingThis = busyAgentId === agent.id && busyActionKind === 'update';
            const isLaunchingThis = busyAgentId === agent.id && busyActionKind === 'launch';
            const kindLabel =
              agent.kind === 'app' ? 'APP' : agent.kind === 'service' ? 'SERVICE' : 'CLI';

            return (
              <GlassCard
                key={agent.id}
                padding={13}
                style={[
                  !agent.installed && { opacity: 0.62 },
                  isSelected && {
                    borderColor: `${agentColor}99`,
                    backgroundColor: `${agentColor}14`,
                  },
                ]}
              >
                <View style={styles.agentTopRow}>
                  <View
                    style={[
                      styles.agentIconBox,
                      {
                        backgroundColor: `${agentColor}22`,
                        borderColor: `${agentColor}55`,
                      },
                    ]}
                  >
                    <Ionicons name={iconName} size={20} color={agentColor} />
                  </View>

                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={styles.agentTitleRow}>
                      <Text style={styles.agentName} numberOfLines={1}>
                        {agent.name}
                      </Text>
                      {agent.running ? (
                        <View style={styles.runningPill}>
                          <StatusDot color={GLASS.success} size={7} pulse />
                          <Text style={styles.runningText}>ativo</Text>
                        </View>
                      ) : null}
                    </View>

                    <View style={styles.agentMetaRow}>
                      {agent.version ? (
                        <Text style={styles.agentVersion} numberOfLines={1}>
                          v{agent.version.replace(/^v/i, '')}
                        </Text>
                      ) : (
                        <Text style={styles.agentVersionMuted}>
                          {agent.installed ? 'instalado' : 'não instalado'}
                        </Text>
                      )}
                      {agent.manager ? (
                        <Badge label={agent.manager} color={agentColor} />
                      ) : null}
                      {agent.kind && agent.kind !== 'cli' ? (
                        <Badge label={kindLabel} color={GLASS.info} />
                      ) : null}
                    </View>

                    {agent.path ? (
                      <Text style={styles.agentPath} numberOfLines={1}>
                        {agent.path}
                      </Text>
                    ) : agent.updateHint && !agent.installed ? (
                      <Text style={styles.agentPath} numberOfLines={1}>
                        {agent.updateHint}
                      </Text>
                    ) : null}
                  </View>
                </View>

                {agent.installed && (agent.canRunPrompt || agent.canUpdate || agent.canLaunch) ? (
                  <View style={styles.agentActionsRow}>
                    {agent.canRunPrompt ? (
                      <ActionButton
                        label={isSelected ? 'Selecionado' : 'Usar'}
                        icon={isSelected ? 'checkmark-circle' : 'chatbubble-ellipses-outline'}
                        color={agentColor}
                        compact
                        onPress={() => handleSelectPromptAgent(agent, true)}
                      />
                    ) : null}
                    {agent.canUpdate ? (
                      <ActionButton
                        label="Atualizar"
                        icon="arrow-up-circle-outline"
                        color={GLASS.success}
                        compact
                        busy={isUpdatingThis}
                        disabled={Boolean(updatingAll) || (Boolean(busyAgentId) && !isUpdatingThis)}
                        onPress={() => handleUpdateSingle(agent)}
                      />
                    ) : null}
                    {agent.canLaunch ? (
                      <ActionButton
                        label="Abrir"
                        icon="open-outline"
                        color={ACCENT}
                        compact
                        busy={isLaunchingThis}
                        disabled={Boolean(updatingAll) || (Boolean(busyAgentId) && !isLaunchingThis)}
                        onPress={() => handleLaunchApp(agent)}
                      />
                    ) : null}
                  </View>
                ) : !agent.installed ? (
                  <View style={styles.agentActionsRow}>
                    {agent.canInstall ? (
                      <ActionButton
                        label="Instalar"
                        icon="download-outline"
                        color={agentColor}
                        compact
                        busy={isInstallingThis}
                        disabled={Boolean(updatingAll) || (Boolean(busyAgentId) && !isInstallingThis)}
                        onPress={() => handleInstallSingle(agent)}
                      />
                    ) : (
                      <View style={styles.notInstalledRow}>
                        <Ionicons name="ellipse-outline" size={12} color={GLASS.textMuted} />
                        <Text style={styles.notInstalledText}>
                          Não instalado em {NODES[effectiveNode].name}
                        </Text>
                      </View>
                    )}
                    {agent.installHint ? (
                      <Text
                        style={[styles.agentPath, { flex: 1, alignSelf: 'center' }]}
                        numberOfLines={1}
                      >
                        {agent.installHint}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </GlassCard>
            );
          })}
        </View>
      )}

      {/* Interactive Prompt Runner / Mini-Chat Card */}
      {promptCapableAgents.length > 0 && selectedAgent ? (
        <View
          onLayout={(e) => {
            promptSectionY.current = e.nativeEvent.layout.y;
          }}
          style={{ gap: 10, marginTop: 4 }}
        >
          <SectionTitle
            title="Prompt Direto · Mini-Chat"
            accent={activeAgentAccent}
            right={
              history.length > 0 ? (
                <TouchableOpacity
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setHistory([]);
                  }}
                  style={styles.clearHistoryBtn}
                >
                  <Ionicons name="trash-outline" size={13} color={GLASS.textMuted} />
                  <Text style={styles.clearHistoryText}>Limpar</Text>
                </TouchableOpacity>
              ) : null
            }
          />

          <GlassCard
            strong
            padding={14}
            style={{ gap: 12, borderColor: `${activeAgentAccent}55` }}
          >
            {/* Agent Pill Switcher */}
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Agente selecionado</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pillRow}
              >
                {promptCapableAgents.map((agent) => {
                  const color = resolveAgentAccent(agent);
                  const active = selectedAgent.id === agent.id;
                  return (
                    <TouchableOpacity
                      key={agent.id}
                      activeOpacity={0.8}
                      onPress={() => handleSelectPromptAgent(agent, false)}
                      style={[
                        styles.agentPill,
                        active && {
                          backgroundColor: `${color}2C`,
                          borderColor: `${color}99`,
                        },
                      ]}
                    >
                      <Ionicons
                        name={resolveAgentIcon(agent)}
                        size={13}
                        color={active ? color : GLASS.textSecondary}
                      />
                      <Text
                        style={[
                          styles.agentPillText,
                          active && { color, fontWeight: '700' },
                        ]}
                      >
                        {agent.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {/* Working Directory Input */}
            <View style={{ gap: 6 }}>
              <View style={styles.rowBetween}>
                <Text style={styles.fieldLabel}>Diretório de trabalho (cwd)</Text>
                <Text style={styles.nodeHint}>{NODES[effectiveNode].name}</Text>
              </View>
              <View style={styles.cwdBox}>
                <Ionicons name="folder-open-outline" size={15} color={activeAgentAccent} />
                <TextInput
                  value={cwd}
                  onChangeText={setCwd}
                  placeholder={defaultCwdForNode(effectiveNode)}
                  placeholderTextColor={GLASS.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.cwdInput}
                />
              </View>
            </View>

            {/* Quick Prompt Suggestions when idle */}
            {history.length === 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pillRow}
              >
                {QUICK_PROMPTS.map((q) => (
                  <TouchableOpacity
                    key={q}
                    activeOpacity={0.8}
                    onPress={() => setPromptText(q)}
                    style={styles.suggestionChip}
                  >
                    <Ionicons name="flash-outline" size={12} color={ACCENT} />
                    <Text style={styles.suggestionText} numberOfLines={1}>
                      {q}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}

            {/* Multiline Prompt Input + Send CTA */}
            <View style={{ gap: 10 }}>
              <TextInput
                value={promptText}
                onChangeText={setPromptText}
                placeholder={`Envie um prompt para ${selectedAgent.name}...`}
                placeholderTextColor={GLASS.textMuted}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
                editable={!promptRunning}
                style={[
                  styles.promptInput,
                  { borderColor: `${activeAgentAccent}44` },
                ]}
              />

              <View style={styles.promptFooter}>
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {promptRunning ? (
                    <>
                      <ActivityIndicator size="small" color={activeAgentAccent} />
                      <Text style={styles.runningHint} numberOfLines={1}>
                        Executando em {selectedAgent.name}... {elapsedSec}s
                      </Text>
                    </>
                  ) : (
                    <Text style={styles.timeoutHint}>Timeout 120s · via {NODES[effectiveNode].name}</Text>
                  )}
                </View>

                <ActionButton
                  label={promptRunning ? 'Enviando...' : 'Enviar'}
                  icon="send"
                  color={activeAgentAccent}
                  busy={promptRunning}
                  disabled={!promptText.trim() || promptRunning}
                  onPress={() => handleSendPrompt()}
                />
              </View>
            </View>
          </GlassCard>

          {/* Conversation / Response History */}
          {history.length > 0 ? (
            <View style={{ gap: 10 }}>
              {history.map((turn) => (
                <GlassCard
                  key={turn.id}
                  padding={13}
                  style={{
                    gap: 10,
                    borderColor: turn.ok ? `${turn.agentAccent}44` : 'rgba(251, 113, 133, 0.45)',
                  }}
                >
                  {/* Turn Header */}
                  <View style={styles.turnHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, flexWrap: 'wrap' }}>
                      <Badge label={turn.agentName} color={turn.agentAccent} />
                      <Badge
                        label={turn.ok ? 'OK' : 'ERRO'}
                        color={turn.ok ? GLASS.success : GLASS.danger}
                      />
                      {turn.durationMs !== undefined ? (
                        <Text style={styles.durationText}>{formatDuration(turn.durationMs)}</Text>
                      ) : null}
                      <Text style={styles.timestampText}>{turn.timestamp}</Text>
                    </View>

                    <TouchableOpacity
                      activeOpacity={0.78}
                      onPress={() => copyText(turn.output, 'Resposta')}
                      style={styles.copyRespBtn}
                    >
                      <Ionicons name="copy-outline" size={13} color="#FFFFFF" />
                      <Text style={styles.copyRespText}>Copiar resposta</Text>
                    </TouchableOpacity>
                  </View>

                  {/* User Prompt Bubble */}
                  <View style={styles.userPromptBox}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.userPromptLabel}>Prompt</Text>
                      <Text style={styles.turnCwd} numberOfLines={1}>
                        {turn.nodeName} · {turn.cwd}
                      </Text>
                    </View>
                    <Text style={styles.userPromptText} selectable>
                      {turn.prompt}
                    </Text>
                  </View>

                  {/* Agent Output Box */}
                  <View style={styles.responseBox}>
                    <Text
                      style={[
                        styles.responseText,
                        !turn.ok && { color: '#FECDD3' },
                      ]}
                      selectable
                    >
                      {turn.output}
                    </Text>
                  </View>
                </GlassCard>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 11,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  s24Banner: {
    gap: 12,
    borderColor: 'rgba(255, 201, 138, 0.36)',
  },
  s24Header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  s24Title: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  s24Sub: {
    color: GLASS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  s24NodeRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  s24NodePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
  },
  s24NodeText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  eyebrow: {
    color: ACCENT,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  heroCountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  heroCount: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  heroCountLabel: {
    color: GLASS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  heroBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  heroOrb: {
    width: 54,
    height: 54,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroActions: {
    flexDirection: 'row',
    gap: 8,
  },
  progressBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 201, 138, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 201, 138, 0.34)',
  },
  progressText: {
    flex: 1,
    color: '#FFEAD2',
    fontSize: 12,
    fontWeight: '600',
  },
  logTitle: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
    flex: 1,
  },
  miniIconBtn: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logConsole: {
    backgroundColor: 'rgba(0,0,0,0.48)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 10,
  },
  logText: {
    color: '#FFEAD2',
    fontFamily: MONO_FONT,
    fontSize: 11,
    lineHeight: 16,
  },
  countMeta: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    fontWeight: '600',
  },
  loadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    color: GLASS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  agentTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
  },
  agentIconBox: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  agentTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  agentName: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
    flex: 1,
  },
  runningPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(74, 222, 128, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.4)',
  },
  runningText: {
    color: GLASS.success,
    fontSize: 10.5,
    fontWeight: '700',
  },
  agentMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  agentVersion: {
    color: '#FFEAD2',
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    fontWeight: '600',
  },
  agentVersionMuted: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    fontWeight: '600',
  },
  agentPath: {
    color: GLASS.textMuted,
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    marginTop: 1,
  },
  agentActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 11,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  notInstalledRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 9,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  notInstalledText: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    fontWeight: '600',
  },
  clearHistoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  clearHistoryText: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  fieldLabel: {
    color: GLASS.textSecondary,
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  nodeHint: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  pillRow: {
    gap: 7,
    paddingVertical: 2,
  },
  agentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
  },
  agentPillText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  cwdBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.38)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  cwdInput: {
    flex: 1,
    color: '#FFFFFF',
    fontFamily: MONO_FONT,
    fontSize: 12,
    paddingVertical: 8,
  },
  suggestionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: 230,
    backgroundColor: 'rgba(255, 201, 138, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 201, 138, 0.3)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  suggestionText: {
    color: '#FFE6C7',
    fontSize: 11.5,
    fontWeight: '600',
  },
  promptInput: {
    minHeight: 84,
    maxHeight: 160,
    backgroundColor: 'rgba(0,0,0,0.44)',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 13.5,
    lineHeight: 19,
  },
  promptFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  runningHint: {
    color: '#FFEAD2',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  timeoutHint: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  turnHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  durationText: {
    color: ACCENT,
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  timestampText: {
    color: GLASS.textMuted,
    fontFamily: MONO_FONT,
    fontSize: 10.5,
  },
  copyRespBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  copyRespText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  userPromptBox: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    padding: 10,
    gap: 4,
  },
  userPromptLabel: {
    color: ACCENT,
    fontSize: 10.5,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  turnCwd: {
    color: GLASS.textMuted,
    fontFamily: MONO_FONT,
    fontSize: 10,
    maxWidth: 200,
  },
  userPromptText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    lineHeight: 18,
  },
  responseBox: {
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    padding: 11,
  },
  responseText: {
    color: '#FFEAD2',
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    lineHeight: 17.5,
  },
});
