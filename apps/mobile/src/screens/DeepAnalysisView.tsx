import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  ListRenderItem,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  ActionButton,
  Badge,
  EmptyState,
  ErrorBanner,
  GlassCard,
  MONO_FONT,
  ProgressBar,
  SegmentedTabs,
} from '../components/GlassUI';
import {
  AppsResponse,
  DEEP_ANALYSIS_MIN_VERSION,
  DuplicateGroup,
  DuplicatesResponse,
  FileRow,
  MacApp,
  ScanResponse,
  ServerNodeId,
  TreeChild,
  TreeResponse,
  VolumesResponse,
  checkDeepAnalysisSupport,
  fetchDuplicates,
  fetchLargeFiles,
  fetchMacApps,
  fetchOldFiles,
  fetchTree,
  fetchVolumes,
  isAbortError,
  startOrPollScan,
  trashPaths,
  uninstallMacApp,
} from '../services/deepAnalysis';
import { GLASS, NODES, SECTION_THEMES } from '../theme/theme';
import { AgentSettings } from '../types/homelab';
import { formatAgo, formatBytes } from '../utils/format';

const ACCENT = SECTION_THEMES.hardware.accent;
const POLL_MS = 1000;

type Mode = 'disk' | 'apps';
type DiskTab = 'map' | 'large' | 'old' | 'dups';
type Selection = Record<string, number>;

type SupportState =
  | { state: 'loading' }
  | { state: 'ready'; version: string | null }
  | { state: 'unsupported'; version: string | null }
  | { state: 'error'; message: string };

type ListItem =
  | { type: 'tree'; key: string; child: TreeChild }
  | { type: 'file'; key: string; row: FileRow }
  | { type: 'dup'; key: string; group: DuplicateGroup }
  | { type: 'app'; key: string; app: MacApp };

const LARGE_OPTIONS: { key: string; label: string; bytes: number }[] = [
  { key: '50', label: '≥ 50 MB', bytes: 50 * 1024 * 1024 },
  { key: '100', label: '≥ 100 MB', bytes: 100 * 1024 * 1024 },
  { key: '500', label: '≥ 500 MB', bytes: 500 * 1024 * 1024 },
  { key: '1024', label: '≥ 1 GB', bytes: 1024 * 1024 * 1024 },
];
const OLD_OPTIONS = [90, 180, 365];

function errMsg(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function joinPath(base: string, seg: string): string {
  return base.endsWith('/') ? `${base}${seg}` : `${base}/${seg}`;
}

function shortenPath(path: string, home?: string): string {
  if (home && home !== '/' && path.startsWith(home)) return `~${path.slice(home.length)}`;
  return path;
}

function dirName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx > 0 ? path.slice(0, idx) : '/';
}

function formatClock(unixSeconds?: number | null): string {
  if (!unixSeconds) return '';
  const d = new Date(unixSeconds * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function usageColor(pct: number): string {
  return pct > 90 ? GLASS.danger : pct > 75 ? GLASS.warning : ACCENT;
}

// ---------------------------------------------------------------------------
// Rows (memoized; receive primitive props so FlatList re-renders only what changed)
// ---------------------------------------------------------------------------

function CheckBox({ checked, onPress }: { checked: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 6 }}
      style={styles.checkBox}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
    >
      <Ionicons
        name={checked ? 'checkbox' : 'square-outline'}
        size={22}
        color={checked ? ACCENT : GLASS.textMuted}
      />
    </TouchableOpacity>
  );
}

const TreeRow = memo(function TreeRow({
  child,
  selected,
  onToggle,
  onOpen,
}: {
  child: TreeChild;
  selected: boolean;
  onToggle: (path: string, bytes: number) => void;
  onOpen: (path: string) => void;
}) {
  const isDir = child.kind === 'dir';
  const isOther = child.kind === 'other' || !child.path;
  const icon = isOther ? 'ellipsis-horizontal' : isDir ? 'folder' : 'document-outline';
  const tint = isOther ? GLASS.textMuted : isDir ? ACCENT : GLASS.textSecondary;
  const content = (
    <View style={styles.rowMain}>
      <Ionicons name={icon} size={18} color={tint} />
      <View style={styles.rowText}>
        <View style={styles.rowBetween}>
          <Text style={styles.itemTitle} numberOfLines={1}>
            {child.name}
          </Text>
          <Text style={styles.sizeText}>{formatBytes(child.sizeBytes)}</Text>
        </View>
        <ProgressBar percent={child.share * 100} color={tint} height={5} />
        <Text style={styles.subText} numberOfLines={1}>
          {`${(child.share * 100).toFixed(1)}%`}
          {isDir ? ` · ${child.files.toLocaleString('pt-BR')} arquivos` : ''}
          {child.modified ? ` · modificado ${formatAgo(child.modified)}` : ''}
        </Text>
      </View>
      {isDir ? <Ionicons name="chevron-forward" size={16} color={GLASS.textMuted} /> : null}
    </View>
  );
  return (
    <GlassCard padding={10} style={selected ? styles.rowSelected : undefined}>
      <View style={styles.rowWithCheck}>
        {isOther ? (
          <View style={styles.checkBox} />
        ) : (
          <CheckBox checked={selected} onPress={() => onToggle(child.path!, child.sizeBytes)} />
        )}
        {isDir && child.path ? (
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={0.7}
            onPress={() => onOpen(child.path!)}
          >
            {content}
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={0.7}
            disabled={isOther}
            onPress={() => child.path && onToggle(child.path, child.sizeBytes)}
          >
            {content}
          </TouchableOpacity>
        )}
      </View>
    </GlassCard>
  );
});

