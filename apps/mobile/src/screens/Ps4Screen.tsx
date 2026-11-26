import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Pressable,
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
  StatusDot,
} from '../components/GlassUI';
import { runPs4Action, runPs4Fs } from '../services/api';
import { ENTERTAINMENT_DEFAULTS, GLASS, NODES, SECTION_THEMES } from '../theme/theme';
import {
  AgentSettings,
  Ps4FsEntry,
  Ps4StatusResponse,
} from '../types/homelab';
import { formatBytes } from '../utils/format';

const PS4_ACCENT = NODES.ps4.accent || '#60A5FA';
const FILES_ACCENT = SECTION_THEMES.files.accent;
const CONFIG_INI_PATH = '/data/GoldHEN/config.ini';

const PS4_SHORTCUTS = [
  '/',
  '/data/GoldHEN',
  '/data/GoldHEN/plugins',
  '/user/app',
  '/user/home',
];

function stateMeta(state?: string, online?: boolean): { label: string; color: string } {
  const s = (state || '').toLowerCase();
  if (s === 'awake') return { label: 'Acordado', color: GLASS.success };
  if (s === 'standby') return { label: 'Repouso', color: GLASS.warning };
  if (online) return { label: 'Online', color: GLASS.success };
  return { label: 'Offline', color: GLASS.danger };
}

function joinPs4Path(base: string, name: string): string {
  const cleanBase = base === '/' ? '' : base.replace(/\/+$/, '');
  const cleanName = name.replace(/^\/+/, '');
  return `${cleanBase}/${cleanName}` || '/';
}

// ---------------------------------------------------------------------------
// PS4 Overview Screen (Aba Geral)
// ---------------------------------------------------------------------------

