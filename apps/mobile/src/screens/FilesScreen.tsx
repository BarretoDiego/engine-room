import React, { useCallback, useEffect, useState } from 'react';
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
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  ActionButton,
  EmptyState,
  ErrorBanner,
  GlassCard,
} from '../components/GlassUI';
import { runAgentCommand } from '../services/api';
import {
  clearS24AppCache,
  getS24RootDirs,
  listS24Directory,
  readS24File,
  writeS24File,
} from '../services/localDevice';
import { GLASS, SECTION_THEMES } from '../theme/theme';
import {
  ActionResponse,
  AgentSettings,
  FileEntry,
  FileReadResponse,
  isServerNode,
  LsResponse,
  NodeId,
} from '../types/homelab';
import { formatBytes, formatRelativeMtime } from '../utils/format';

interface FilesScreenProps {
  node: NodeId;
  settings: AgentSettings;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  runWithSudo: (
    label: string,
    exec: (password: string) => Promise<ActionResponse>
  ) => Promise<void>;
}

const ACCENT = SECTION_THEMES.files.accent;

function joinPath(base: string, name: string): string {
  if (base.endsWith('/')) return `${base}${name}`;
  return `${base}/${name}`;
}

export function FilesScreen({
  node,
  settings,
  onToast,
  runWithSudo,
}: FilesScreenProps) {
  const [currentPath, setCurrentPath] = useState<string>('');
  const [parentPath, setParentPath] = useState<string | undefined>(undefined);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // File editor modal
  const [editorPath, setEditorPath] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState('');
  const [editorOriginal, setEditorOriginal] = useState('');
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);

  const loadDir = useCallback(
    async (targetPath?: string) => {
      setLoading(true);
      setError(null);
      try {
        if (node === 's24') {
          const roots = getS24RootDirs();
          const uri = targetPath || roots[0].uri;
          const res = listS24Directory(uri, showHidden);
          setCurrentPath(res.path);
          setParentPath(res.parent);
          setEntries(res.entries || []);
          if (res.error) setError(res.error);
          return;
        }

        if (!isServerNode(node)) return;

        const reqPath = targetPath ?? (currentPath || '~');
        const res = await runAgentCommand<LsResponse>(
          node,
          'ls',
          { path: reqPath, hidden: showHidden },
          settings
        );
        setCurrentPath(res.data.path || reqPath);
        setParentPath(res.data.parent);
        setEntries(res.data.entries || []);
        if (res.data.error) setError(res.data.error);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Erro ao listar pasta');
      } finally {
        setLoading(false);
      }
    },
    [node, showHidden, settings, currentPath]
  );

  // Reset root when switching nodes
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      if (node === 's24') {
        const roots = getS24RootDirs();
        loadDir(roots[0].uri);
      } else {
        loadDir('~');
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node, showHidden]);

  const openFile = async (entry: FileEntry) => {
    const fullPath = joinPath(currentPath, entry.name);
    if (entry.dir) {
      loadDir(fullPath);
      return;
    }

    setEditorPath(fullPath);
    setEditorContent('');
    setEditorOriginal('');
    setEditorLoading(true);

    try {
      if (node === 's24') {
        const res = await readS24File(fullPath);
        if (!res.ok) {
          onToast(res.error || 'Erro ao ler arquivo', 'error');
          setEditorPath(null);
        } else {
          setEditorContent(res.content || '');
          setEditorOriginal(res.content || '');
        }
        return;
      }

      if (!isServerNode(node)) return;

      const res = await runAgentCommand<FileReadResponse>(
        node,
        'file-read',
        { path: fullPath },
        settings
      );
      if (res.data.auth === false) {
        await runWithSudo(`Ler ${entry.name}`, async (password) => {
          const r2 = await runAgentCommand<FileReadResponse>(
            node,
            'file-read',
            { path: fullPath, password },
            settings
          );
          if (r2.data.ok) {
            setEditorContent(r2.data.content || '');
            setEditorOriginal(r2.data.content || '');
          }
          return { ok: r2.data.ok, auth: r2.data.auth, output: r2.data.error || 'Aberto' };
        });
      } else if (!res.data.ok) {
        onToast(res.data.error || 'Não foi possível abrir o arquivo', 'error');
        setEditorPath(null);
      } else {
        setEditorContent(res.data.content || '');
        setEditorOriginal(res.data.content || '');
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro ao abrir', 'error');
      setEditorPath(null);
    } finally {
      setEditorLoading(false);
    }
  };

  const saveEditorFile = async () => {
    if (!editorPath) return;
    setEditorSaving(true);
    try {
      if (node === 's24') {
        const res = await writeS24File(editorPath, editorContent);
        if (res.ok) {
          setEditorOriginal(editorContent);
          onToast('Arquivo salvo no dispositivo', 'success');
          loadDir(currentPath);
        } else {
          onToast(res.error || 'Erro ao salvar', 'error');
        }
        return;
      }

      if (!isServerNode(node)) return;

      await runWithSudo('Salvar arquivo', async (password) => {
        const res = await runAgentCommand<ActionResponse>(
          node,
          'file-write',
          {
            path: editorPath,
            content: editorContent,
            ...(password ? { password } : {}),
          },
          settings
        );
        if (res.data.ok) {
          setEditorOriginal(editorContent);
        }
        return res.data;
      });
    } finally {
      setEditorSaving(false);
    }
  };

  const copyPath = async (p: string) => {
    await Clipboard.setStringAsync(p);
    Haptics.selectionAsync().catch(() => {});
    onToast('Caminho copiado', 'success');
  };

  const handleClearCache = async () => {
    const res = await clearS24AppCache();
    onToast(
      res.ok
        ? `Cache limpo (${res.freedMB.toFixed(2)} MB liberados)`
        : 'Erro ao limpar cache',
      res.ok ? 'success' : 'error'
    );
    loadDir(currentPath);
  };

  const dirty = editorContent !== editorOriginal;

  return (
    <View style={{ flex: 1 }}>
      {/* Path & Controls Header */}
      <View style={styles.topBar}>
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={() => copyPath(currentPath)}
          style={styles.pathPill}
        >
          <Ionicons name="folder-open-outline" size={15} color={ACCENT} />
          <Text style={styles.pathText} numberOfLines={1} ellipsizeMode="head">
            {currentPath || '~'}
          </Text>
          <Ionicons name="copy-outline" size={13} color={GLASS.textMuted} />
        </TouchableOpacity>

        <View style={styles.navRow}>
          {node === 's24' ? (
            <>
              {getS24RootDirs().map((r) => (
                <ActionButton
                  key={r.uri}
                  label={r.label.split(' ')[0]}
                  icon={r.icon as keyof typeof Ionicons.glyphMap}
                  color={currentPath.startsWith(r.uri) ? ACCENT : GLASS.textSecondary}
                  compact
                  onPress={() => loadDir(r.uri)}
                />
              ))}
              <ActionButton
                label="Limpar Cache"
                icon="sparkles-outline"
                color={GLASS.warning}
                compact
                onPress={handleClearCache}
              />
            </>
          ) : (
            <>
              <ActionButton
                label="Subir"
                icon="arrow-up"
                color={ACCENT}
                compact
                disabled={!parentPath}
                onPress={() => parentPath && loadDir(parentPath)}
              />
              <ActionButton
                label="Home"
                icon="home-outline"
                color={GLASS.textSecondary}
                compact
                onPress={() => loadDir('~')}
              />
              <ActionButton
                label="/"
                color={GLASS.textSecondary}
                compact
                onPress={() => loadDir('/')}
              />
              <ActionButton
                label={showHidden ? '.dot ON' : '.dot OFF'}
                color={showHidden ? ACCENT : GLASS.textMuted}
                compact
                onPress={() => setShowHidden((h) => !h)}
              />
            </>
          )}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => loadDir(currentPath)}
            tintColor={ACCENT}
          />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={() => loadDir(currentPath)} /> : null}

        {entries.length === 0 && !loading ? (
          <EmptyState
            icon="folder-open-outline"
            title="Pasta vazia"
            subtitle={
              node === 's24'
                ? 'Diretório local do app sem arquivos no momento.'
                : 'Nenhum arquivo ou pasta visível aqui.'
            }
          />
        ) : (
          entries.map((item) => (
            <GlassCard
              key={item.name}
              padding={12}
              onPress={() => openFile(item)}
            >
              <View style={styles.entryRow}>
                <View
                  style={[
                    styles.entryIcon,
                    {
                      backgroundColor: item.dir
                        ? `${ACCENT}20`
                        : 'rgba(255,255,255,0.08)',
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      item.dir
                        ? 'folder'
                        : item.link
                          ? 'link-outline'
                          : 'document-text-outline'
                    }
                    size={18}
                    color={item.dir ? ACCENT : GLASS.textSecondary}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.entryName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.entryMeta}>
                    {item.dir ? 'Pasta' : formatBytes(item.size)}
                    {item.mtime ? ` · ${formatRelativeMtime(item.mtime)}` : ''}
                  </Text>
                </View>
                <Ionicons
                  name={item.dir ? 'chevron-forward' : 'create-outline'}
                  size={16}
                  color={GLASS.textMuted}
                />
              </View>
            </GlassCard>
          ))
        )}
      </ScrollView>

      {/* Inline File Viewer / Editor Modal */}
      <Modal
        visible={Boolean(editorPath)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditorPath(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {editorPath?.split('/').pop() || 'Arquivo'}
                </Text>
                <Text style={styles.modalPath} numberOfLines={1} ellipsizeMode="head">
                  {editorPath}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setEditorPath(null)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <View style={styles.editorActions}>
              <ActionButton
                label={dirty ? 'Salvar*' : 'Salvar'}
                icon="save-outline"
                color={dirty ? GLASS.success : ACCENT}
                compact
                busy={editorSaving}
                disabled={editorLoading}
                onPress={saveEditorFile}
              />
              <ActionButton
                label="Copiar Texto"
                icon="copy-outline"
                color={GLASS.textSecondary}
                compact
                onPress={() => {
                  Clipboard.setStringAsync(editorContent);
                  onToast('Conteúdo copiado', 'success');
                }}
              />
              <ActionButton
                label="Copiar Path"
                color={GLASS.textMuted}
                compact
                onPress={() => editorPath && copyPath(editorPath)}
              />
            </View>

            {editorLoading ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator color={ACCENT} size="large" />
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
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    paddingHorizontal: 16,
    gap: 10,
    paddingBottom: 10,
  },
  pathPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  pathText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: 'monospace',
  },
  navRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 112,
    gap: 7,
  },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  entryIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryName: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  entryMeta: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontFamily: 'monospace',
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 10, 14, 0.84)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    height: '88%',
    backgroundColor: '#051F26',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(143, 245, 230, 0.25)',
    padding: 18,
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  modalPath: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontFamily: 'monospace',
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
  editorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorInput: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 14,
    padding: 12,
    color: '#DDFDF8',
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 18,
  },
});
