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
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  NativeAppStorageItem,
  NativeAppStorageResult,
  getAppStorageStats,
  hasUsageAccess,
  isAppStorageAvailable,
  openAppDetails,
  openUsageAccessSettings,
  requestUninstall,
} from '../../modules/s24-inspector';
import {
  ActionButton,
  EmptyState,
  ErrorBanner,
  GlassCard,
  MONO_FONT,
  ProgressBar,
  SegmentedTabs,
} from '../components/GlassUI';
import {
  BridgeState,
  clearAppCacheViaAdb,
  enableAdbWifi,
  findThisPhone,
  trimCaches,
} from '../services/androidBridge';
import { getS24Metrics } from '../services/localDevice';
import { GLASS, SECTION_THEMES } from '../theme/theme';
import { AgentSettings, S24NativeMetrics } from '../types/homelab';
import { formatAgo, formatBytes, formatGB } from '../utils/format';

const ACCENT = SECTION_THEMES.hardware.accent;
const COLOR_APP = '#5CE1FF';
const COLOR_DATA = '#A6F7B8';
const COLOR_CACHE = '#FFC98A';

type Filter = 'user' | 'system' | 'all';
type Sort = 'size' | 'cache' | 'unused';

function errMsg(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

const AppStorageRow = memo(function AppStorageRow({
  app,
  maxBytes,
  adbReady,
  clearing,
  onClearCache,
  onDetails,
  onUninstall,
}: {
  app: NativeAppStorageItem;
  maxBytes: number;
  /** The Mac mini sees this phone over adb, so the cache can be cleared directly. */
  adbReady: boolean;
  clearing: boolean;
  onClearCache: (app: NativeAppStorageItem) => void;
  onDetails: (pkg: string) => void;
  onUninstall: (pkg: string) => void;
}) {
  const total = app.totalBytes || 1;
  const width = maxBytes > 0 ? Math.max(2, (app.totalBytes / maxBytes) * 100) : 0;
  return (
    <GlassCard padding={12}>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.itemTitle} numberOfLines={1}>
            {app.label}
          </Text>
          <Text style={styles.pkgText} numberOfLines={1}>
            {app.packageName}
          </Text>
        </View>
        <Text style={styles.sizeText}>{app.statsAvailable ? formatBytes(app.totalBytes) : '—'}</Text>
      </View>

      {/* Proportional bar (relative to the largest app), split app / data / cache */}
      <View style={[styles.stackTrack, { marginTop: 8 }]}>
        <View style={{ width: `${width}%`, flexDirection: 'row', height: '100%' }}>
          <View style={{ flex: app.appBytes / total, backgroundColor: COLOR_APP }} />
          <View style={{ flex: app.dataBytes / total, backgroundColor: COLOR_DATA }} />
          <View style={{ flex: app.cacheBytes / total, backgroundColor: COLOR_CACHE }} />
        </View>
      </View>

      <Text style={[styles.subText, { marginTop: 6 }]} numberOfLines={2}>
        {`App ${formatBytes(app.appBytes)} · Dados ${formatBytes(app.dataBytes)} · Cache ${formatBytes(
          app.cacheBytes
        )}`}
      </Text>
      <Text style={styles.subText} numberOfLines={1}>
        {app.lastUsed ? `Usado ${formatAgo(app.lastUsed)}` : 'Sem registro de uso'}
        {app.isSystem ? (app.isUpdatedSystem ? ' · sistema (atualizado)' : ' · sistema') : ''}
        {!app.enabled ? ' · desativado' : ''}
      </Text>

      <View style={styles.rowActions}>
        {adbReady ? (
          <ActionButton
            label="Limpar cache externo"
            icon="sparkles-outline"
            color={GLASS.success}
            compact
            busy={clearing}
            onPress={() => onClearCache(app)}
          />
        ) : null}
        <ActionButton
          label={adbReady ? 'Detalhes' : app.cacheBytes > 0 ? 'Limpar cache/dados' : 'Detalhes'}
          icon="settings-outline"
          color={ACCENT}
          compact
          onPress={() => onDetails(app.packageName)}
        />
        {!app.isSystem || app.isUpdatedSystem ? (
          <ActionButton
            label={app.isSystem ? 'Remover atualizações' : 'Desinstalar'}
            icon="trash-outline"
            color={GLASS.danger}
            compact
            onPress={() => onUninstall(app.packageName)}
          />
        ) : null}
      </View>
    </GlassCard>
  );
});