interface Ps4ScreenProps {
  settings: AgentSettings;
  status: Ps4StatusResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

export function Ps4Screen({
  settings,
  status,
  loading,
  error,
  onRefresh,
  onToast,
}: Ps4ScreenProps) {
  const [pluginsOpen, setPluginsOpen] = useState(true);
  const [appsOpen, setAppsOpen] = useState(false);
  const [appsQuery, setAppsQuery] = useState('');

  // Quick actions state
  const [wakingDdp, setWakingDdp] = useState(false);

  // Klog modal
  const [klogOpen, setKlogOpen] = useState(false);
  const [klogLoading, setKlogLoading] = useState(false);
  const [klogOutput, setKlogOutput] = useState('');
  const [klogError, setKlogError] = useState<string | null>(null);

  // config.ini editor modal
  const [cfgOpen, setCfgOpen] = useState(false);
  const [cfgLoading, setCfgLoading] = useState(false);
  const [cfgSaving, setCfgSaving] = useState(false);
  const [cfgContent, setCfgContent] = useState('');
  const [cfgOriginal, setCfgOriginal] = useState('');

  const ip = status?.ip || ENTERTAINMENT_DEFAULTS.ps4.ip;
  const mac = status?.mac || ENTERTAINMENT_DEFAULTS.ps4.mac;
  const webdavUrl = status?.webdavUrl || ENTERTAINMENT_DEFAULTS.ps4.webdavUrl;
  const stInfo = stateMeta(status?.state, status?.online);

  const plugins = useMemo(() => status?.plugins || [], [status]);
  const apps = useMemo(() => status?.apps || [], [status]);
  const filteredApps = useMemo(() => {
    const q = appsQuery.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter((a) => a.toLowerCase().includes(q));
  }, [apps, appsQuery]);

  const copyText = async (label: string, value: string) => {
    await Clipboard.setStringAsync(value);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onToast(`${label} copiado: ${value}`, 'success');
  };

  const openWebDav = async () => {
    try {
      await Linking.openURL(webdavUrl);
    } catch {
      onToast(`Não foi possível abrir ${webdavUrl}`, 'error');
    }
  };

  const fetchKlog = useCallback(async () => {
    setKlogLoading(true);
    setKlogError(null);
    try {
      const res = await runPs4Action({ ip, action: 'klog', seconds: 2.5 }, settings);
      if (!res.ok) {
        setKlogError(res.error || 'Klog indisponível na porta 3232');
      }
      setKlogOutput(res.output || '');
    } catch (e) {
      setKlogError(e instanceof Error ? e.message : 'Erro ao consultar Klog');
    } finally {
      setKlogLoading(false);
    }
  }, [ip, settings]);

  const openKlogModal = () => {
    setKlogOpen(true);
    fetchKlog();
  };

  const openConfigModal = async () => {
    setCfgOpen(true);
    setCfgLoading(true);
    const fallback = status?.configIni || '';
    setCfgContent(fallback);
    setCfgOriginal(fallback);
    try {
      const res = await runPs4Fs({ ip, op: 'cat', path: CONFIG_INI_PATH }, settings);
      if (res.ok && typeof res.content === 'string') {
        setCfgContent(res.content);
        setCfgOriginal(res.content);
      } else if (!fallback) {
        onToast(res.error || 'Não foi possível ler config.ini via FTP', 'error');
      }
    } catch (e) {
      if (!fallback) {
        onToast(e instanceof Error ? e.message : 'Erro ao ler config.ini', 'error');
      }
    } finally {
      setCfgLoading(false);
    }
  };

  const saveConfigIni = async () => {
    setCfgSaving(true);
    try {
      const res = await runPs4Fs(
        { ip, op: 'write', path: CONFIG_INI_PATH, content: cfgContent },
        settings
      );
      if (res.ok) {
        setCfgOriginal(cfgContent);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onToast('config.ini salvo no PS4!', 'success');
        onRefresh();
      } else {
        onToast(res.error || 'Falha ao salvar config.ini', 'error');
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro ao salvar config.ini', 'error');
    } finally {
      setCfgSaving(false);
    }
  };

  const handleWakeDdp = async () => {
    setWakingDdp(true);
    try {
      const res = await runPs4Action({ ip, action: 'wake-ddp' }, settings);
      onToast(
        res.ok
          ? res.message || 'Sinal DDP enviado ao PS4'
          : res.error || 'Falha ao enviar sinal DDP',
        res.ok ? 'success' : 'error'
      );
      if (res.ok) {
        setTimeout(() => onRefresh(), 1500);
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro ao enviar wake-ddp', 'error');
    } finally {
      setWakingDdp(false);
    }
  };

  const ports = [
    { key: 'ftp', label: 'FTP', port: 2121, open: Boolean(status?.ports?.ftp) },
    { key: 'binLoader', label: 'BinLoader', port: 9090, open: Boolean(status?.ports?.binLoader) },
    { key: 'klog', label: 'Klog', port: 3232, open: Boolean(status?.ports?.klog) },
    {
      key: 'remotePlay',
      label: 'Remote Play',
      port: 9295,
      open: Boolean(status?.ports?.remotePlay),
    },
  ];

  const cfgDirty = cfgContent !== cfgOriginal;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={PS4_ACCENT} />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={onRefresh} /> : null}

        {/* Status Hero Card */}
        <GlassCard strong style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View style={[styles.heroIconWrap, { backgroundColor: `${PS4_ACCENT}24` }]}>
              <Ionicons name="game-controller-outline" size={26} color={PS4_ACCENT} />
            </View>
            <View style={{ flex: 1 }}>
              <View style={styles.rowGap}>
                <Text style={styles.heroTitle}>{status?.hostName || 'PS4-Diego'}</Text>
                <Badge label={stInfo.label} color={stInfo.color} />
              </View>
              <Text style={styles.heroSub}>
                Firmware {status?.firmware || '11.52'} · GoldHEN · via Raspberry Pi
              </Text>
            </View>
            <StatusDot
              color={stInfo.color}
              size={11}
              pulse={status?.state === 'awake'}
            />
          </View>

          {/* Running app highlight */}
          <View style={styles.runningRow}>
            <Ionicons name="play-circle-outline" size={16} color={PS4_ACCENT} />
            <Text style={styles.runningLabel}>Em execução:</Text>
            <Text style={styles.runningValue} numberOfLines={1}>
              {status?.runningApp || (status?.online ? 'Menu Principal' : 'Indisponível (Offline)')}
            </Text>
          </View>

          {/* Meta Info Grid */}
          <View style={styles.metaGrid}>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => copyText('IP do PS4', ip)}
              style={styles.metaBox}
            >
              <Text style={styles.metaLabel}>IP LAN</Text>
              <Text style={styles.metaValue} numberOfLines={1}>
                {ip}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => copyText('MAC do PS4', mac)}
              style={styles.metaBox}
            >
              <Text style={styles.metaLabel}>MAC</Text>
              <Text style={styles.metaValue} numberOfLines={1}>
                {mac}
              </Text>
            </TouchableOpacity>
            <View style={styles.metaBox}>
              <Text style={styles.metaLabel}>LATÊNCIA</Text>
              <Text style={[styles.metaValue, { color: stInfo.color }]}>
                {status?.pingMs != null ? `${status.pingMs.toFixed(1)} ms` : '—'}
              </Text>
            </View>
            <View style={styles.metaBox}>
              <Text style={styles.metaLabel}>FIRMWARE</Text>
              <Text style={styles.metaValue}>{status?.firmware || '11.52'}</Text>
            </View>
          </View>
        </GlassCard>

