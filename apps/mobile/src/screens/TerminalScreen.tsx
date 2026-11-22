import React, { useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Switch,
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
  GlassCard,
  SectionTitle,
  SegmentedTabs,
} from '../components/GlassUI';
import { checkNodeHealth, runAgentCommand, runAgentShell } from '../services/api';
import { getS24Metrics, pingMeshNodes } from '../services/localDevice';
import { loadTerminalHistory, saveTerminalHistory } from '../services/storage';
import { GLASS, SECTION_THEMES } from '../theme/theme';
import { ActionResponse, AgentSettings, isServerNode, NodeId } from '../types/homelab';
import { AIAgentsView } from './AIAgentsView';

type TerminalSubTab = 'agents' | 'shell';

interface TerminalScreenProps {
  node: NodeId;
  settings: AgentSettings;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  runWithSudo: (
    label: string,
    exec: (password: string) => Promise<ActionResponse>
  ) => Promise<void>;
}

const ACCENT = SECTION_THEMES.terminal.accent;

const PRESETS: Record<'homelab' | 'mac' | 'rpi', { label: string; cmd: string }[]> = {
  homelab: [
    { label: 'uptime & RAM', cmd: 'uptime && free -h' },
    { label: 'docker ps', cmd: 'docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"' },
    { label: 'df -h', cmd: 'df -h -x tmpfs -x devtmpfs' },
    { label: 'tailscale', cmd: 'tailscale status' },
    { label: 'journal err', cmd: 'journalctl -p err -n 25 --no-pager' },
    { label: 'nvidia-smi', cmd: 'nvidia-smi' },
  ],
  mac: [
    { label: 'uptime & RAM', cmd: 'uptime && vm_stat | head -n 12' },
    { label: 'df -h', cmd: 'df -h /' },
    { label: 'brew outdated', cmd: 'brew outdated' },
    { label: 'tailscale', cmd: 'tailscale status' },
    { label: 'portas', cmd: 'lsof -iTCP -sTCP:LISTEN -nP | head -n 25' },
    { label: 'sw_vers', cmd: 'sw_vers && sysctl -n machdep.cpu.brand_string' },
  ],
  rpi: [
    { label: 'Acordar Home Lab', cmd: 'wake-homelab' },
    { label: 'tailscale', cmd: 'tailscale status' },
    { label: 'temp CPU', cmd: 'vcgencmd measure_temp 2>/dev/null || cat /sys/class/thermal/thermal_zone0/temp' },
    { label: 'uptime & RAM', cmd: 'uptime && free -h' },
    { label: 'docker ps', cmd: 'docker ps --format "table {{.Names}}\t{{.Status}}"' },
    { label: 'bootstrap log', cmd: 'tail -n 40 /var/log/rpi-bootstrap.log' },
  ],
};