export interface S24StorageViewProps {
  settings: AgentSettings;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

export function S24StorageView({ settings, onToast }: S24StorageViewProps) {
  const available = isAppStorageAvailable();
  const [metrics, setMetrics] = useState<S24NativeMetrics | null>(null);
  const [access, setAccess] = useState<boolean | null>(null);
  const [result, setResult] = useState<NativeAppStorageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('user');
  const [sort, setSort] = useState<Sort>('size');
  const [query, setQuery] = useState('');

  // Deep cleaning through the Mac mini's adb
  const [bridge, setBridge] = useState<BridgeState>({ state: 'checking' });
  const [deepBusy, setDeepBusy] = useState(false);
  const [wifiBusy, setWifiBusy] = useState(false);
  const [deepResult, setDeepResult] = useState<{
    freedBytes: number;
    freeBefore: number;
    freeAfter: number;
  } | null>(null);
  const [clearingPkg, setClearingPkg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  // Set when we send the user to Settings; on return we re-check / reload.
  const pendingReturnRef = useRef(false);

  // No synchronous setState here (it also runs from the mount effect); callers that
  // want a spinner use `reload`.
  const load = useCallback(async () => {
    try {
      const [m, granted] = await Promise.all([
        getS24Metrics().catch(() => null),
        available ? hasUsageAccess() : Promise.resolve(false),
      ]);
      if (!mountedRef.current) return;
      setMetrics(m);
      setAccess(granted);
      if (available && granted) {
        const r = await getAppStorageStats();
        if (mountedRef.current) setResult(r);
      }
      if (mountedRef.current) setError(null);
    } catch (err) {
      if (mountedRef.current) setError(errMsg(err, 'Falha ao analisar apps'));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [available]);

  useEffect(() => {
    mountedRef.current = true;
    (async () => {
      await load();
    })();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  const reload = useCallback(() => {
    setLoading(true);
    load();
  }, [load]);

  const probeBridge = useCallback(async () => {
    const next = await findThisPhone(settings);
    if (mountedRef.current) setBridge(next);
    return next;
  }, [settings]);

  useEffect(() => {
    (async () => {
      await probeBridge();
    })();
  }, [probeBridge]);

  const recheckBridge = useCallback(() => {
    setBridge({ state: 'checking' });
    probeBridge();
  }, [probeBridge]);

  const adbSerial = bridge.state === 'ready' ? bridge.device.serial : null;

  const runDeepClean = useCallback(async () => {
    if (!adbSerial) return;
    setDeepBusy(true);
    try {
      const r = await trimCaches(settings, adbSerial);
      if (!mountedRef.current) return;
      setDeepResult({ freedBytes: r.freedBytes, freeBefore: r.freeBefore, freeAfter: r.freeAfter });
      onToast(`Limpeza profunda: ${formatBytes(r.freedBytes)} liberados`, 'success');
      load();
    } catch (err) {
      onToast(errMsg(err, 'Falha na limpeza profunda'), 'error');
      probeBridge();
    } finally {
      if (mountedRef.current) setDeepBusy(false);
    }
  }, [adbSerial, settings, onToast, load, probeBridge]);

  const confirmDeepClean = useCallback(() => {
    Alert.alert(
      'Limpeza profunda',
      'O Mac mini vai apagar o cache de todos os apps deste S24 via adb. Dados, contas e logins ' +
        'são mantidos; alguns apps podem abrir um pouco mais devagar na primeira vez.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Limpar caches', style: 'destructive', onPress: runDeepClean },
      ]
    );
  }, [runDeepClean]);

  const handleEnableWifi = useCallback(async () => {
    if (!adbSerial) return;
    setWifiBusy(true);
    try {
      const r = await enableAdbWifi(settings, adbSerial);
      onToast(
        r.address
          ? `Conexão sem fio ativa (${r.address}); pode tirar o cabo até reiniciar o celular`
          : 'Conexão sem fio ativada',
        'success'
      );
      await probeBridge();
    } catch (err) {
      onToast(errMsg(err, 'Falha ao ativar adb via Wi-Fi'), 'error');
    } finally {
      if (mountedRef.current) setWifiBusy(false);
    }
  }, [adbSerial, settings, onToast, probeBridge]);

  const handleClearCache = useCallback(
    async (app: NativeAppStorageItem) => {
      if (!adbSerial) return;
      setClearingPkg(app.packageName);
      try {
        const r = await clearAppCacheViaAdb(settings, adbSerial, app.packageName);
        const freed = r.freedBytes || 0;
        onToast(
          freed > 0
            ? `${app.label}: cache externo limpo, ${formatBytes(freed)}. O cache interno só sai com a Limpeza profunda.`
            : `${app.label}: cache externo já estava vazio. Use a Limpeza profunda para o cache interno.`,
          freed > 0 ? 'success' : 'info'
        );
        await load();
      } catch (err) {
        onToast(`${app.label}: ${errMsg(err, 'falha ao limpar cache')}`, 'error');
        probeBridge();
      } finally {
        if (mountedRef.current) setClearingPkg(null);
      }
    },
    [adbSerial, settings, onToast, load, probeBridge]
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && pendingReturnRef.current) {
        pendingReturnRef.current = false;
        reload();
      }
    });
    return () => sub.remove();
  }, [reload]);