        {/* GoldHEN Ports */}
        <SectionTitle title="Portas GoldHEN" accent={PS4_ACCENT} />
        <View style={styles.portsGrid}>
          {ports.map((p) => (
            <GlassCard key={p.key} style={styles.portCard} padding={12}>
              <View style={styles.rowBetween}>
                <View style={styles.rowGap}>
                  <StatusDot
                    color={p.open ? GLASS.success : GLASS.danger}
                    size={8}
                    pulse={p.open}
                  />
                  <Text style={styles.portName}>{p.label}</Text>
                </View>
                <Text style={styles.portNum}>:{p.port}</Text>
              </View>
              <Text
                style={[
                  styles.portState,
                  { color: p.open ? GLASS.success : GLASS.textMuted },
                ]}
              >
                {p.open ? 'Aberta' : 'Fechada'}
              </Text>
            </GlassCard>
          ))}
        </View>

        {/* Quick Actions */}
        <SectionTitle title="Ações Rápidas" accent={PS4_ACCENT} />
        <GlassCard style={{ gap: 10 }}>
          {webdavUrl ? (
            <View style={styles.webdavRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.actionCardTitle}>WebDAV Tailscale</Text>
                <Text style={styles.monoSub} numberOfLines={1}>
                  {webdavUrl}
                </Text>
              </View>
              <ActionButton
                label="Abrir"
                icon="open-outline"
                color={PS4_ACCENT}
                compact
                onPress={openWebDav}
              />
              <ActionButton
                label="Copiar"
                icon="copy-outline"
                color={GLASS.info}
                compact
                onPress={() => copyText('WebDAV URL', webdavUrl)}
              />
            </View>
          ) : null}

          <View style={styles.actionBtnRow}>
            <View style={{ flex: 1 }}>
              <ActionButton
                label="Ver Klog (:3232)"
                icon="terminal-outline"
                color="#A78BFA"
                onPress={openKlogModal}
              />
            </View>
            <View style={{ flex: 1 }}>
              <ActionButton
                label="Editar config.ini"
                icon="create-outline"
                color="#34D399"
                onPress={openConfigModal}
              />
            </View>
          </View>

          <View style={styles.actionBtnRow}>
            <View style={{ flex: 1 }}>
              <ActionButton
                label="Acordar (DDP)"
                icon="flash-outline"
                color={GLASS.warning}
                busy={wakingDdp}
                onPress={handleWakeDdp}
              />
            </View>
            <View style={{ flex: 1 }}>
              <ActionButton
                label="Atualizar"
                icon="refresh"
                color={PS4_ACCENT}
                busy={loading}
                onPress={onRefresh}
              />
            </View>
          </View>
        </GlassCard>