const FileRowItem = memo(function FileRowItem({
  row,
  selected,
  home,
  showAccess,
  onToggle,
}: {
  row: FileRow;
  selected: boolean;
  home?: string;
  showAccess: boolean;
  onToggle: (path: string, bytes: number) => void;
}) {
  const lastTouch = Math.max(row.accessed || 0, row.modified || 0);
  return (
    <GlassCard padding={10} style={selected ? styles.rowSelected : undefined}>
      <TouchableOpacity
        activeOpacity={0.7}
        style={styles.rowWithCheck}
        onPress={() => onToggle(row.path, row.sizeBytes)}
      >
        <CheckBox checked={selected} onPress={() => onToggle(row.path, row.sizeBytes)} />
        <View style={styles.rowText}>
          <View style={styles.rowBetween}>
            <Text style={styles.itemTitle} numberOfLines={1}>
              {row.name}
            </Text>
            <Text style={styles.sizeText}>{formatBytes(row.sizeBytes)}</Text>
          </View>
          <Text style={styles.pathText} numberOfLines={1} ellipsizeMode="middle">
            {shortenPath(dirName(row.path), home)}
          </Text>
          <Text style={styles.subText} numberOfLines={1}>
            {row.ext ? `.${row.ext} · ` : ''}
            {showAccess
              ? `último uso ${formatAgo(lastTouch)}`
              : `modificado ${formatAgo(row.modified)}`}
          </Text>
        </View>
      </TouchableOpacity>
    </GlassCard>
  );
});

