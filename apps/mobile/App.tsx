import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomNav } from './src/components/BottomNav';
import { ToastBanner } from './src/components/GlassUI';
import { SettingsModal, SudoPromptModal } from './src/components/Modals';
import { TopBar } from './src/components/TopBar';
import { FilesScreen } from './src/screens/FilesScreen';
import { HardwareScreen } from './src/screens/HardwareScreen';
import { NetworkScreen } from './src/screens/NetworkScreen';
import { OverviewScreen } from './src/screens/OverviewScreen';
import { Ps4FilesView, Ps4Screen } from './src/screens/Ps4Screen';
import { ServicesScreen } from './src/screens/ServicesScreen';
import { TerminalScreen } from './src/screens/TerminalScreen';
import { TvControlScreen } from './src/screens/TvControlScreen';
import {
  checkNodeHealth,
  fetchPs4Status,
  fetchTvStatus,
  runAgentCommand,
} from './src/services/api';
import { buildS24Probe } from './src/services/localDevice';
import {
  getDefaultSettings,
  getSudoPassword,
  loadSettings,
  saveSudoPassword,
} from './src/services/storage';
import {
  getAllowedTabsForNode,
  NODES,
  SECTION_THEMES,
} from './src/theme/theme';
import {
  ActionResponse,
  AgentSettings,
  isEntertainmentNode,
  isServerNode,
  isTvNode,
  NodeId,
  NodeStatusSnapshot,
  ProbeResponse,
  Ps4StatusResponse,
  SystemResponse,
  TabKey,
  TvNodeId,
  TvStatusResponse,
} from './src/types/homelab';

interface HistorySeries {
  cpu: number[];
  mem: number[];
  net: number[];
  gpu: number[];
}

const EMPTY_HISTORY: HistorySeries = { cpu: [], mem: [], net: [], gpu: [] };

function pushPoint(arr: number[], value: number, maxLen = 20): number[] {
  const safe = Number.isFinite(value) ? value : 0;
  return [...arr, safe].slice(-maxLen);
}

function ps4ToSnapshot(ps4: Ps4StatusResponse): NodeStatusSnapshot {
  const st = (ps4.state || '').toLowerCase();
  const standby = st === 'standby';
  const online = Boolean(ps4.online || st === 'awake' || standby);
  const stateLabel =
    st === 'awake' ? 'Acordado' : standby ? 'Repouso' : online ? 'Online' : 'Offline';
  return {
    online,
    standby,
    stateLabel,
    latencyMs: ps4.pingMs != null ? Math.round(ps4.pingMs) : null,
    hostname: ps4.hostName || 'PS4-Diego',
  };
}

function tvToSnapshot(tv: TvStatusResponse, fallbackName: string): NodeStatusSnapshot {
  const ps = (tv.powerState || '').toLowerCase();
  const standby = ps === 'standby' || ps === 'sleep';
  const online = Boolean(tv.online || ps === 'on' || standby);
  const stateLabel =
    ps === 'on' || ps === 'active'
      ? 'Ligada'
      : standby
        ? 'Standby'
        : online
          ? 'Online'
          : 'Offline';
  return {
    online,
    standby,
    stateLabel,
    latencyMs: tv.pingMs != null ? Math.round(tv.pingMs) : null,
    hostname: tv.name || fallbackName,
  };
}

