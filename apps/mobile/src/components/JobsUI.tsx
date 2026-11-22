import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { ActionButton, GlassCard, MONO_FONT, SectionTitle } from './GlassUI';
import { ServerNodeId } from '../services/deepAnalysis';
import {
  JOB_STATUS_LABEL,
  JobSnapshot,
  JobStatus,
  JobSummary,
  cancelJob,
  describeJobOutcome,
  getJob,
  getJobsVersion,
  isJobsSupported,
  isTerminal,
  listJobs,
  logTail,
  startJob,
  subscribeJobs,
  trackJob,
  waitForJob,
  watchJob,
} from '../services/jobs';
import { GLASS, NODES } from '../theme/theme';
import { AgentSettings } from '../types/homelab';
import { formatAgo } from '../utils/format';

const CONSOLE_LINES = 400;

type ToastFn = (msg: string, kind?: 'info' | 'success' | 'error') => void;

export function formatDuration(ms?: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, '0')} s`;
  return `${s} s`;
}

export function jobStatusColor(status: JobStatus): string {
  if (status === 'succeeded') return GLASS.success;
  if (status === 'running') return GLASS.info;
  if (status === 'cancelled') return GLASS.textMuted;
  return GLASS.danger;
}

export interface StartJobOptions {
  label: string;
  command: string;
  params: Record<string, unknown>;
  timeoutSec?: number;
  /** Toast the final outcome when it finishes (default true). */
  notify?: boolean;
  /** Called once the job finishes (e.g. to refresh the screen data). */
  onFinished?: (job: JobSnapshot) => void;
}

export interface JobRunner {
  node: ServerNodeId | null;
  settings: AgentSettings;
  /** null while checking the agent version. */
  supported: boolean | null;
  openId: string | null;
  recent: JobSummary[];
  recentError: string | null;
  start: (opts: StartJobOptions) => Promise<{ id: string; done: Promise<JobSnapshot> }>;
  /** Re-checks the agent version (cached 60 s) — use right before deciding job vs legacy. */
  ensureSupported: () => Promise<boolean>;
  open: (summary: Partial<JobSummary> & { id: string }) => void;
  close: () => void;
  cancel: (id: string) => Promise<void>;
  silence: (id: string) => void;
  refreshRecent: () => void;
}

/**
 * Starts / follows agent jobs for one node. Polling runs only while the owning screen is
 * mounted and the app is in the foreground; offsets live in the module store, so returning
 * to the screen resumes the log where it stopped.
 */
export function useJobRunner(
  node: ServerNodeId | null,
  settings: AgentSettings,
  onToast: ToastFn
): JobRunner {
  const [support, setSupport] = useState<{ node: ServerNodeId | null; value: boolean | null }>({
    node: null,
    value: null,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [tracked, setTracked] = useState<string[]>([]);
  const [recent, setRecent] = useState<JobSummary[]>([]);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [recentTick, setRecentTick] = useState(0);
  const silenced = useRef(new Set<string>());
  const onToastRef = useRef(onToast);
  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const supported = node && support.node === node ? support.value : null;

  useEffect(() => {
    if (!node) return;
    let cancelled = false;
    (async () => {
      const ok = await isJobsSupported(node, settings);
      if (!cancelled) setSupport({ node, value: ok });
    })();
    return () => {
      cancelled = true;
    };
  }, [node, settings]);

  // Recent jobs
  useEffect(() => {
    if (!node || supported !== true) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await listJobs(node, settings, controller.signal);
        if (controller.signal.aborted) return;
        setRecent(res.jobs || []);
        setRecentError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setRecentError(err instanceof Error ? err.message : 'Falha ao listar tarefas');
      }
    })();
    return () => controller.abort();
  }, [node, settings, supported, recentTick]);

  const refreshRecent = useCallback(() => setRecentTick((t) => t + 1), []);

  // Watch every tracked job while this screen is mounted.
  useEffect(() => {
    if (!node) return;
    const unwatch = tracked.map((id) => watchJob(node, id));
    return () => unwatch.forEach((u) => u());
  }, [node, tracked]);

  const follow = useCallback(
    (id: string, notify: boolean, onFinished?: (job: JobSnapshot) => void) => {
      if (!node) return Promise.reject(new Error('Sem nó'));
      const done = waitForJob(node, id);
      done.then((job) => {
        setRecentTick((t) => t + 1);
        onFinished?.(job);
        if (notify && !silenced.current.has(id)) {
          const ok = job.status === 'succeeded';
          Haptics.notificationAsync(
            ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error
          ).catch(() => {});
          onToastRef.current(`${job.label}: ${describeJobOutcome(job)}`, ok ? 'success' : 'error');
        }
      });
      return done;
    },
    [node]
  );

  const start = useCallback(
    async (opts: StartJobOptions) => {
      if (!node) throw new Error('Sem nó');
      const id = await startJob(node, settings, opts);
      trackJob(node, settings, {
        id,
        label: opts.label,
        command: opts.command,
        status: 'running',
      });
      setTracked((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setOpenId(id);
      setRecentTick((t) => t + 1);
      const done = follow(id, opts.notify !== false, opts.onFinished);
      return { id, done };
    },
    [node, settings, follow]
  );

  const ensureSupported = useCallback(async () => {
    if (!node) return false;
    const ok = await isJobsSupported(node, settings);
    setSupport({ node, value: ok });
    return ok;
  }, [node, settings]);

  const open = useCallback(
    (summary: Partial<JobSummary> & { id: string }) => {
      if (!node) return;
      const wasKnown = getJob(node, summary.id) != null;
      trackJob(node, settings, summary);
      setTracked((prev) => (prev.includes(summary.id) ? prev : [...prev, summary.id]));
      setOpenId(summary.id);
      // A job reopened while still running toasts when it ends.
      if (!wasKnown && summary.status === 'running') follow(summary.id, true);
    },
    [node, settings, follow]
  );

  const close = useCallback(() => setOpenId(null), []);

  const cancel = useCallback(
    async (id: string) => {
      if (!node) return;
      try {
        await cancelJob(node, settings, id);
        onToastRef.current('Cancelamento enviado', 'info');
      } catch (err) {
        onToastRef.current(err instanceof Error ? err.message : 'Falha ao cancelar', 'error');
      }
    },
    [node, settings]
  );

  const silence = useCallback((id: string) => {
    silenced.current.add(id);
  }, []);

  return {
    node,
    settings,
    supported,
    openId,
    recent,
    recentError,
    start,
    ensureSupported,
    open,
    close,
    cancel,
    silence,
    refreshRecent,
  };
}

function useJobSnapshot(node: ServerNodeId | null, id: string | null): JobSnapshot | null {
  useSyncExternalStore(subscribeJobs, getJobsVersion);
  return node && id ? getJob(node, id) : null;
}

// ---------------------------------------------------------------------------
// Console
// ---------------------------------------------------------------------------

export function JobConsoleModal({ runner, accent }: { runner: JobRunner; accent: string }) {
  const job = useJobSnapshot(runner.node, runner.openId);
  const visible = job != null;
  const running = job?.status === 'running';
  const [now, setNow] = useState(() => Date.now());
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const followTail = useRef(true);

  useEffect(() => {
    if (!visible || !running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [visible, running]);

  const lines = useMemo(() => {
    if (!job) return { text: '', hidden: 0 };
    const all = job.log.split('\n');
    const hidden = Math.max(0, all.length - CONSOLE_LINES);
    return { text: all.slice(-CONSOLE_LINES).join('\n'), hidden };
  }, [job]);

  if (!job) return null;

  const elapsed = running
    ? job.elapsedMs + Math.max(0, now - job.polledAt)
    : job.elapsedMs;
  const color = jobStatusColor(job.status);
  const nodeName = runner.node ? NODES[runner.node].name : '';
  const finished = isTerminal(job.status);
  const ok = job.status === 'succeeded';
  const tail = logTail(job.log, 4);

  const copyLog = async () => {
    const header = job.droppedChars > 0 ? `[${job.droppedChars} caracteres iniciais omitidos]\n` : '';
    await Clipboard.setStringAsync(`${job.label} — ${nodeName}\n${header}${job.log}`);
    Haptics.selectionAsync().catch(() => {});
  };

  const confirmCancel = () => {
    Alert.alert('Cancelar tarefa?', `Interromper "${job.label}" em ${nodeName}?`, [
      { text: 'Voltar', style: 'cancel' },
      { text: 'Cancelar tarefa', style: 'destructive', onPress: () => runner.cancel(job.id) },
    ]);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={runner.close}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.title} numberOfLines={2}>
                {job.label}
              </Text>
              <View style={styles.metaRow}>
                <View style={[styles.statusPill, { borderColor: `${color}88`, backgroundColor: `${color}22` }]}>
                  {running ? <ActivityIndicator size="small" color={color} /> : null}
                  <Text style={[styles.statusText, { color }]}>{JOB_STATUS_LABEL[job.status]}</Text>
                </View>
                <Text style={styles.meta}>{`${nodeName} · ${formatDuration(elapsed)}`}</Text>
              </View>
            </View>
            <TouchableOpacity onPress={runner.close} hitSlop={10} accessibilityLabel="Fechar">
              <Ionicons name={running ? 'chevron-down' : 'close'} size={24} color={GLASS.textSecondary} />
            </TouchableOpacity>
          </View>

          {finished ? (
            <View
              style={[
                styles.outcome,
                { borderColor: `${color}77`, backgroundColor: `${color}1A` },
              ]}
            >
              <Ionicons
                name={ok ? 'checkmark-circle' : job.status === 'cancelled' ? 'stop-circle' : 'alert-circle'}
                size={20}
                color={color}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.outcomeTitle, { color }]}>{describeJobOutcome(job)}</Text>
                {!ok && tail ? (
                  <Text style={styles.outcomeTail} numberOfLines={4}>
                    {tail}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}

          {job.pollError && !finished ? (
            <View style={[styles.outcome, { borderColor: `${GLASS.warning}77`, backgroundColor: `${GLASS.warning}14` }]}>
              <Ionicons name="cloud-offline-outline" size={18} color={GLASS.warning} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.outcomeTitle, { color: GLASS.warning }]}>
                  {`Sem resposta do agente (${job.pollError}). A tarefa continua no ${nodeName}; tentando de novo…`}
                </Text>
                <Text style={styles.outcomeTail} numberOfLines={4}>
                  {tail ? `Últimas linhas:\n${tail}` : 'Nenhuma saída recebida ainda.'}
                </Text>
              </View>
            </View>
          ) : null}

          <View style={styles.consoleBox}>
            <ScrollView
              ref={scrollRef}
              style={{ flex: 1 }}
              contentContainerStyle={{ padding: 10 }}
              onContentSizeChange={() => {
                if (followTail.current) scrollRef.current?.scrollToEnd({ animated: false });
              }}
              onScrollBeginDrag={() => {
                followTail.current = false;
              }}
              onMomentumScrollEnd={(e) => {
                const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
                followTail.current =
                  layoutMeasurement.height + contentOffset.y >= contentSize.height - 24;
              }}
            >
              {lines.hidden > 0 || job.droppedChars > 0 ? (
                <Text style={styles.consoleNote}>
                  {`… ${lines.hidden} linhas anteriores ocultas (use Copiar log para o log completo)`}
                </Text>
              ) : null}
              <Text style={styles.consoleText} selectable>
                {lines.text || (running ? 'Aguardando saída…' : '(sem saída)')}
              </Text>
            </ScrollView>
          </View>

          <View style={styles.actions}>
            <ActionButton label="Copiar log" icon="copy-outline" color={accent} compact onPress={copyLog} />
            {running ? (
              <ActionButton
                label="Cancelar"
                icon="stop-circle-outline"
                color={GLASS.danger}
                compact
                onPress={confirmCancel}
              />
            ) : null}
            <View style={{ flex: 1 }} />
            <ActionButton
              label={running ? 'Minimizar' : 'Fechar'}
              icon={running ? 'chevron-down' : 'close'}
              color={GLASS.textSecondary}
              compact
              onPress={runner.close}
            />
          </View>
          {running ? (
            <Text style={styles.footNote}>
              A tarefa continua no {nodeName} mesmo se você sair; reabra em “Tarefas recentes”.
            </Text>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Recent jobs
// ---------------------------------------------------------------------------

export function RecentJobsCard({ runner, accent }: { runner: JobRunner; accent: string }) {
  const [showAll, setShowAll] = useState(false);
  if (runner.supported !== true) return null;
  const items = showAll ? runner.recent : runner.recent.slice(0, 5);
  return (
    <View style={{ gap: 8 }}>
      <SectionTitle
        title="Tarefas recentes"
        accent={accent}
        right={
          <TouchableOpacity onPress={runner.refreshRecent} hitSlop={8}>
            <Ionicons name="refresh" size={16} color={GLASS.textSecondary} />
          </TouchableOpacity>
        }
      />
      {runner.recentError ? <Text style={styles.meta}>{runner.recentError}</Text> : null}
      {runner.recent.length === 0 && !runner.recentError ? (
        <Text style={styles.meta}>Nenhuma tarefa ainda neste nó.</Text>
      ) : null}
      {items.length > 0 ? (
        <GlassCard padding={6}>
          {items.map((j, i) => {
            const color = jobStatusColor(j.status);
            return (
              <TouchableOpacity
                key={j.id}
                activeOpacity={0.7}
                onPress={() => runner.open(j)}
                style={[styles.recentRow, i > 0 && styles.recentDivider]}
              >
                {j.status === 'running' ? (
                  <ActivityIndicator size="small" color={color} />
                ) : (
                  <View style={[styles.dot, { backgroundColor: color }]} />
                )}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.recentTitle} numberOfLines={1}>
                    {j.label || j.command}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {`${JOB_STATUS_LABEL[j.status]} · ${formatDuration(j.elapsedMs)} · ${formatAgo(j.startedAt)}`}
                  </Text>
                  {j.reason && j.status !== 'succeeded' ? (
                    <Text style={[styles.meta, { color }]} numberOfLines={1}>
                      {j.reason}
                    </Text>
                  ) : null}
                </View>
                <Ionicons name="terminal-outline" size={16} color={GLASS.textMuted} />
              </TouchableOpacity>
            );
          })}
        </GlassCard>
      ) : null}
      {runner.recent.length > 5 ? (
        <TouchableOpacity onPress={() => setShowAll((v) => !v)}>
          <Text style={[styles.meta, { color: accent }]}>
            {showAll ? 'Mostrar menos' : `Mostrar todas (${runner.recent.length})`}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    height: '82%',
    backgroundColor: '#0E1220',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: GLASS.border,
    padding: 16,
    paddingBottom: 26,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  meta: {
    color: GLASS.textMuted,
    fontSize: 11.5,
  },
  outcome: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  outcomeTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  outcomeTail: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  consoleBox: {
    flex: 1,
    backgroundColor: '#05070D',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    overflow: 'hidden',
  },
  consoleText: {
    color: '#D7E3F4',
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO_FONT,
  },
  consoleNote: {
    color: GLASS.textMuted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    marginBottom: 6,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  footNote: {
    color: GLASS.textMuted,
    fontSize: 11,
    textAlign: 'center',
  },
  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 8,
  },
  recentDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.10)',
  },
  recentTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginHorizontal: 6,
  },
});