const DupGroupRow = memo(function DupGroupRow({
  group,
  expanded,
  selectedFlags,
  home,
  onToggleExpand,
  onToggle,
}: {
  group: DuplicateGroup;
  expanded: boolean;
  /** One char per file: '1' selected, '0' not (keeps memo comparison cheap). */
  selectedFlags: string;
  home?: string;
  onToggleExpand: (hash: string) => void;
  onToggle: (path: string, bytes: number) => void;
}) {
  const selectedCount = selectedFlags.split('').filter((c) => c === '1').length;
  const newest = group.files.reduce(
    (best, f, i) => (f.modified > group.files[best].modified ? i : best),
    0
  );
  const name = group.files[0]?.path.split('/').pop() || group.hash;
  return (
    <GlassCard padding={10}>
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => onToggleExpand(group.hash)}
        style={styles.rowMain}
      >
        <Ionicons
          name={group.verified === false ? 'help-circle-outline' : 'copy-outline'}
          size={18}
          color={group.verified === false ? GLASS.warning : ACCENT}
        />
        <View style={styles.rowText}>
          <View style={styles.rowBetween}>
            <Text style={styles.itemTitle} numberOfLines={1}>
              {name}
            </Text>
            <Text style={[styles.sizeText, { color: GLASS.warning }]}>
              {formatBytes(group.wastedBytes)}
            </Text>
          </View>
          {group.verified === false ? (
            <Text style={[styles.subText, { color: GLASS.warning }]} numberOfLines={1}>
              Provável duplicata · conferida por amostragem, revise antes de apagar
            </Text>
          ) : null}
          <Text style={styles.subText} numberOfLines={1}>
            {`${group.count} cópias de ${formatBytes(group.sizeBytes)} · ${selectedCount} selecionada${
              selectedCount === 1 ? '' : 's'
            }`}
          </Text>
        </View>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={GLASS.textMuted}
        />
      </TouchableOpacity>
      {expanded ? (
        <View style={styles.dupFiles}>
          {group.files.map((f, i) => {
            const checked = selectedFlags[i] === '1';
            return (
              <TouchableOpacity
                key={f.path}
                activeOpacity={0.7}
                style={styles.rowWithCheck}
                onPress={() => onToggle(f.path, group.sizeBytes)}
              >
                <CheckBox checked={checked} onPress={() => onToggle(f.path, group.sizeBytes)} />
                <View style={styles.rowText}>
                  <Text style={styles.pathText} numberOfLines={2} ellipsizeMode="middle">
                    {shortenPath(f.path, home)}
                  </Text>
                  <Text style={styles.subText}>
                    {`modificado ${formatAgo(f.modified)}`}
                    {i === newest ? ' · mais recente' : ''}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}
    </GlassCard>
  );
});

const AppRow = memo(function AppRow({
  app,
  expanded,
  busy,
  home,
  onToggleExpand,
  onUninstall,
}: {
  app: MacApp;
  expanded: boolean;
  busy: boolean;
  home?: string;
  onToggleExpand: (path: string) => void;
  onUninstall: (app: MacApp) => void;
}) {
  return (
    <GlassCard padding={12}>
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => onToggleExpand(app.path)}
        style={styles.rowMain}
      >
        <Ionicons name="apps-outline" size={18} color={app.system ? GLASS.textMuted : ACCENT} />
        <View style={styles.rowText}>
          <View style={styles.rowBetween}>
            <Text style={styles.itemTitle} numberOfLines={1}>
              {app.name}
            </Text>
            <Text style={styles.sizeText}>{formatBytes(app.sizeBytes + app.leftoverBytes)}</Text>
          </View>
          <Text style={styles.subText} numberOfLines={1}>
            {app.version ? `v${app.version} · ` : ''}
            {`app ${formatBytes(app.sizeBytes)}`}
            {app.leftoverBytes > 0 ? ` · restos ${formatBytes(app.leftoverBytes)}` : ''}
          </Text>
        </View>
        {app.system ? <Badge label="Sistema" color={GLASS.textMuted} /> : null}
      </TouchableOpacity>
      {expanded ? (
        <View style={styles.dupFiles}>
          <Text style={styles.pathText} numberOfLines={1} ellipsizeMode="middle">
            {app.bundleId || app.path}
          </Text>
          {app.leftovers.length === 0 ? (
            <Text style={styles.subText}>Nenhum resto encontrado</Text>
          ) : (
            app.leftovers.map((l) => (
              <View key={l.path} style={styles.rowBetween}>
                <Text style={[styles.pathText, { flex: 1 }]} numberOfLines={1} ellipsizeMode="middle">
                  {shortenPath(l.path, home)}
                </Text>
                <Text style={styles.subText}>{formatBytes(l.sizeBytes)}</Text>
              </View>
            ))
          )}
          {!app.system ? (
            <View style={{ alignItems: 'flex-start', marginTop: 4 }}>
              <ActionButton
                label="Desinstalar"
                icon="trash-outline"
                color={GLASS.danger}
                compact
                busy={busy}
                onPress={() => onUninstall(app)}
              />
            </View>
          ) : (
            <Text style={styles.subText}>App da Apple: não pode ser desinstalado por aqui.</Text>
          )}
        </View>
      ) : null}
    </GlassCard>
  );
});

// ---------------------------------------------------------------------------
// Main view
// ---------------------------------------------------------------------------

export interface DeepAnalysisViewProps {
  node: ServerNodeId;
  settings: AgentSettings;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

export function DeepAnalysisView({ node, settings, onToast }: DeepAnalysisViewProps) {
  const nodeName = NODES[node].name;
  const [support, setSupport] = useState<SupportState>({ state: 'loading' });
  const [volumes, setVolumes] = useState<VolumesResponse | null>(null);
  const [volumesError, setVolumesError] = useState<string | null>(null);
  const [root, setRoot] = useState<string | null>(null);
  const [scan, setScan] = useState<ScanResponse | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  const [mode, setMode] = useState<Mode>('disk');
  const [tab, setTab] = useState<DiskTab>('map');
  const [treePath, setTreePath] = useState<string | null>(null);
  const [largeMin, setLargeMin] = useState(LARGE_OPTIONS[1].key);
  const [oldDays, setOldDays] = useState(180);
  const [reloadKey, setReloadKey] = useState(0);

  const [tree, setTree] = useState<TreeResponse | null>(null);
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [dups, setDups] = useState<DuplicatesResponse | null>(null);
  // Which request the current list data / error belongs to (loading is derived from it).
  const [loaded, setLoaded] = useState<{ key: string; error: string | null }>({
    key: '',
    error: null,
  });

  const [apps, setApps] = useState<AppsResponse | null>(null);
  const [appsRefreshing, setAppsRefreshing] = useState(false);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [showSystemApps, setShowSystemApps] = useState(false);
  const [uninstalling, setUninstalling] = useState<string | null>(null);

  const [selection, setSelection] = useState<Selection>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Pause polling while the app is in background.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);

  const home = volumes?.home;
  const scanReady = scan?.status === 'done' && scan.root === root;
  const scanning = scan?.status === 'scanning' && scan.root === root;

  // 1. Version gate + volumes (the view is keyed by node, so state starts fresh per node)
  const loadVolumes = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const v = await fetchVolumes(node, settings, signal);
        if (signal?.aborted) return;
        setVolumes(v);
        setVolumesError(null);
        setRoot((prev) => prev ?? v.suggestedRoots?.[0]?.path ?? v.home ?? '/');
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) return;
        setVolumesError(errMsg(err, 'Falha ao listar volumes'));
      }
    },
    [node, settings]
  );

  const checkSupport = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await checkDeepAnalysisSupport(node, settings, signal);
        if (signal?.aborted) return;
        if (!res.supported) {
          setSupport({ state: 'unsupported', version: res.version });
          return;
        }
        setSupport({ state: 'ready', version: res.version });
        await loadVolumes(signal);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) return;
        setSupport({ state: 'error', message: errMsg(err, 'Agente inacessível') });
      }
    },
    [node, settings, loadVolumes]
  );

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      await checkSupport(controller.signal);
    })();
    return () => controller.abort();
  }, [checkSupport]);

  const retrySupport = useCallback(() => {
    setSupport({ state: 'loading' });
    checkSupport();
  }, [checkSupport]);

  // 2. Start / reuse a scan whenever the root changes
  const runScan = useCallback(
    async (refresh: boolean, signal?: AbortSignal) => {
      if (!root) return;
      try {
        const res = await startOrPollScan(node, settings, root, refresh, signal);
        if (signal?.aborted || !mountedRef.current) return;
        setScan(res);
        setScanError(res.status === 'error' ? res.error || 'Falha na análise' : null);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) return;
        setScanError(errMsg(err, 'Falha ao iniciar análise'));
      }
    },
    [node, settings, root]
  );

  useEffect(() => {
    if (support.state !== 'ready' || !root) return;
    const controller = new AbortController();
    (async () => {
      await runScan(false, controller.signal);
    })();
    return () => controller.abort();
  }, [support.state, root, runScan]);

  // 3. Poll ~1 s while scanning (stops on unmount, root change or app in background)
  useEffect(() => {
    if (!scanning || !appActive) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      runScan(false, controller.signal);
    }, POLL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [scanning, appActive, scan, runScan]);

  // 4. Load the active tab once the scan is ready
  const requestKey = [
    root,
    scan?.finishedAt ?? '',
    tab,
    tab === 'map' ? (treePath ?? '') : '',
    tab === 'large' ? largeMin : '',
    tab === 'old' ? oldDays : '',
    reloadKey,
  ].join('|');
  const listActive = mode === 'disk' && scanReady;
  const listLoading = listActive && loaded.key !== requestKey;
  const listError = listActive && loaded.key === requestKey ? loaded.error : null;

  useEffect(() => {
    if (mode !== 'disk' || !scanReady || !root) return;
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      try {
        if (tab === 'map') {
          const t = await fetchTree(node, settings, root, treePath ?? root, signal);
          if (signal.aborted) return;
          setTree(t);
        } else if (tab === 'large') {
          const min = LARGE_OPTIONS.find((o) => o.key === largeMin)?.bytes ?? LARGE_OPTIONS[1].bytes;
          const r = await fetchLargeFiles(node, settings, root, min, signal);
          if (signal.aborted) return;
          setFiles(r.files || []);
        } else if (tab === 'old') {
          const r = await fetchOldFiles(node, settings, root, oldDays, signal);
          if (signal.aborted) return;
          setFiles(r.files || []);
        } else {
          const r = await fetchDuplicates(node, settings, root, signal);
          if (signal.aborted) return;
          setDups(r);
          // Pre-select every copy except the newest one in each verified group
          // (sampled-only groups are "provável duplicata" and stay unselected).
          const pre: Selection = {};
          for (const g of r.groups || []) {
            if (g.verified === false) continue;
            const newest = g.files.reduce(
              (best, f, i) => (f.modified > g.files[best].modified ? i : best),
              0
            );
            g.files.forEach((f, i) => {
              if (i !== newest) pre[f.path] = g.sizeBytes;
            });
          }
          setSelection(pre);
        }
        setLoaded({ key: requestKey, error: null });
      } catch (err) {
        if (isAbortError(err) || signal.aborted) return;
        const msg = errMsg(err, 'Falha ao carregar');
        if (/scan not ready/i.test(msg)) {
          // Cache expired on the agent: start a new scan and keep polling.
          runScan(false);
          return;
        }
        if (tab === 'dups' && /tempo esgotado/i.test(msg)) {
          // Huge roots (e.g. 600 GB / 4.5 M files) can take many minutes to hash.
          setLoaded({
            key: requestKey,
            error:
              'A busca de duplicados nesta raiz passou de 2 min (muitos arquivos). Abra uma pasta no Mapa e ' +
              'toque em “Analisar só esta pasta” para procurar duplicados num pedaço menor.',
          });
          return;
        }
        setLoaded({ key: requestKey, error: msg });
      }
    })();
    return () => controller.abort();
    // requestKey already encodes tab/treePath/largeMin/oldDays/reloadKey/finishedAt.
  }, [mode, scanReady, root, requestKey, tab, treePath, largeMin, oldDays, node, settings, runScan]);

  // Selection is scoped to what is on screen: every navigation resets it.
  const resetView = useCallback(() => {
    setSelection({});
    setExpanded({});
  }, []);

  const changeRoot = useCallback(
    (path: string) => {
      resetView();
      setTreePath(null);
      setRoot(path);
    },
    [resetView]
  );

  const changeTab = useCallback(
    (next: DiskTab) => {
      resetView();
      setTab(next);
    },
    [resetView]
  );

  const navigateTree = useCallback(
    (path: string | null) => {
      resetView();
      setTreePath(path);
    },
    [resetView]
  );

  const changeLargeMin = useCallback(
    (key: string) => {
      resetView();
      setLargeMin(key);
    },
    [resetView]
  );

  const changeOldDays = useCallback(
    (days: number) => {
      resetView();
      setOldDays(days);
    },
    [resetView]
  );

  // Mac apps
  const loadApps = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const r = await fetchMacApps(node, settings, signal);
        if (signal?.aborted) return;
        setApps(r);
        setAppsError(null);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) return;
        setAppsError(errMsg(err, 'Falha ao listar aplicativos'));
      } finally {
        if (!signal?.aborted && mountedRef.current) setAppsRefreshing(false);
      }
    },
    [node, settings]
  );

  const appsFirstLoad = mode === 'apps' && support.state === 'ready' && !apps && !appsError;
  const appsLoading = appsRefreshing || appsFirstLoad;

  useEffect(() => {
    if (!appsFirstLoad) return;
    const controller = new AbortController();
    (async () => {
      await loadApps(controller.signal);
    })();
    return () => controller.abort();
  }, [appsFirstLoad, loadApps]);

  const reloadApps = useCallback(() => {
    setAppsRefreshing(true);
    setAppsError(null);
    loadApps();
  }, [loadApps]);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  const toggleSelect = useCallback((path: string, bytes: number) => {
    Haptics.selectionAsync().catch(() => {});
    setSelection((prev) => {
      const next = { ...prev };
      if (path in next) delete next[path];
      else next[path] = bytes;
      return next;
    });
  }, []);

  const toggleExpand = useCallback((key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const openDir = useCallback(
    (path: string) => {
      Haptics.selectionAsync().catch(() => {});
      navigateTree(path);
    },
    [navigateTree]
  );

  const selectedPaths = useMemo(() => Object.keys(selection), [selection]);
  const selectedBytes = useMemo(
    () => Object.values(selection).reduce((a, b) => a + b, 0),
    [selection]
  );

  const doTrash = useCallback(async () => {
    if (selectedPaths.length === 0) return;
    setDeleting(true);
    try {
      const res = await trashPaths(node, settings, selectedPaths);
      if (res.ok === false && !(res.results || []).length) {
        throw new Error(res.error || 'O agente recusou a operação');
      }
      const failed = (res.results || []).filter((r) => !r.ok);
      const freed = `Liberado ${formatBytes(res.freedBytes)}`;
      if (failed.length > 0) {
        const first = failed[0];
        onToast(
          `${freed} · ${failed.length} falha${failed.length === 1 ? '' : 's'}: ${
            first.error || first.path
          }`,
          'error'
        );
      } else {
        onToast(`${freed} · movido para a Lixeira`, 'success');
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setSelection({});
      setReloadKey((k) => k + 1);
      loadVolumes();
    } catch (err) {
      onToast(errMsg(err, 'Falha ao mover para a Lixeira'), 'error');
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  }, [node, settings, selectedPaths, onToast, loadVolumes]);

  const confirmTrash = useCallback(() => {
    const count = selectedPaths.length;
    if (count === 0) return;
    let warning = '';
    if (tab === 'dups' && dups) {
      const allGone = dups.groups.filter((g) => g.files.every((f) => f.path in selection)).length;
      if (allGone > 0) {
        warning = `\n\nAtenção: em ${allGone} grupo${allGone === 1 ? '' : 's'} todas as cópias estão selecionadas.`;
      }
    }
    Alert.alert(
      'Mover para Lixeira?',
      `${count} ${count === 1 ? 'item' : 'itens'} · ${formatBytes(selectedBytes)}\n\n` +
        `Os itens vão para a Lixeira do ${nodeName} e podem ser restaurados de lá.${warning}`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Mover para Lixeira', style: 'destructive', onPress: doTrash },
      ]
    );
  }, [selectedPaths, selectedBytes, selection, tab, dups, nodeName, doTrash]);

  const doUninstall = useCallback(
    async (app: MacApp, includeLeftovers: boolean) => {
      setUninstalling(app.path);
      try {
        const res = await uninstallMacApp(node, settings, app.path, includeLeftovers);
        if (res.ok === false && !(res.results || []).length) {
          throw new Error(res.error || 'O agente recusou a desinstalação');
        }
        const failed = (res.results || []).filter((r) => !r.ok);
        onToast(
          failed.length > 0
            ? `${app.name}: liberado ${formatBytes(res.freedBytes)}, ${failed.length} item(ns) falharam`
            : `${app.name} desinstalado · liberado ${formatBytes(res.freedBytes)}`,
          failed.length > 0 ? 'error' : 'success'
        );
        setAppsRefreshing(true);
        await loadApps();
      } catch (err) {
        const msg = errMsg(err, 'Falha ao desinstalar');
        onToast(
          /app is running/i.test(msg) ? `Feche o ${app.name} no Mac antes de desinstalar` : msg,
          'error'
        );
      } finally {
        if (mountedRef.current) setUninstalling(null);
      }
    },
    [node, settings, onToast, loadApps]
  );

  const confirmUninstall = useCallback(
    (app: MacApp) => {
      if (app.system) return;
      const hasLeftovers = app.leftovers.length > 0;
      const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [
        { text: 'Cancelar', style: 'cancel' },
        { text: hasLeftovers ? 'Só o app' : 'Desinstalar', style: 'destructive', onPress: () => doUninstall(app, false) },
      ];
      if (hasLeftovers) {
        buttons.push({
          text: 'App + restos',
          style: 'destructive',
          onPress: () => doUninstall(app, true),
        });
      }
      Alert.alert(
        `Desinstalar ${app.name}?`,
        `App: ${formatBytes(app.sizeBytes)}` +
          (hasLeftovers
            ? `\nRestos: ${formatBytes(app.leftoverBytes)} (${app.leftovers.length} ${
                app.leftovers.length === 1 ? 'item' : 'itens'
              })`
            : '') +
          '\n\nTudo vai para a Lixeira do Mac.',
        buttons
      );
    },
    [doUninstall]
  );

  const onRefresh = useCallback(() => {
    if (support.state !== 'ready') {
      retrySupport();
      return;
    }
    loadVolumes();
    if (mode === 'apps') reloadApps();
    else setReloadKey((k) => k + 1);
  }, [support.state, mode, retrySupport, loadVolumes, reloadApps]);

  // ---------------------------------------------------------------------------
  // List data
  // ---------------------------------------------------------------------------

  const listData = useMemo<ListItem[]>(() => {
    if (mode === 'apps') {
      return (apps?.apps || [])
        .filter((a) => showSystemApps || !a.system)
        .slice()
        .sort((a, b) => b.sizeBytes + b.leftoverBytes - (a.sizeBytes + a.leftoverBytes))
        .map((a) => ({ type: 'app' as const, key: `app:${a.path}`, app: a }));
    }
    if (!scanReady || listLoading) return [];
    if (tab === 'map') {
      return (tree?.children || []).map((c, i) => ({
        type: 'tree' as const,
        key: `t:${c.path ?? `other-${i}`}`,
        child: c,
      }));
    }
    if (tab === 'dups') {
      return (dups?.groups || []).map((g) => ({ type: 'dup' as const, key: `d:${g.hash}`, group: g }));
    }
    return (files || []).map((f) => ({ type: 'file' as const, key: `f:${f.path}`, row: f }));
  }, [mode, apps, showSystemApps, scanReady, listLoading, tab, tree, dups, files]);

  const renderItem = useCallback<ListRenderItem<ListItem>>(
    ({ item }) => {
      switch (item.type) {
        case 'tree':
          return (
            <TreeRow
              child={item.child}
              selected={!!item.child.path && item.child.path in selection}
              onToggle={toggleSelect}
              onOpen={openDir}
            />
          );
        case 'file':
          return (
            <FileRowItem
              row={item.row}
              selected={item.row.path in selection}
              home={home}
              showAccess={tab === 'old'}
              onToggle={toggleSelect}
            />
          );
        case 'dup':
          return (
            <DupGroupRow
              group={item.group}
              expanded={!!expanded[item.group.hash]}
              selectedFlags={item.group.files.map((f) => (f.path in selection ? '1' : '0')).join('')}
              home={home}
              onToggleExpand={toggleExpand}
              onToggle={toggleSelect}
            />
          );
        case 'app':
          return (
            <AppRow
              app={item.app}
              expanded={!!expanded[item.app.path]}
              busy={uninstalling === item.app.path}
              home={home}
              onToggleExpand={toggleExpand}
              onUninstall={confirmUninstall}
            />
          );
        default:
          return null;
      }
    },
    [selection, expanded, home, tab, uninstalling, toggleSelect, openDir, toggleExpand, confirmUninstall]
  );

  // ---------------------------------------------------------------------------
  // Header
  // ---------------------------------------------------------------------------

  if (support.state === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={ACCENT} />
        <Text style={styles.subText}>Verificando agente do {nodeName}…</Text>
      </View>
    );
  }

  if (support.state === 'unsupported') {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <EmptyState
          icon="cloud-upload-outline"
          title="Atualize o agente"
          subtitle={`A Análise Profunda precisa do homelab-agentd ${DEEP_ANALYSIS_MIN_VERSION} ou mais recente no ${nodeName}. Versão atual: ${
            support.version || 'desconhecida'
          }.`}
        />
        <ActionButton
          label="Verificar novamente"
          icon="refresh-outline"
          color={ACCENT}
          onPress={retrySupport}
        />
      </ScrollView>
    );
  }

  if (support.state === 'error') {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <ErrorBanner
          message={`Não foi possível falar com o agente do ${nodeName} diretamente: ${support.message}`}
          onRetry={retrySupport}
        />
      </ScrollView>
    );
  }

  const breadcrumb: { label: string; path: string }[] = [];
  if (root) {
    breadcrumb.push({ label: shortenPath(root, home) || root, path: root });
    const current = treePath ?? root;
    if (current !== root && current.startsWith(root)) {
      let acc = root;
      for (const seg of current.slice(root.length).split('/').filter(Boolean)) {
        acc = joinPath(acc, seg);
        breadcrumb.push({ label: seg, path: acc });
      }
    }
  }

  const header = (
    <View style={{ gap: 10, marginBottom: 10 }}>
      {node === 'mac' ? (
        <SegmentedTabs
          value={mode}
          onChange={setMode}
          accent={ACCENT}
          options={[
            { key: 'disk', label: 'Disco' },
            { key: 'apps', label: 'Aplicativos' },
          ]}
        />
      ) : null}

      {mode === 'disk' ? (
        <>
          {volumesError ? <ErrorBanner message={volumesError} onRetry={() => loadVolumes()} /> : null}

          {volumes ? (
            <GlassCard strong padding={14}>
              <Text style={styles.eyebrow}>{`VOLUMES · ${nodeName.toUpperCase()}`}</Text>
              <View style={{ gap: 10, marginTop: 8 }}>
                {volumes.volumes.map((v) => {
                  const pct = v.totalBytes > 0 ? (v.usedBytes / v.totalBytes) * 100 : 0;
                  const active = root === v.mount;
                  return (
                    <TouchableOpacity
                      key={v.mount}
                      activeOpacity={0.7}
                      onPress={() => changeRoot(v.mount)}
                      style={{ gap: 5 }}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={[styles.monoLabel, active && { color: ACCENT }]} numberOfLines={1}>
                          {v.mount}
                          <Text style={styles.subText}>{`  ${v.fs}`}</Text>
                        </Text>
                        <Text style={styles.monoMeta}>
                          {`${formatBytes(v.usedBytes)} / ${formatBytes(v.totalBytes)}`}
                        </Text>
                      </View>
                      <ProgressBar percent={pct} color={usageColor(pct)} height={7} />
                      <Text style={styles.subText}>{`${formatBytes(v.freeBytes)} livres · ${Math.round(pct)}% usado`}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {volumes.suggestedRoots?.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[styles.chipRow, { marginTop: 12 }]}
                >
                  {volumes.suggestedRoots.map((r) => {
                    const active = root === r.path;
                    return (
                      <TouchableOpacity
                        key={r.path}
                        onPress={() => changeRoot(r.path)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {r.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              ) : null}
            </GlassCard>
          ) : (
            <View style={styles.centerInline}>
              <ActivityIndicator color={ACCENT} />
            </View>
          )}

          {root ? (
            <GlassCard padding={14}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.cardTitle}>
                    {scanning ? 'Analisando…' : scanReady ? 'Análise concluída' : 'Análise'}
                  </Text>
                  <Text style={styles.pathText} numberOfLines={1} ellipsizeMode="middle">
                    {root}
                  </Text>
                </View>
                {scanning ? (
                  <ActivityIndicator color={ACCENT} />
                ) : (
                  <ActionButton
                    label={scanReady ? 'Reanalisar' : 'Analisar'}
                    icon="refresh-outline"
                    color={ACCENT}
                    compact
                    onPress={() => runScan(true)}
                  />
                )}
              </View>
              {scan && scan.root === root && scan.progress ? (
                <Text style={[styles.subText, { marginTop: 8 }]}>
                  {`${(scan.progress.files ?? 0).toLocaleString('pt-BR')} arquivos · ${(
                    scan.progress.dirs ?? 0
                  ).toLocaleString('pt-BR')} pastas · ${formatBytes(scan.progress.bytes)} · ${(
                    (scan.progress.elapsedMs ?? 0) / 1000
                  ).toFixed(1)} s`}
                  {scan.progress.errors > 0 ? ` · ${scan.progress.errors} sem acesso` : ''}
                  {scanReady && scan.finishedAt ? ` · às ${formatClock(scan.finishedAt)}` : ''}
                </Text>
              ) : null}
              {scanning && !appActive ? (
                <Text style={styles.subText}>Pausado em segundo plano</Text>
              ) : null}
            </GlassCard>
          ) : null}

          {scanError ? <ErrorBanner message={scanError} onRetry={() => runScan(false)} /> : null}

          {scanReady ? (
            <SegmentedTabs
              value={tab}
              onChange={changeTab}
              accent={ACCENT}
              options={[
                { key: 'map', label: 'Mapa' },
                { key: 'large', label: 'Grandes' },
                { key: 'old', label: 'Antigos' },
                { key: 'dups', label: 'Duplicados' },
              ]}
            />
          ) : null}

          {scanReady && tab === 'map' ? (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {breadcrumb.map((b, i) => (
                  <View key={b.path} style={styles.crumbItem}>
                    {i > 0 ? <Ionicons name="chevron-forward" size={12} color={GLASS.textMuted} /> : null}
                    <TouchableOpacity onPress={() => navigateTree(b.path === root ? null : b.path)}>
                      <Text
                        style={[
                          styles.crumbText,
                          i === breadcrumb.length - 1 && { color: ACCENT, fontWeight: '800' },
                        ]}
                        numberOfLines={1}
                      >
                        {b.label}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
              {tree ? (
                <View style={styles.rowBetween}>
                  <Text style={styles.subText}>
                    {`${formatBytes(tree.sizeBytes)} · ${tree.files.toLocaleString('pt-BR')} arquivos · ${tree.dirs.toLocaleString('pt-BR')} pastas`}
                  </Text>
                  {treePath && treePath !== root ? (
                    <ActionButton
                      label="Voltar"
                      icon="arrow-back"
                      color={ACCENT}
                      compact
                      onPress={() => {
                        const parent = tree.parent;
                        navigateTree(!parent || parent === root || !parent.startsWith(root || '') ? null : parent);
                      }}
                    />
                  ) : null}
                </View>
              ) : null}
              {tree && treePath && treePath !== root ? (
                <TouchableOpacity onPress={() => changeRoot(treePath)} style={styles.reRootRow}>
                  <Ionicons name="scan-outline" size={14} color={ACCENT} />
                  <Text style={[styles.subText, { color: ACCENT }]}>
                    Analisar só esta pasta (grandes, antigos e duplicados nela)
                  </Text>
                </TouchableOpacity>
              ) : null}
            </>
          ) : null}

          {scanReady && tab === 'large' ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {LARGE_OPTIONS.map((o) => (
                <TouchableOpacity
                  key={o.key}
                  onPress={() => changeLargeMin(o.key)}
                  style={[styles.chip, largeMin === o.key && styles.chipActive]}
                >
                  <Text style={[styles.chipText, largeMin === o.key && styles.chipTextActive]}>{o.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}

          {scanReady && tab === 'old' ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {OLD_OPTIONS.map((d) => (
                <TouchableOpacity
                  key={d}
                  onPress={() => changeOldDays(d)}
                  style={[styles.chip, oldDays === d && styles.chipActive]}
                >
                  <Text style={[styles.chipText, oldDays === d && styles.chipTextActive]}>
                    {`Sem uso há ${d} dias`}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}

          {scanReady && tab === 'dups' && dups && !listLoading ? (
            <Text style={styles.subText}>
              {`${dups.groups.length} grupos · ${formatBytes(dups.wastedBytes)} desperdiçados · ${dups.hashedFiles.toLocaleString(
                'pt-BR'
              )} arquivos comparados. A cópia mais recente de cada grupo fica desmarcada; prováveis duplicatas (>1 GB, por amostragem) não são pré-selecionadas.`}
            </Text>
          ) : null}

          {listError ? (
            <ErrorBanner message={listError} onRetry={() => setReloadKey((k) => k + 1)} />
          ) : null}
          {listLoading ? (
            <View style={styles.centerInline}>
              <ActivityIndicator color={ACCENT} />
              {tab === 'dups' ? (
                <Text style={styles.subText}>Comparando conteúdo (pode levar até 2 min)…</Text>
              ) : null}
            </View>
          ) : null}
        </>
      ) : (
        <>
          <View style={styles.rowBetween}>
            <Text style={styles.subText}>
              {apps
                ? `${apps.apps.filter((a) => !a.system).length} apps de terceiros · ${apps.apps.filter((a) => a.system).length} do sistema`
                : ''}
            </Text>
            <TouchableOpacity
              onPress={() => setShowSystemApps((v) => !v)}
              style={[styles.chip, showSystemApps && styles.chipActive]}
            >
              <Text style={[styles.chipText, showSystemApps && styles.chipTextActive]}>
                Mostrar sistema
              </Text>
            </TouchableOpacity>
          </View>
          {appsError ? <ErrorBanner message={appsError} onRetry={reloadApps} /> : null}
          {appsLoading ? (
            <View style={styles.centerInline}>
              <ActivityIndicator color={ACCENT} />
              <Text style={styles.subText}>Calculando tamanho dos apps…</Text>
            </View>
          ) : null}
        </>
      )}
    </View>
  );

  const showEmpty =
    mode === 'apps'
      ? !appsLoading && !appsError && apps != null
      : scanReady && !listLoading && !listError;
  const emptyNode = showEmpty ? (
    mode === 'apps' ? (
      <EmptyState
        icon="apps-outline"
        title={apps?.unsupported ? 'Indisponível neste sistema' : 'Nenhum aplicativo'}
      />
    ) : (
      <EmptyState
        icon={tab === 'dups' ? 'copy-outline' : 'folder-open-outline'}
        title={
          tab === 'dups'
            ? 'Nenhum duplicado encontrado'
            : tab === 'map'
              ? 'Pasta vazia'
              : 'Nenhum arquivo nesse filtro'
        }
      />
    )
  ) : null;

  const selCount = selectedPaths.length;

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={listData}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        extraData={selection}
        ListHeaderComponent={header}
        ListEmptyComponent={emptyNode ?? undefined}
        contentContainerStyle={[styles.content, selCount > 0 && { paddingBottom: 190 }]}
        ItemSeparatorComponent={Separator}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={9}
        removeClippedSubviews
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={false} onRefresh={onRefresh} tintColor={ACCENT} />
        }
      />

      {selCount > 0 && mode === 'disk' ? (
        <View style={styles.selectionBar}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>
              {`${selCount} ${selCount === 1 ? 'item' : 'itens'} · ${formatBytes(selectedBytes)}`}
            </Text>
            <TouchableOpacity onPress={() => setSelection({})}>
              <Text style={[styles.subText, { color: ACCENT }]}>Limpar seleção</Text>
            </TouchableOpacity>
          </View>
          <ActionButton
            label="Mover para Lixeira"
            icon="trash-outline"
            color={GLASS.danger}
            busy={deleting}
            onPress={confirmTrash}
          />
        </View>
      ) : null}
    </View>
  );
}

function Separator() {
  return <View style={{ height: 8 }} />;
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 0,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingBottom: 80,
  },
  centerInline: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  eyebrow: {
    color: GLASS.textMuted,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  subText: {
    color: GLASS.textMuted,
    fontSize: 11.5,
  },
  pathText: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  monoLabel: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    flexShrink: 1,
  },
  monoMeta: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowWithCheck: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowText: {
    flex: 1,
    gap: 4,
  },
  rowSelected: {
    borderColor: `${ACCENT}88`,
    backgroundColor: `${ACCENT}14`,
  },
  checkBox: {
    width: 26,
    alignItems: 'center',
  },
  itemTitle: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  sizeText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  dupFiles: {
    marginTop: 10,
    gap: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  chipRow: {
    gap: 8,
    paddingVertical: 2,
    alignItems: 'center',
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  chipActive: {
    backgroundColor: `${ACCENT}26`,
    borderColor: ACCENT,
  },
  chipText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: ACCENT,
    fontWeight: '800',
  },
  reRootRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  crumbItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  crumbText: {
    color: GLASS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
    maxWidth: 180,
  },
  selectionBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 96,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(11, 15, 28, 0.96)',
    borderWidth: 1,
    borderColor: `${GLASS.danger}66`,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    elevation: 12,
  },
});