function HomeLabShell() {
  const insets = useSafeAreaInsets();
  const [settings, setSettings] = useState<AgentSettings>(getDefaultSettings);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [activeNode, setActiveNode] = useState<NodeId>('homelab');
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [networkInitialSubTab, setNetworkInitialSubTab] = useState<'lan' | 'ports' | undefined>(
    undefined
  );

  const [statuses, setStatuses] = useState<Record<NodeId, NodeStatusSnapshot>>({
    homelab: { online: false, latencyMs: null },
    mac: { online: false, latencyMs: null },
    rpi: { online: false, latencyMs: null },
    s24: { online: true, latencyMs: 0, hostname: 'Galaxy S24' },
    ps4: { online: false, latencyMs: null, stateLabel: 'Offline', hostname: 'PS4-Diego' },
    tv: { online: false, latencyMs: null, stateLabel: 'Offline', hostname: 'TV Quarto Diego' },
    'lg-tv': { online: false, latencyMs: null, stateLabel: 'Offline', hostname: 'LG webOS TV' },
  });

  const [probes, setProbes] = useState<Record<NodeId, ProbeResponse | null>>({
    homelab: null,
    mac: null,
    rpi: null,
    s24: null,
    ps4: null,
    tv: null,
    'lg-tv': null,
  });
  const [systems, setSystems] = useState<Record<NodeId, SystemResponse | null>>({
    homelab: null,
    mac: null,
    rpi: null,
    s24: null,
    ps4: null,
    tv: null,
    'lg-tv': null,
  });
  const [histories, setHistories] = useState<Record<NodeId, HistorySeries>>({
    homelab: EMPTY_HISTORY,
    mac: EMPTY_HISTORY,
    rpi: EMPTY_HISTORY,
    s24: EMPTY_HISTORY,
    ps4: EMPTY_HISTORY,
    tv: EMPTY_HISTORY,
    'lg-tv': EMPTY_HISTORY,
  });

  // Dedicated PS4 & Smart TV live status caches
  const [ps4Status, setPs4Status] = useState<Ps4StatusResponse | null>(null);
  const [tvStatuses, setTvStatuses] = useState<Record<TvNodeId, TvStatusResponse | null>>({
    tv: null,
    'lg-tv': null,
  });

  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Toast state
  const [toast, setToast] = useState<{ msg: string; kind: 'info' | 'success' | 'error' } | null>(
    null
  );
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (msg: string, kind: 'info' | 'success' | 'error' = 'info') => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
      setToast({ msg, kind });
      toastTimer.current = setTimeout(() => setToast(null), 3200);
    },
    []
  );

  // Sudo prompt state
  const [sudoRequest, setSudoRequest] = useState<{
    label: string;
    exec: (password: string) => Promise<ActionResponse>;
    resolve: () => void;
  } | null>(null);
  const [sudoLoading, setSudoLoading] = useState(false);

  useEffect(() => {
    loadSettings().then((loaded) => {
      setSettings(loaded);
      setSettingsLoaded(true);
    });
  }, []);

  const handleSelectNode = useCallback(
    (nextNode: NodeId) => {
      setActiveNode(nextNode);
      setOverviewError(null);
      const allowed = getAllowedTabsForNode(nextNode);
      if (!allowed.includes(activeTab)) {
        setActiveTab('overview');
      }
    },
    [activeTab]
  );

  const refreshAllStatuses = useCallback(async (cfg: AgentSettings) => {
    const [hl, mac, rpi, ps4Res, tvRes, lgTvRes] = await Promise.allSettled([
      checkNodeHealth('homelab', cfg, 4500),
      checkNodeHealth('mac', cfg, 4500),
      checkNodeHealth('rpi', cfg, 4500),
      fetchPs4Status(cfg),
      fetchTvStatus('tv', cfg),
      fetchTvStatus('lg-tv', cfg),
    ]);

    if (ps4Res.status === 'fulfilled' && ps4Res.value.ok !== false) {
      setPs4Status(ps4Res.value);
    }
    if (tvRes.status === 'fulfilled' && tvRes.value.ok !== false) {
      setTvStatuses((prev) => ({ ...prev, tv: tvRes.value }));
    }
    if (lgTvRes.status === 'fulfilled' && lgTvRes.value.ok !== false) {
      setTvStatuses((prev) => ({ ...prev, 'lg-tv': lgTvRes.value }));
    }

    setStatuses((prev) => ({
      ...prev,
      homelab:
        hl.status === 'fulfilled'
          ? {
              online: Boolean(hl.value.ok),
              latencyMs: hl.value.latencyMs ?? null,
              viaProxy: hl.value.viaProxy,
              hostname: hl.value.hostname,
            }
          : {
              online: false,
              latencyMs: null,
              lastError: hl.reason instanceof Error ? hl.reason.message : 'Offline',
            },
      mac:
        mac.status === 'fulfilled'
          ? {
              online: Boolean(mac.value.ok),
              latencyMs: mac.value.latencyMs ?? null,
              viaProxy: false,
              hostname: mac.value.hostname,
            }
          : {
              online: false,
              latencyMs: null,
              lastError: mac.reason instanceof Error ? mac.reason.message : 'Offline',
            },
      rpi:
        rpi.status === 'fulfilled'
          ? {
              online: Boolean(rpi.value.ok),
              latencyMs: rpi.value.latencyMs ?? null,
              viaProxy: rpi.value.viaProxy,
              hostname: rpi.value.hostname,
            }
          : {
              online: false,
              latencyMs: null,
              lastError: rpi.reason instanceof Error ? rpi.reason.message : 'Offline',
            },
      s24: { online: true, latencyMs: 0, hostname: 'Galaxy S24' },
      ps4:
        ps4Res.status === 'fulfilled' && ps4Res.value.ok !== false
          ? ps4ToSnapshot(ps4Res.value)
          : {
              online: false,
              latencyMs: null,
              stateLabel: 'Offline',
              hostname: 'PS4-Diego',
              lastError: ps4Res.status === 'rejected'
                ? (ps4Res.reason instanceof Error ? ps4Res.reason.message : 'Offline')
                : ps4Res.value.error,
            },
      tv:
        tvRes.status === 'fulfilled' && tvRes.value.ok !== false
          ? tvToSnapshot(tvRes.value, 'TV Quarto Diego')
          : {
              online: false,
              latencyMs: null,
              stateLabel: 'Offline',
              hostname: 'TV Quarto Diego',
              lastError: tvRes.status === 'rejected'
                ? (tvRes.reason instanceof Error ? tvRes.reason.message : 'Offline')
                : tvRes.value.error,
            },
      'lg-tv':
        lgTvRes.status === 'fulfilled' && lgTvRes.value.ok !== false
          ? tvToSnapshot(lgTvRes.value, 'LG webOS TV')
          : {
              online: false,
              latencyMs: null,
              stateLabel: 'Offline',
              hostname: 'LG webOS TV',
              lastError: lgTvRes.status === 'rejected'
                ? (lgTvRes.reason instanceof Error ? lgTvRes.reason.message : 'Offline')
                : lgTvRes.value.error,
            },
    }));
  }, []);

  const refreshActiveOverview = useCallback(
    async (targetNode: NodeId, cfg: AgentSettings, silent = false) => {
      if (!silent) setOverviewLoading(true);
      setOverviewError(null);
      try {
        if (targetNode === 's24') {
          const p = await buildS24Probe();
          setProbes((prev) => ({ ...prev, s24: p }));
          const m = p.metrics;
          const memPct =
            m.memTotalMB && m.memUsedMB != null ? (m.memUsedMB / m.memTotalMB) * 100 : 0;
          setHistories((prev) => ({
            ...prev,
            s24: {
              cpu: pushPoint(prev.s24.cpu, m.cpuPercent ?? 0),
              mem: pushPoint(prev.s24.mem, memPct),
              gpu: pushPoint(prev.s24.gpu, Math.max(0, m.batteryLevel ?? 0)),
              net: pushPoint(prev.s24.net, m.tailscaleIP ? 100 : 15),
            },
          }));
          return;
        }

        if (targetNode === 'ps4') {
          const data = await fetchPs4Status(cfg);
          if (data.ok === false) {
            throw new Error(data.error || 'Falha ao consultar PS4 via Raspberry Pi');
          }
          setPs4Status(data);
          setStatuses((prev) => ({ ...prev, ps4: ps4ToSnapshot(data) }));
          return;
        }

        if (isTvNode(targetNode)) {
          const data = await fetchTvStatus(targetNode, cfg);
          if (data.ok === false) {
            throw new Error(data.error || 'Falha ao consultar Smart TV via Raspberry Pi');
          }
          setTvStatuses((prev) => ({ ...prev, [targetNode]: data }));
          setStatuses((prev) => ({
            ...prev,
            [targetNode]: tvToSnapshot(data, NODES[targetNode].name),
          }));
          return;
        }

        if (!isServerNode(targetNode)) return;

        const [probeRes, sysRes] = await Promise.all([
          runAgentCommand<ProbeResponse>(targetNode, 'probe', {}, cfg, 15_000),
          runAgentCommand<SystemResponse>(targetNode, 'system', {}, cfg, 20_000).catch(
            () => null
          ),
        ]);

        const p: ProbeResponse = {
          ...probeRes.data,
          viaProxy: probeRes.viaProxy,
          latencyMs: probeRes.latencyMs,
        };
        setProbes((prev) => ({ ...prev, [targetNode]: p }));
        if (sysRes) {
          setSystems((prev) => ({ ...prev, [targetNode]: sysRes.data }));
        }
        setStatuses((prev) => ({
          ...prev,
          [targetNode]: {
            online: true,
            latencyMs: probeRes.latencyMs,
            viaProxy: probeRes.viaProxy,
            hostname: p.hostname,
          },
        }));

        const m = p.metrics || {};
        const memPct =
          m.memTotalMB && m.memUsedMB != null ? (m.memUsedMB / m.memTotalMB) * 100 : 0;
        setHistories((prev) => ({
          ...prev,
          [targetNode]: {
            cpu: pushPoint(prev[targetNode].cpu, m.cpuPercent ?? 0),
            mem: pushPoint(prev[targetNode].mem, memPct),
            gpu: pushPoint(prev[targetNode].gpu, m.gpu?.util ?? 0),
            net: pushPoint(prev[targetNode].net, (m.rxKbps ?? 0) + (m.txKbps ?? 0)),
          },
        }));
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Não foi possível conectar ao agente';
        setOverviewError(msg);
        if (targetNode !== 's24') {
          setStatuses((prev) => ({
            ...prev,
            [targetNode]: {
              online: false,
              latencyMs: null,
              stateLabel: isEntertainmentNode(targetNode) ? 'Offline' : undefined,
              lastError: msg,
            },
          }));
        }
      } finally {
        if (!silent) setOverviewLoading(false);
      }
    },
    []
  );

  // Initial load & node switch
  useEffect(() => {
    if (!settingsLoaded) return;
    refreshAllStatuses(settings);
    refreshActiveOverview(activeNode, settings, false);
  }, [settingsLoaded, settings, activeNode, refreshAllStatuses, refreshActiveOverview]);

  // Live polling while on Overview tab (6s for servers/s24, 10s for PS4/TVs via RPi)
  useEffect(() => {
    if (!settingsLoaded || activeTab !== 'overview') return;
    const intervalMs = isEntertainmentNode(activeNode) ? 10_000 : 6_000;
    const id = setInterval(() => {
      refreshActiveOverview(activeNode, settings, true);
    }, intervalMs);
    return () => clearInterval(id);
  }, [settingsLoaded, activeTab, activeNode, settings, refreshActiveOverview]);

  const runWithSudo = useCallback(
    async (
      label: string,
      exec: (password: string) => Promise<ActionResponse>
    ): Promise<void> => {
      const saved = await getSudoPassword(activeNode);
      try {
        const res = await exec(saved);
        if (res && res.auth === false) {
          await new Promise<void>((resolve) => {
            setSudoRequest({ label, exec, resolve });
          });
          return;
        }
        if (res && res.ok === false) {
          showToast(`${label}: ${res.output || res.error || 'falhou'}`, 'error');
        } else {
          showToast(
            res?.output ? `${label}: ${res.output}` : `${label}: concluído`,
            'success'
          );
        }
      } catch (e) {
        showToast(`${label}: ${e instanceof Error ? e.message : 'erro'}`, 'error');
      }
    },
    [activeNode, showToast]
  );

  const handleSudoSubmit = async (password: string, remember: boolean) => {
    if (!sudoRequest) return;
    setSudoLoading(true);
    try {
      const res = await sudoRequest.exec(password);
      if (res && res.auth === false) {
        showToast('Senha sudo incorreta', 'error');
        return;
      }
      if (remember) {
        await saveSudoPassword(activeNode, password);
      }
      if (res && res.ok === false) {
        showToast(`${sudoRequest.label}: ${res.output || res.error || 'falhou'}`, 'error');
      } else {
        showToast(
          res?.output
            ? `${sudoRequest.label}: ${res.output}`
            : `${sudoRequest.label}: concluído`,
          'success'
        );
      }
      const done = sudoRequest.resolve;
      setSudoRequest(null);
      done();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Erro sudo', 'error');
    } finally {
      setSudoLoading(false);
    }
  };

  const handleTopRefresh = () => {
    refreshAllStatuses(settings);
    refreshActiveOverview(activeNode, settings, false);
    setRefreshTick((t) => t + 1);
  };

  const baseTheme = SECTION_THEMES[activeTab];
  const nodeMeta = NODES[activeNode];
  const activeGradient =
    activeTab === 'overview' && nodeMeta.gradient ? nodeMeta.gradient : baseTheme.gradient;
  const activeAccent =
    activeTab === 'overview' && nodeMeta.accent ? nodeMeta.accent : baseTheme.accent;

  return (
    <LinearGradient
      colors={activeGradient}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={[styles.root, { paddingTop: insets.top }]}
    >
      <StatusBar style="light" />

      <TopBar
        activeNode={activeNode}
        onSelectNode={handleSelectNode}
        statuses={statuses}
        accent={activeAccent}
        onOpenSettings={() => setSettingsOpen(true)}
        onRefresh={handleTopRefresh}
        refreshing={overviewLoading}
      />

      <View style={styles.body}>
        {activeTab === 'overview' ? (
          activeNode === 'ps4' ? (
            <Ps4Screen
              settings={settings}
              status={ps4Status}
              loading={overviewLoading}
              error={overviewError}
              onRefresh={() => {
                refreshAllStatuses(settings);
                refreshActiveOverview('ps4', settings, false);
              }}
              onToast={showToast}
            />
          ) : isTvNode(activeNode) ? (
            <TvControlScreen
              node={activeNode}
              settings={settings}
              status={tvStatuses[activeNode]}
              loading={overviewLoading}
              error={overviewError}
              onRefresh={() => {
                refreshAllStatuses(settings);
                refreshActiveOverview(activeNode, settings, false);
              }}
              onToast={showToast}
            />
          ) : (
            <OverviewScreen
              node={activeNode}
              settings={settings}
              probe={probes[activeNode]}
              system={systems[activeNode]}
              history={histories[activeNode]}
              statuses={statuses}
              loading={overviewLoading}
              error={overviewError}
              onRefresh={() => {
                refreshAllStatuses(settings);
                refreshActiveOverview(activeNode, settings, false);
              }}
              onOpenLanDevices={() => {
                setNetworkInitialSubTab('lan');
                setActiveTab('network');
              }}
              onToast={showToast}
              runWithSudo={runWithSudo}
            />
          )
        ) : null}

        {activeTab === 'services' ? (
          <ServicesScreen
            key={`svc-${activeNode}-${refreshTick}`}
            node={activeNode}
            settings={settings}
            onToast={showToast}
            runWithSudo={runWithSudo}
          />
        ) : null}

        {activeTab === 'network' ? (
          <NetworkScreen
            key={`net-${activeNode}-${refreshTick}-${networkInitialSubTab || 'default'}`}
            node={activeNode}
            settings={settings}
            initialSubTab={networkInitialSubTab}
            onConsumeInitialSubTab={() => setNetworkInitialSubTab(undefined)}
            onRefreshAllStatuses={() => refreshAllStatuses(settings)}
            onToast={showToast}
            runWithSudo={runWithSudo}
          />
        ) : null}

        {activeTab === 'hardware' ? (
          <HardwareScreen
            key={`hw-${activeNode}-${refreshTick}`}
            node={activeNode}
            settings={settings}
            onToast={showToast}
            runWithSudo={runWithSudo}
          />
        ) : null}

        {activeTab === 'files' ? (
          activeNode === 'ps4' ? (
            <Ps4FilesView
              key={`ps4-files-${refreshTick}`}
              settings={settings}
              ip={ps4Status?.ip}
              onToast={showToast}
            />
          ) : (
            <FilesScreen
              key={`files-${activeNode}-${refreshTick}`}
              node={activeNode}
              settings={settings}
              onToast={showToast}
              runWithSudo={runWithSudo}
            />
          )
        ) : null}

        {activeTab === 'terminal' ? (
          <TerminalScreen
            node={activeNode}
            settings={settings}
            onToast={showToast}
            runWithSudo={runWithSudo}
          />
        ) : null}
      </View>

      <ToastBanner message={toast?.msg ?? null} kind={toast?.kind} />

      <BottomNav
        activeNode={activeNode}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        bottomInset={insets.bottom}
      />

      <SettingsModal
        visible={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSaved={(updated) => setSettings(updated)}
        onToast={showToast}
      />

      <SudoPromptModal
        visible={Boolean(sudoRequest)}
        title={sudoRequest ? `Sudo: ${sudoRequest.label}` : undefined}
        loading={sudoLoading}
        onCancel={() => {
          const done = sudoRequest?.resolve;
          setSudoRequest(null);
          done?.();
        }}
        onSubmit={handleSudoSubmit}
      />
    </LinearGradient>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <HomeLabShell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  body: {
    flex: 1,
  },
});