export function TerminalScreen({
  node,
  settings,
  onToast,
  runWithSudo,
}: TerminalScreenProps) {
  const [subTab, setSubTab] = useState<TerminalSubTab>(
    node === 's24' ? 'shell' : 'agents'
  );
  const [command, setCommand] = useState('');
  const [useSudo, setUseSudo] = useState(false);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string>(
    'Pronto. Selecione um preset ou digite um comando.'
  );
  const [lastMeta, setLastMeta] = useState<{
    code?: number;
    latencyMs?: number;
    viaProxy?: boolean;
  } | null>(null);
  const [history, setHistory] = useState<string[]>([]);

  // S24 custom HTTP URL tester
  const [httpUrl, setHttpUrl] = useState(`${settings.homelabUrl}/api/v1/info`);

  useEffect(() => {
    loadTerminalHistory().then(setHistory);
  }, []);

  // Follow a changed Home Lab URL (state adjusted during render instead of an effect).
  const [httpUrlBase, setHttpUrlBase] = useState(settings.homelabUrl);
  if (httpUrlBase !== settings.homelabUrl) {
    setHttpUrlBase(settings.homelabUrl);
    setHttpUrl(`${settings.homelabUrl}/api/v1/info`);
  }

  const recordHistory = (cmd: string) => {
    const next = [cmd, ...history.filter((x) => x !== cmd)].slice(0, 20);
    setHistory(next);
    saveTerminalHistory(next);
  };

  const executeRemote = async (cmdOverride?: string) => {
    if (!isServerNode(node)) return;
    const cmd = (cmdOverride ?? command).trim();
    if (!cmd) return;
    setCommand(cmd);
    recordHistory(cmd);
    setRunning(true);
    setLastMeta(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    try {
      if (useSudo) {
        await runWithSudo(`sudo ${cmd}`, async (password) => {
          const res = await runAgentCommand<ActionResponse>(
            node,
            'sudo',
            { argv: ['sh', '-c', cmd], timeout: 45, ...(password ? { password } : {}) },
            settings,
            50_000
          );
          if (res.data.auth !== false) {
            setOutput(res.data.output || '(sem saída)');
            setLastMeta({
              code: res.data.code ?? (res.data.ok ? 0 : 1),
              latencyMs: res.latencyMs,
              viaProxy: res.viaProxy,
            });
          }
          return res.data;
        });
      } else {
        const res = await runAgentShell(node, cmd, settings, { timeout: 40 });
        const text =
          res.data.output ||
          [res.data.stdout, res.data.stderr].filter(Boolean).join('\n') ||
          res.data.error ||
          '(sem saída)';
        setOutput(text);
        setLastMeta({
          code: res.data.code,
          latencyMs: res.latencyMs,
          viaProxy: res.viaProxy,
        });
      }
    } catch (e) {
      setOutput(`Erro: ${e instanceof Error ? e.message : 'falha na execução'}`);
      setLastMeta({ code: 1 });
    } finally {
      setRunning(false);
    }
  };

  const runS24Diagnostic = async (
    kind: 'ping-all' | 'hl-health' | 'mac-health' | 'rpi-health' | 'interfaces' | 'custom-http'
  ) => {
    setRunning(true);
    setLastMeta(null);
    const start = Date.now();
    try {
      if (kind === 'ping-all') {
        const res = await pingMeshNodes(settings);
        setOutput(
          [
            '=== TAILSCALE MESH DIAGNOSTICS ===',
            `Home Lab (${settings.homelabUrl}): ${
              res.homelab.online
                ? `ONLINE · ${res.homelab.latencyMs}ms${res.homelab.viaProxy ? ' (via Mac mini proxy)' : ' (direto)'}`
                : `OFFLINE (${res.homelab.error})`
            }`,
            `Mac mini (${settings.macUrl}): ${
              res.mac.online
                ? `ONLINE · ${res.mac.latencyMs}ms`
                : `OFFLINE (${res.mac.error})`
            }`,
            `Raspberry Pi (${settings.rpiUrl}): ${
              res.rpi.online
                ? `ONLINE · ${res.rpi.latencyMs}ms${res.rpi.viaProxy ? ' (via Mac mini proxy)' : ' (direto)'}`
                : `OFFLINE (${res.rpi.error})`
            }`,
          ].join('\n')
        );
        setLastMeta({ code: 0, latencyMs: Date.now() - start });
      } else if (kind === 'hl-health') {
        const res = await checkNodeHealth('homelab', settings, 6000);
        setOutput(JSON.stringify(res, null, 2));
        setLastMeta({ code: 0, latencyMs: res.latencyMs, viaProxy: res.viaProxy });
      } else if (kind === 'mac-health') {
        const res = await checkNodeHealth('mac', settings, 6000);
        setOutput(JSON.stringify(res, null, 2));
        setLastMeta({ code: 0, latencyMs: res.latencyMs });
      } else if (kind === 'rpi-health') {
        const res = await checkNodeHealth('rpi', settings, 6000);
        setOutput(JSON.stringify(res, null, 2));
        setLastMeta({ code: 0, latencyMs: res.latencyMs, viaProxy: res.viaProxy });
      } else if (kind === 'interfaces') {
        const m = await getS24Metrics();
        const lines = [
          `Dispositivo: ${m.brand} ${m.model} (Android ${m.androidVersion}, API ${m.sdkInt})`,
          `Native Inspector: ${m.nativeAvailable ? 'S24InspectorModule OK' : 'JS Fallback'}`,
          `RAM: ${Math.round(m.usedMemMB)} / ${Math.round(m.totalMemMB)} MB`,
          `Bateria: ${Math.round(m.batteryLevel)}% · ${m.batteryTempC.toFixed(1)}°C · ${m.batteryVoltageMv} mV`,
          '',
          'Interfaces IPv4:',
          ...(m.interfaces.length > 0
            ? m.interfaces.map(
                (i) => `  - ${i.name.padEnd(10)} ${i.ip}${i.isTailscale ? '  [TAILSCALE]' : ''}`
              )
            : ['  (nenhuma interface ativa)']),
        ];
        setOutput(lines.join('\n'));
        setLastMeta({ code: 0, latencyMs: Date.now() - start });
      } else {
        const target = httpUrl.trim();
        const res = await fetch(target, {
          headers: settings.token
            ? {
                Authorization: `Bearer ${settings.token}`,
                'X-Homelab-Token': settings.token,
              }
            : undefined,
        });
        const text = await res.text();
        let formatted = text;
        try {
          formatted = JSON.stringify(JSON.parse(text), null, 2);
        } catch {
          // keep raw
        }
        setOutput(`HTTP ${res.status} ${res.statusText}\n\n${formatted.slice(0, 6000)}`);
        setLastMeta({ code: res.ok ? 0 : res.status, latencyMs: Date.now() - start });
      }
    } catch (e) {
      setOutput(`Erro: ${e instanceof Error ? e.message : 'falha'}`);
      setLastMeta({ code: 1, latencyMs: Date.now() - start });
    } finally {
      setRunning(false);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.topControls}>
        <SegmentedTabs
          value={subTab}
          onChange={setSubTab}
          accent={ACCENT}
          options={[
            { key: 'agents', label: 'Agentes IA' },
            { key: 'shell', label: 'Shell / Sudo' },
          ]}
        />
      </View>

      {subTab === 'agents' ? (
        <AIAgentsView key={node} node={node} settings={settings} onToast={onToast} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
      {node === 's24' ? (
        <>
          <SectionTitle title="Console de Diagnóstico · Galaxy S24" accent={ACCENT} />
          <View style={styles.presetWrap}>
            <ActionButton
              label="Ping Mesh"
              icon="pulse"
              color={ACCENT}
              compact
              busy={running}
              onPress={() => runS24Diagnostic('ping-all')}
            />
            <ActionButton
              label="Health Homelab"
              icon="server-outline"
              color="#5CE1FF"
              compact
              onPress={() => runS24Diagnostic('hl-health')}
            />
            <ActionButton
              label="Health Mac"
              icon="desktop-outline"
              color="#A6F7B8"
              compact
              onPress={() => runS24Diagnostic('mac-health')}
            />
            <ActionButton
              label="Health RPi"
              icon="hardware-chip-outline"
              color="#FBBF24"
              compact
              onPress={() => runS24Diagnostic('rpi-health')}
            />
            <ActionButton
              label="Interfaces S24"
              icon="wifi-outline"
              color="#FFB0C8"
              compact
              onPress={() => runS24Diagnostic('interfaces')}
            />
          </View>

          <GlassCard padding={13}>
            <Text style={styles.label}>Tailscale HTTP GET Tester (com Bearer Token)</Text>
            <View style={styles.inputRow}>
              <TextInput
                value={httpUrl}
                onChangeText={setHttpUrl}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="http://100.64.0.20:7420/api/v1/info"
                placeholderTextColor={GLASS.textMuted}
                style={styles.cmdInput}
                onSubmitEditing={() => runS24Diagnostic('custom-http')}
              />
              <ActionButton
                label="GET"
                color={ACCENT}
                compact
                busy={running}
                onPress={() => runS24Diagnostic('custom-http')}
              />
            </View>
          </GlassCard>
        </>
      ) : (
        <>
          <SectionTitle
            title={`Shell Rápido · ${node === 'homelab' ? 'Ubuntu Linux' : node === 'rpi' ? 'Raspberry Pi (ARM64)' : 'macOS M4'}`}
            accent={ACCENT}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {(isServerNode(node) ? PRESETS[node] : []).map((p) => (
              <TouchableOpacity
                key={p.label}
                onPress={() => executeRemote(p.cmd)}
                style={styles.presetChip}
              >
                <Ionicons name="flash-outline" size={13} color={ACCENT} />
                <Text style={styles.presetText}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <GlassCard padding={13}>
            <View style={styles.inputRow}>
              <Text style={styles.promptPrefix}>{useSudo ? '#' : '$'}</Text>
              <TextInput
                value={command}
                onChangeText={setCommand}
                placeholder="Digite um comando shell..."
                placeholderTextColor={GLASS.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.cmdInput}
                onSubmitEditing={() => executeRemote()}
              />
              <ActionButton
                label="Run"
                icon="play"
                color={ACCENT}
                compact
                busy={running}
                onPress={() => executeRemote()}
              />
            </View>

            <View style={styles.sudoRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="shield-outline" size={15} color={useSudo ? ACCENT : GLASS.textMuted} />
                <Text style={styles.sudoLabel}>Executar como sudo (root)</Text>
              </View>
              <Switch
                value={useSudo}
                onValueChange={setUseSudo}
                trackColor={{ false: 'rgba(255,255,255,0.2)', true: 'rgba(255,201,138,0.45)' }}
                thumbColor={useSudo ? ACCENT : '#9CA3AF'}
              />
            </View>
          </GlassCard>

          {history.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {history.slice(0, 8).map((h) => (
                <TouchableOpacity
                  key={h}
                  onPress={() => setCommand(h)}
                  style={styles.histChip}
                >
                  <Ionicons name="time-outline" size={12} color={GLASS.textMuted} />
                  <Text style={styles.histText} numberOfLines={1}>
                    {h}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
        </>
      )}

      {/* Output Console */}
      <GlassCard strong padding={13} style={{ gap: 10 }}>
        <View style={styles.outHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={styles.outTitle}>Saída</Text>
            {lastMeta?.code !== undefined ? (
              <Badge
                label={`exit ${lastMeta.code}`}
                color={lastMeta.code === 0 ? GLASS.success : GLASS.danger}
              />
            ) : null}
            {lastMeta?.latencyMs !== undefined ? (
              <Text style={styles.latency}>{lastMeta.latencyMs}ms</Text>
            ) : null}
            {lastMeta?.viaProxy ? <Badge label="PROXY" color={GLASS.warning} /> : null}
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={() => {
                Clipboard.setStringAsync(output);
                onToast('Saída copiada', 'success');
              }}
              style={styles.miniBtn}
            >
              <Ionicons name="copy-outline" size={14} color="#FFF" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setOutput('');
                setLastMeta(null);
              }}
              style={styles.miniBtn}
            >
              <Ionicons name="trash-outline" size={14} color={GLASS.textSecondary} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.consoleBox}>
          <Text style={styles.consoleText} selectable>
            {output || '(vazio)'}
          </Text>
        </View>
      </GlassCard>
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
  label: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
  },
  chipRow: {
    gap: 8,
    paddingVertical: 2,
  },
  presetWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 201, 138, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 201, 138, 0.36)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  presetText: {
    color: '#FFE6C7',
    fontSize: 12,
    fontWeight: '700',
  },
  histChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: 180,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  histText: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontFamily: 'monospace',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  promptPrefix: {
    color: ACCENT,
    fontSize: 16,
    fontFamily: 'monospace',
    fontWeight: '800',
  },
  cmdInput: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.38)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: '#FFFFFF',
    fontFamily: 'monospace',
    fontSize: 12.5,
  },
  sudoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  sudoLabel: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  outHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  outTitle: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  latency: {
    color: GLASS.textMuted,
    fontSize: 11,
    fontFamily: 'monospace',
  },
  miniBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  consoleBox: {
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    padding: 12,
    minHeight: 240,
  },
  consoleText: {
    color: '#FFEAD2',
    fontFamily: 'monospace',
    fontSize: 11.5,
    lineHeight: 17,
  },
});