  const handleGrant = useCallback(async () => {
    pendingReturnRef.current = true;
    const ok = await openUsageAccessSettings().catch(() => false);
    if (!ok) {
      pendingReturnRef.current = false;
      onToast('Não foi possível abrir as configurações de acesso de uso', 'error');
    }
  }, [onToast]);

  const handleDetails = useCallback(
    async (pkg: string) => {
      pendingReturnRef.current = true;
      const ok = await openAppDetails(pkg).catch(() => false);
      if (!ok) {
        pendingReturnRef.current = false;
        onToast('Não foi possível abrir os detalhes do app', 'error');
      }
    },
    [onToast]
  );

  const handleUninstall = useCallback(
    async (pkg: string) => {
      pendingReturnRef.current = true;
      const ok = await requestUninstall(pkg).catch(() => false);
      if (!ok) {
        pendingReturnRef.current = false;
        onToast('O Android recusou a desinstalação deste app', 'error');
      }
    },
    [onToast]
  );

  const apps = useMemo(() => result?.apps ?? [], [result]);

  const totals = useMemo(() => {
    const t = { app: 0, data: 0, cache: 0, user: 0, system: 0 };
    for (const a of apps) {
      t.app += a.appBytes;
      t.data += a.dataBytes;
      t.cache += a.cacheBytes;
      if (a.isSystem) t.system += 1;
      else t.user += 1;
    }
    return t;
  }, [apps]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = apps.filter((a) => {
      if (filter === 'user' && a.isSystem) return false;
      if (filter === 'system' && !a.isSystem) return false;
      if (!q) return true;
      return a.label.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q);
    });
    const sorted = list.slice();
    if (sort === 'cache') sorted.sort((a, b) => b.cacheBytes - a.cacheBytes);
    else if (sort === 'unused') {
      // Never used first, then oldest use; ties by size.
      sorted.sort(
        (a, b) => (a.lastUsed ?? 0) - (b.lastUsed ?? 0) || b.totalBytes - a.totalBytes
      );
    } else sorted.sort((a, b) => b.totalBytes - a.totalBytes);
    return sorted;
  }, [apps, filter, sort, query]);

  const visibleBytes = useMemo(() => visible.reduce((acc, a) => acc + a.totalBytes, 0), [visible]);
  const maxBytes = useMemo(
    () => visible.reduce((acc, a) => Math.max(acc, a.totalBytes), 0),
    [visible]
  );

  const renderItem = useCallback<ListRenderItem<NativeAppStorageItem>>(
    ({ item }) => (
      <AppStorageRow
        app={item}
        maxBytes={maxBytes}
        adbReady={adbSerial != null}
        clearing={clearingPkg === item.packageName}
        onClearCache={handleClearCache}
        onDetails={handleDetails}
        onUninstall={handleUninstall}
      />
    ),
    [maxBytes, adbSerial, clearingPkg, handleClearCache, handleDetails, handleUninstall]
  );

  // Overall storage: prefer StorageStatsManager numbers, fall back to StatFs metrics.
  const totalBytes =
    result?.deviceTotalBytes || (metrics ? metrics.storageTotalGB * 1024 ** 3 : 0);
  const freeBytes = result?.deviceFreeBytes || (metrics ? metrics.storageAvailGB * 1024 ** 3 : 0);
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPct = totalBytes > 0 ? (usedBytes / totalBytes) * 100 : 0;
  const appsBytes = totals.app + totals.data + totals.cache;
  const otherBytes = Math.max(0, usedBytes - appsBytes);

  const header = (
    <View style={{ gap: 10, marginBottom: 10 }}>
      <GlassCard strong padding={14}>
        <Text style={styles.eyebrow}>ARMAZENAMENTO · GALAXY S24</Text>
        <View style={[styles.rowBetween, { marginTop: 6 }]}>
          <Text style={styles.bigStat}>{formatBytes(freeBytes)} livres</Text>
          <Text style={styles.monoMeta}>
            {`${formatBytes(usedBytes)} / ${formatBytes(totalBytes)}`}
          </Text>
        </View>
        <View style={{ marginTop: 8 }}>
          <ProgressBar
            percent={usedPct}
            color={usedPct > 90 ? GLASS.danger : usedPct > 75 ? GLASS.warning : ACCENT}
            height={8}
          />
        </View>
        {result ? (
          <View style={{ marginTop: 12, gap: 6 }}>
            <View style={[styles.stackTrack, { height: 10 }]}>
              {totalBytes > 0 ? (
                <View style={{ flexDirection: 'row', height: '100%', width: '100%' }}>
                  <View style={{ flex: totals.app / totalBytes, backgroundColor: COLOR_APP }} />
                  <View style={{ flex: totals.data / totalBytes, backgroundColor: COLOR_DATA }} />
                  <View style={{ flex: totals.cache / totalBytes, backgroundColor: COLOR_CACHE }} />
                  <View
                    style={{ flex: otherBytes / totalBytes, backgroundColor: 'rgba(255,255,255,0.28)' }}
                  />
                  <View style={{ flex: freeBytes / totalBytes }} />
                </View>
              ) : null}
            </View>
            <View style={styles.legendRow}>
              <Legend color={COLOR_APP} label={`Apps ${formatBytes(totals.app)}`} />
              <Legend color={COLOR_DATA} label={`Dados ${formatBytes(totals.data)}`} />
              <Legend color={COLOR_CACHE} label={`Cache ${formatBytes(totals.cache)}`} />
              <Legend color="rgba(255,255,255,0.4)" label={`Mídia/outros ${formatBytes(otherBytes)}`} />
            </View>
            <Text style={styles.subText}>
              {`${totals.user} apps instalados · ${totals.system} do sistema · análise em ${(
                result.elapsedMs / 1000
              ).toFixed(1)} s`}
            </Text>
          </View>
        ) : metrics ? (
          <Text style={[styles.subText, { marginTop: 6 }]}>
            {`${formatGB(metrics.storageUsedGB)} em uso de ${formatGB(metrics.storageTotalGB)}`}
          </Text>
        ) : null}
      </GlassCard>

      {error ? <ErrorBanner message={error} onRetry={reload} /> : null}

      <DeepCleanCard
        bridge={bridge}
        busy={deepBusy}
        wifiBusy={wifiBusy}
        result={deepResult}
        onClean={confirmDeepClean}
        onEnableWifi={handleEnableWifi}
        onRecheck={recheckBridge}
      />

      {!available ? (
        <EmptyState
          icon="construct-outline"
          title="Build sem o módulo nativo"
          subtitle="Instale uma build nova do app para ver o armazenamento por aplicativo."
        />
      ) : access === false ? (
        <GlassCard padding={14}>
          <View style={styles.rowMain}>
            <Ionicons name="lock-open-outline" size={22} color={GLASS.warning} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.itemTitle}>Permitir acesso de uso</Text>
              <Text style={styles.subText}>
                O Android só revela o tamanho de cada app e quando ele foi usado se você ativar
                “Acesso a dados de uso” para o Home Lab nas configurações.
              </Text>
            </View>
          </View>
          <View style={[styles.rowActions, { marginTop: 10 }]}>
            <ActionButton
              label="Abrir configurações"
              icon="settings-outline"
              color={GLASS.warning}
              onPress={handleGrant}
            />
            <ActionButton label="Já ativei" icon="refresh-outline" color={ACCENT} onPress={reload} />
          </View>
        </GlassCard>
      ) : result ? (
        <>
          <SegmentedTabs
            value={filter}
            onChange={setFilter}
            accent={ACCENT}
            options={[
              { key: 'user', label: 'Usuário', badge: totals.user },
              { key: 'system', label: 'Sistema', badge: totals.system },
              { key: 'all', label: 'Todos', badge: apps.length },
            ]}
          />
          <View style={styles.searchBox}>
            <Ionicons name="search" size={16} color={GLASS.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Buscar app ou pacote"
              placeholderTextColor={GLASS.textMuted}
              style={styles.searchInput}
              autoCorrect={false}
              autoCapitalize="none"
            />
            {query ? (
              <TouchableOpacity onPress={() => setQuery('')} hitSlop={8}>
                <Ionicons name="close-circle" size={16} color={GLASS.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {(
              [
                ['size', 'Maior tamanho'],
                ['cache', 'Mais cache'],
                ['unused', 'Menos usados'],
              ] as [Sort, string][]
            ).map(([key, label]) => (
              <TouchableOpacity
                key={key}
                onPress={() => setSort(key)}
                style={[styles.chip, sort === key && styles.chipActive]}
              >
                <Text style={[styles.chipText, sort === key && styles.chipTextActive]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          <Text style={styles.subText}>
            {adbSerial
              ? `${visible.length} apps · ${formatBytes(visibleBytes)}. “Limpar cache externo” apaga só a pasta de cache do app no armazenamento compartilhado; o cache interno de todos os apps sai com a Limpeza profunda acima. “Detalhes” abre as configurações do app.`
              : `${visible.length} apps · ${formatBytes(visibleBytes)}. Sem o Mac mini, limpar cache ou dados só pelas configurações do app (o Android não deixa um app limpar outro).`}
          </Text>
        </>
      ) : null}

      {loading && !result ? (
        <View style={styles.centerInline}>
          <ActivityIndicator color={ACCENT} />
          <Text style={styles.subText}>Calculando o tamanho de cada app…</Text>
        </View>
      ) : null}
    </View>
  );

  return (
    <FlatList
      data={access && result ? visible : []}
      keyExtractor={(item) => item.packageName}
      renderItem={renderItem}
      ListHeaderComponent={header}
      ListEmptyComponent={
        access && result && !loading ? (
          <EmptyState icon="apps-outline" title="Nenhum app encontrado" />
        ) : undefined
      }
      ItemSeparatorComponent={Separator}
      contentContainerStyle={styles.content}
      initialNumToRender={10}
      maxToRenderPerBatch={10}
      windowSize={9}
      removeClippedSubviews
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={loading && !!result} onRefresh={reload} tintColor={ACCENT} />
      }
    />
  );
}

function DeepCleanCard({
  bridge,
  busy,
  wifiBusy,
  result,
  onClean,
  onEnableWifi,
  onRecheck,
}: {
  bridge: BridgeState;
  busy: boolean;
  wifiBusy: boolean;
  result: { freedBytes: number; freeBefore: number; freeAfter: number } | null;
  onClean: () => void;
  onEnableWifi: () => void;
  onRecheck: () => void;
}) {
  return (
    <GlassCard padding={14}>
      <View style={styles.rowMain}>
        <Ionicons name="desktop-outline" size={22} color={GLASS.success} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={styles.itemTitle}>Limpeza profunda (via Mac mini)</Text>
          {bridge.state === 'checking' ? (
            <Text style={styles.subText}>Procurando este S24 no adb do Mac mini…</Text>
          ) : bridge.state === 'ready' ? (
            <Text style={styles.subText}>
              {`Conectado ao Mac mini via ${bridge.device.transport === 'usb' ? 'USB' : 'Wi-Fi'} · ${formatBytes(
                bridge.device.dataFreeBytes
              )} livres. Apaga o cache de todos os apps de uma vez.`}
            </Text>
          ) : bridge.state === 'old' ? (
            <Text style={styles.subText}>
              {`O agente do Mac mini precisa ser 2.2 ou mais novo (atual: ${bridge.version || 'desconhecido'}).`}
            </Text>
          ) : bridge.state === 'unreachable' ? (
            <Text style={styles.subText}>{`Não foi possível falar com o Mac mini: ${bridge.message}`}</Text>
          ) : bridge.device?.state === 'unauthorized' ? (
            <Text style={styles.subText}>
              O Mac mini vê o S24, mas a depuração não foi autorizada. Desbloqueie o celular e toque em
              “Permitir” no aviso de depuração USB.
            </Text>
          ) : (
            <Text style={styles.subText}>
              O Mac mini não está vendo este aparelho. Conecte o S24 por cabo USB ao Mac mini uma vez
              (com a Depuração USB ligada nas Opções do desenvolvedor), aceite o aviso e depois toque
              em “Manter conectado via Wi-Fi” para não precisar mais do cabo até reiniciar o celular.
            </Text>
          )}
        </View>
        {bridge.state === 'checking' ? <ActivityIndicator color={ACCENT} /> : null}
      </View>

      {busy ? (
        <View style={[styles.deepResult, styles.deepBusy]}>
          <ActivityIndicator color={GLASS.success} />
          <Text style={[styles.subText, { flex: 1 }]}>
            Limpando caches de todos os apps… pode levar ~1 min. Mantenha o app aberto.
          </Text>
        </View>
      ) : result ? (
        <View style={styles.deepResult}>
          <Text style={[styles.itemTitle, { color: GLASS.success }]}>
            {`${formatBytes(result.freedBytes)} liberados`}
          </Text>
          <Text style={styles.subText}>
            {`Livre antes: ${formatBytes(result.freeBefore)} → depois: ${formatBytes(result.freeAfter)}`}
          </Text>
        </View>
      ) : null}

      <View style={[styles.rowActions, { marginTop: 10 }]}>
        {bridge.state === 'ready' ? (
          <>
            <ActionButton
              label="Limpeza profunda"
              icon="sparkles"
              color={GLASS.success}
              busy={busy}
              onPress={onClean}
            />
            {bridge.device.transport === 'usb' ? (
              <ActionButton
                label="Manter conectado via Wi-Fi"
                icon="wifi-outline"
                color={ACCENT}
                busy={wifiBusy}
                onPress={onEnableWifi}
              />
            ) : null}
          </>
        ) : null}
        {bridge.state !== 'checking' ? (
          <ActionButton label="Verificar novamente" icon="refresh-outline" color={ACCENT} compact onPress={onRecheck} />
        ) : null}
      </View>
    </GlassCard>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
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
  bigStat: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  monoMeta: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  subText: {
    color: GLASS.textMuted,
    fontSize: 11.5,
  },
  pkgText: {
    color: GLASS.textMuted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  itemTitle: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  sizeText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowMain: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  rowActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  stackTrack: {
    height: 6,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  deepResult: {
    marginTop: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: `${GLASS.success}14`,
    borderWidth: 1,
    borderColor: `${GLASS.success}55`,
    gap: 2,
  },
  deepBusy: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    color: GLASS.textSecondary,
    fontSize: 11,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    paddingVertical: 9,
  },
  chipRow: {
    gap: 8,
    paddingVertical: 2,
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
});