        {/* GoldHEN Plugins (Collapsible) */}
        <GlassCard style={{ marginTop: 12 }} padding={0}>
          <TouchableOpacity
            activeOpacity={0.78}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setPluginsOpen((v) => !v);
            }}
            style={styles.collapseHeader}
          >
            <View style={styles.rowGap}>
              <Ionicons name="extension-puzzle-outline" size={18} color={PS4_ACCENT} />
              <View>
                <Text style={styles.collapseTitle}>Plugins GoldHEN</Text>
                <Text style={styles.collapseSub}>/data/GoldHEN/plugins</Text>
              </View>
            </View>
            <View style={styles.rowGap}>
              <Badge label={String(plugins.length)} color={PS4_ACCENT} />
              <Ionicons
                name={pluginsOpen ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={GLASS.textSecondary}
              />
            </View>
          </TouchableOpacity>
          {pluginsOpen ? (
            <View style={styles.collapseBody}>
              {plugins.length === 0 ? (
                <Text style={styles.emptyListText}>
                  {status?.online
                    ? 'Nenhum plugin encontrado em /data/GoldHEN/plugins.'
                    : 'PS4 offline ou FTP :2121 indisponível.'}
                </Text>
              ) : (
                plugins.map((pl) => (
                  <View key={pl} style={styles.listRow}>
                    <Ionicons name="cube-outline" size={15} color={PS4_ACCENT} />
                    <Text style={styles.listRowText} numberOfLines={1}>
                      {pl}
                    </Text>
                  </View>
                ))
              )}
            </View>
          ) : null}
        </GlassCard>

        {/* Apps / Games (Collapsible) */}
        <GlassCard style={{ marginTop: 12 }} padding={0}>
          <TouchableOpacity
            activeOpacity={0.78}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setAppsOpen((v) => !v);
            }}
            style={styles.collapseHeader}
          >
            <View style={styles.rowGap}>
              <Ionicons name="apps-outline" size={18} color="#34D399" />
              <View>
                <Text style={styles.collapseTitle}>Apps & Jogos</Text>
                <Text style={styles.collapseSub}>/user/app</Text>
              </View>
            </View>
            <View style={styles.rowGap}>
              <Badge label={String(status?.appsCount ?? apps.length)} color="#34D399" />
              <Ionicons
                name={appsOpen ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={GLASS.textSecondary}
              />
            </View>
          </TouchableOpacity>
          {appsOpen ? (
            <View style={styles.collapseBody}>
              {apps.length > 6 ? (
                <View style={styles.searchBox}>
                  <Ionicons name="search" size={15} color={GLASS.textMuted} />
                  <TextInput
                    value={appsQuery}
                    onChangeText={setAppsQuery}
                    placeholder="Filtrar CUSA / app..."
                    placeholderTextColor={GLASS.textMuted}
                    style={styles.searchInput}
                  />
                </View>
              ) : null}
              {filteredApps.length === 0 ? (
                <Text style={styles.emptyListText}>
                  {status?.online
                    ? 'Nenhum app encontrado.'
                    : 'PS4 offline ou FTP :2121 indisponível.'}
                </Text>
              ) : (
                filteredApps.map((appName) => (
                  <View key={appName} style={styles.listRow}>
                    <Ionicons name="disc-outline" size={15} color="#34D399" />
                    <Text style={styles.listRowText} numberOfLines={1}>
                      {appName}
                    </Text>
                  </View>
                ))
              )}
            </View>
          ) : null}
        </GlassCard>
      </ScrollView>

      {/* Klog Live Modal */}
      <Modal
        visible={klogOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setKlogOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Klog ao Vivo (:3232)</Text>
                <Text style={styles.modalSub}>{ip}:3232 · captura 2.5s</Text>
              </View>
              <TouchableOpacity onPress={() => setKlogOpen(false)} style={styles.closeBtn}>
                <Ionicons name="close" size={20} color={GLASS.text} />
              </TouchableOpacity>
            </View>

            {klogError ? <ErrorBanner message={klogError} onRetry={fetchKlog} /> : null}

            <ScrollView style={styles.klogBox} contentContainerStyle={{ padding: 12 }}>
              {klogLoading ? (
                <View style={styles.centeredPad}>
                  <ActivityIndicator color={PS4_ACCENT} />
                  <Text style={styles.loadingText}>Capturando saída do Klog...</Text>
                </View>
              ) : (
                <Text style={styles.klogText} selectable>
                  {klogOutput || '(nenhuma linha recebida nesta captura)'}
                </Text>
              )}
            </ScrollView>

            <View style={styles.modalFooter}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Capturar novamente"
                  icon="refresh"
                  color={PS4_ACCENT}
                  busy={klogLoading}
                  onPress={fetchKlog}
                />
              </View>
              <ActionButton
                label="Copiar"
                icon="copy-outline"
                color={GLASS.info}
                disabled={!klogOutput}
                onPress={() => copyText('Klog', klogOutput)}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* config.ini Editor Modal */}
      <Modal
        visible={cfgOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setCfgOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <View style={styles.rowGap}>
                  <Text style={styles.modalTitle}>config.ini</Text>
                  {cfgDirty ? <Badge label="Editado" color={GLASS.warning} /> : null}
                </View>
                <Text style={styles.modalSub}>{CONFIG_INI_PATH}</Text>
              </View>
              <TouchableOpacity onPress={() => setCfgOpen(false)} style={styles.closeBtn}>
                <Ionicons name="close" size={20} color={GLASS.text} />
              </TouchableOpacity>
            </View>

            {cfgLoading ? (
              <View style={styles.centeredPad}>
                <ActivityIndicator color="#34D399" />
                <Text style={styles.loadingText}>Lendo config.ini via FTP...</Text>
              </View>
            ) : (
              <TextInput
                value={cfgContent}
                onChangeText={setCfgContent}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                textAlignVertical="top"
                placeholder="Conteúdo do config.ini..."
                placeholderTextColor={GLASS.textMuted}
                style={styles.editorInput}
              />
            )}

            <View style={styles.modalFooter}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Salvar no PS4"
                  icon="save-outline"
                  color="#34D399"
                  busy={cfgSaving}
                  disabled={cfgLoading || !cfgDirty}
                  onPress={saveConfigIni}
                />
              </View>
              <ActionButton
                label="Fechar"
                color={GLASS.textSecondary}
                onPress={() => setCfgOpen(false)}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ---------------------------------------------------------------------------
// PS4 FTP Explorer (Aba Arquivos)
// ---------------------------------------------------------------------------

interface Ps4FilesViewProps {
  settings: AgentSettings;
  ip?: string;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

export function Ps4FilesView({
  settings,
  ip = ENTERTAINMENT_DEFAULTS.ps4.ip,
  onToast,
}: Ps4FilesViewProps) {
  const [currentPath, setCurrentPath] = useState('/');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<Ps4FsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // New folder modal
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [mkdirName, setMkdirName] = useState('');
  const [mkdirBusy, setMkdirBusy] = useState(false);

  // File editor modal
  const [editorPath, setEditorPath] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState('');
  const [editorOriginal, setEditorOriginal] = useState('');
  const [editorTruncated, setEditorTruncated] = useState(false);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);

  const loadDir = useCallback(
    async (targetPath: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await runPs4Fs({ ip, op: 'ls', path: targetPath }, settings);
        if (!res.ok) {
          throw new Error(res.error || 'Falha ao listar diretório no PS4');
        }
        setCurrentPath(res.path || targetPath);
        setParentPath(res.parent ?? null);
        const sorted = [...(res.entries || [])].sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setEntries(sorted);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Erro ao acessar FTP do PS4');
      } finally {
        setLoading(false);
      }
    },
    [ip, settings]
  );

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) loadDir('/');
    });
    return () => {
      active = false;
    };
  }, [loadDir]);

  const openEntry = async (entry: Ps4FsEntry) => {
    Haptics.selectionAsync().catch(() => {});
    const fullPath = entry.path || joinPs4Path(currentPath, entry.name);
    if (entry.isDir) {
      loadDir(fullPath);
      return;
    }

    setEditorPath(fullPath);
    setEditorContent('');
    setEditorOriginal('');
    setEditorTruncated(false);
    setEditorLoading(true);

    try {
      const res = await runPs4Fs({ ip, op: 'cat', path: fullPath }, settings);
      if (!res.ok) {
        onToast(res.error || 'Não foi possível ler o arquivo', 'error');
        setEditorPath(null);
        return;
      }
      const txt = res.content || '';
      setEditorContent(txt);
      setEditorOriginal(txt);
      setEditorTruncated(Boolean(res.truncated));
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro ao abrir arquivo', 'error');
      setEditorPath(null);
    } finally {
      setEditorLoading(false);
    }
  };

  const saveFile = async () => {
    if (!editorPath) return;
    setEditorSaving(true);
    try {
      const res = await runPs4Fs(
        { ip, op: 'write', path: editorPath, content: editorContent },
        settings
      );
      if (!res.ok) {
        onToast(res.error || 'Falha ao salvar arquivo', 'error');
      } else {
        setEditorOriginal(editorContent);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onToast('Arquivo salvo no PS4!', 'success');
        loadDir(currentPath);
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro ao salvar', 'error');
    } finally {
      setEditorSaving(false);
    }
  };

  const handleCreateFolder = async () => {
    const name = mkdirName.trim().replace(/^\/+|\/+$/g, '');
    if (!name) return;
    setMkdirBusy(true);
    try {
      const target = joinPs4Path(currentPath, name);
      const res = await runPs4Fs({ ip, op: 'mkdir', path: target }, settings);
      if (!res.ok) {
        onToast(res.error || 'Erro ao criar pasta', 'error');
      } else {
        setMkdirOpen(false);
        setMkdirName('');
        onToast(`Pasta criada: ${name}`, 'success');
        loadDir(currentPath);
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro ao criar pasta', 'error');
    } finally {
      setMkdirBusy(false);
    }
  };

  const confirmDelete = (entry: Ps4FsEntry) => {
    const fullPath = entry.path || joinPs4Path(currentPath, entry.name);
    Alert.alert(
      `Excluir ${entry.isDir ? 'pasta' : 'arquivo'}?`,
      `Remover "${fullPath}" do PS4 permanentemente?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Excluir',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await runPs4Fs({ ip, op: 'rm', path: fullPath }, settings);
              if (!res.ok) {
                onToast(res.error || 'Não foi possível excluir', 'error');
              } else {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                onToast(`Removido: ${entry.name}`, 'success');
                loadDir(currentPath);
              }
            } catch (e) {
              onToast(e instanceof Error ? e.message : 'Erro ao excluir', 'error');
            }
          },
        },
      ]
    );
  };

  const breadcrumbs = useMemo(() => {
    const parts = currentPath.split('/').filter(Boolean);
    const items: { label: string; path: string }[] = [{ label: '/', path: '/' }];
    let acc = '';
    for (const part of parts) {
      acc += `/${part}`;
      items.push({ label: part, path: acc });
    }
    return items;
  }, [currentPath]);

  const editorDirty = editorContent !== editorOriginal;

  return (
    <View style={{ flex: 1 }}>
      {/* Shortcuts */}
      <View style={styles.topBarWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.shortcutRow}
        >
          {PS4_SHORTCUTS.map((sc) => {
            const active = currentPath === sc;
            return (
              <TouchableOpacity
                key={sc}
                activeOpacity={0.78}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  loadDir(sc);
                }}
                style={[
                  styles.shortcutChip,
                  active && {
                    backgroundColor: `${FILES_ACCENT}26`,
                    borderColor: `${FILES_ACCENT}88`,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.shortcutText,
                    active && { color: FILES_ACCENT, fontWeight: '800' },
                  ]}
                >
                  {sc}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Breadcrumb + Nova Pasta */}
        <View style={styles.pathBar}>
          {parentPath ? (
            <TouchableOpacity
              onPress={() => loadDir(parentPath)}
              style={styles.upBtn}
            >
              <Ionicons name="arrow-up" size={16} color={FILES_ACCENT} />
            </TouchableOpacity>
          ) : null}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={styles.crumbRow}
          >
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.path}>
                {idx > 0 ? (
                  <Ionicons name="chevron-forward" size={12} color={GLASS.textMuted} />
                ) : null}
                <TouchableOpacity onPress={() => loadDir(crumb.path)}>
                  <Text
                    style={[
                      styles.crumbText,
                      idx === breadcrumbs.length - 1 && { color: FILES_ACCENT, fontWeight: '800' },
                    ]}
                  >
                    {crumb.label}
                  </Text>
                </TouchableOpacity>
              </React.Fragment>
            ))}
          </ScrollView>

          <ActionButton
            label="Nova Pasta"
            icon="folder-open-outline"
            color={FILES_ACCENT}
            compact
            onPress={() => setMkdirOpen(true)}
          />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => loadDir(currentPath)}
            tintColor={FILES_ACCENT}
          />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={() => loadDir(currentPath)} /> : null}

        {loading && entries.length === 0 ? (
          <View style={styles.centeredPad}>
            <ActivityIndicator color={FILES_ACCENT} />
            <Text style={styles.loadingText}>Carregando FTP do PS4...</Text>
          </View>
        ) : entries.length === 0 ? (
          <EmptyState
            icon="folder-open-outline"
            title="Pasta vazia"
            subtitle={`Nenhum item em ${currentPath}`}
          />
        ) : (
          <GlassCard padding={6}>
            {entries.map((entry, idx) => (
              <View
                key={`${entry.path}-${entry.name}`}
                style={[styles.fileRow, idx > 0 && styles.fileRowBorder]}
              >
                <TouchableOpacity
                  activeOpacity={0.75}
                  onPress={() => openEntry(entry)}
                  style={styles.fileMain}
                >
                  <View
                    style={[
                      styles.fileIconWrap,
                      {
                        backgroundColor: entry.isDir
                          ? `${FILES_ACCENT}20`
                          : 'rgba(255,255,255,0.08)',
                      },
                    ]}
                  >
                    <Ionicons
                      name={entry.isDir ? 'folder' : 'document-text-outline'}
                      size={18}
                      color={entry.isDir ? FILES_ACCENT : GLASS.textSecondary}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fileName} numberOfLines={1}>
                      {entry.name}
                    </Text>
                    <Text style={styles.fileMeta} numberOfLines={1}>
                      {entry.isDir ? 'Pasta' : formatBytes(entry.size)}
                      {entry.modified ? ` · ${entry.modified}` : ''}
                    </Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => confirmDelete(entry)}
                  style={styles.deleteBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="trash-outline" size={16} color={GLASS.danger} />
                </TouchableOpacity>
              </View>
            ))}
          </GlassCard>
        )}
      </ScrollView>

      {/* New Folder Modal */}
      <Modal
        visible={mkdirOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMkdirOpen(false)}
      >
        <Pressable style={styles.dialogBackdrop} onPress={() => setMkdirOpen(false)}>
          <Pressable style={styles.dialogCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>Nova Pasta no PS4</Text>
            <Text style={styles.modalSub}>Dentro de {currentPath}</Text>
            <TextInput
              value={mkdirName}
              onChangeText={setMkdirName}
              placeholder="Nome da pasta"
              placeholderTextColor={GLASS.textMuted}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.dialogInput}
            />
            <View style={styles.modalFooter}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Cancelar"
                  color={GLASS.textSecondary}
                  onPress={() => setMkdirOpen(false)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Criar"
                  icon="checkmark"
                  color={FILES_ACCENT}
                  busy={mkdirBusy}
                  disabled={!mkdirName.trim()}
                  onPress={handleCreateFolder}
                />
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* File Viewer / Editor Modal */}
      <Modal
        visible={Boolean(editorPath)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditorPath(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <View style={styles.rowGap}>
                  <Text style={styles.modalTitle} numberOfLines={1}>
                    {editorPath?.split('/').pop() || 'Arquivo'}
                  </Text>
                  {editorDirty ? <Badge label="Editado" color={GLASS.warning} /> : null}
                  {editorTruncated ? <Badge label="Parcial" color={GLASS.danger} /> : null}
                </View>
                <Text style={styles.modalSub} numberOfLines={1}>
                  {editorPath}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setEditorPath(null)} style={styles.closeBtn}>
                <Ionicons name="close" size={20} color={GLASS.text} />
              </TouchableOpacity>
            </View>

            {editorLoading ? (
              <View style={styles.centeredPad}>
                <ActivityIndicator color={FILES_ACCENT} />
                <Text style={styles.loadingText}>Carregando arquivo via FTP...</Text>
              </View>
            ) : (
              <TextInput
                value={editorContent}
                onChangeText={setEditorContent}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                textAlignVertical="top"
                style={styles.editorInput}
              />
            )}

            <View style={styles.modalFooter}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Salvar"
                  icon="save-outline"
                  color={FILES_ACCENT}
                  busy={editorSaving}
                  disabled={editorLoading || !editorDirty || editorTruncated}
                  onPress={saveFile}
                />
              </View>
              <ActionButton
                label="Copiar"
                icon="copy-outline"
                color={GLASS.info}
                disabled={editorLoading || !editorContent}
                onPress={async () => {
                  await Clipboard.setStringAsync(editorContent);
                  onToast('Conteúdo copiado', 'success');
                }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 112,
    gap: 10,
  },
  heroCard: {
    gap: 14,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  heroSub: {
    color: GLASS.textSecondary,
    fontSize: 12,
    marginTop: 3,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  runningRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
  },
  runningLabel: {
    color: GLASS.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  runningValue: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
    flex: 1,
  },
  metaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metaBox: {
    width: '48.5%',
    backgroundColor: 'rgba(0,0,0,0.22)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  metaLabel: {
    color: GLASS.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  metaValue: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    marginTop: 3,
  },
  portsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  portCard: {
    width: '48.2%',
    gap: 6,
  },
  portName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  portNum: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  portState: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  webdavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.20)',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
  },
  actionCardTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  monoSub: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontFamily: MONO_FONT,
    marginTop: 2,
  },
  actionBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  collapseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
  },
  collapseTitle: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  collapseSub: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontFamily: MONO_FONT,
    marginTop: 1,
  },
  collapseBody: {
    borderTopWidth: 1,
    borderTopColor: GLASS.borderSubtle,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  emptyListText: {
    color: GLASS.textMuted,
    fontSize: 12,
    paddingVertical: 4,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 5,
  },
  listRowText: {
    color: GLASS.text,
    fontSize: 13,
    fontFamily: MONO_FONT,
    flex: 1,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.26)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 4,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    padding: 0,
  },
  topBarWrap: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 8,
  },
  shortcutRow: {
    gap: 7,
    paddingVertical: 2,
  },
  shortcutChip: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  shortcutText: {
    color: GLASS.textSecondary,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  pathBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  upBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  crumbRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  crumbText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 10,
    gap: 8,
  },
  fileRowBorder: {
    borderTopWidth: 1,
    borderTopColor: GLASS.borderSubtle,
  },
  fileMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  fileIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileName: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  fileMeta: {
    color: GLASS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  deleteBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(251, 113, 133, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 14, 0.82)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#101528',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: 1,
    borderColor: GLASS.border,
    padding: 18,
    maxHeight: '86%',
    minHeight: '55%',
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 16.5,
    fontWeight: '800',
  },
  modalSub: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  klogBox: {
    flex: 1,
    backgroundColor: '#070A14',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
  },
  klogText: {
    color: '#D4E4FF',
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    lineHeight: 17,
  },
  editorInput: {
    flex: 1,
    minHeight: 240,
    backgroundColor: '#070A14',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    padding: 12,
    color: '#E2F2FF',
    fontSize: 12,
    fontFamily: MONO_FONT,
    lineHeight: 18,
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  centeredPad: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 34,
    gap: 10,
  },
  loadingText: {
    color: GLASS.textSecondary,
    fontSize: 12.5,
  },
  dialogBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 14, 0.76)',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  dialogCard: {
    backgroundColor: '#121830',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: GLASS.border,
    padding: 18,
    gap: 12,
  },
  dialogInput: {
    backgroundColor: 'rgba(0,0,0,0.34)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: GLASS.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 14,
  },
});
