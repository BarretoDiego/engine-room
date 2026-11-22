import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import {
  ActionButton,
  Badge,
  ErrorBanner,
  GlassCard,
  MONO_FONT,
  SectionTitle,
  StatusDot,
} from '../components/GlassUI';
import { runTvAction } from '../services/api';
import { ENTERTAINMENT_DEFAULTS, GLASS, NODES } from '../theme/theme';
import {
  AgentSettings,
  TvActionKind,
  TvAppItem,
  TvInputItem,
  TvNodeId,
  TvStatusResponse,
} from '../types/homelab';

interface TvControlScreenProps {
  node: TvNodeId;
  settings: AgentSettings;
  status: TvStatusResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

const DEFAULT_APPS: TvAppItem[] = [
  { id: 'youtube', name: 'YouTube', icon: 'youtube' },
  { id: 'netflix', name: 'Netflix', icon: 'netflix' },
  { id: 'prime', name: 'Prime Video', icon: 'prime' },
  { id: 'disney', name: 'Disney+', icon: 'disney' },
  { id: 'spotify', name: 'Spotify', icon: 'spotify' },
  { id: 'globoplay', name: 'Globoplay', icon: 'globoplay' },
  { id: 'twitch', name: 'Twitch', icon: 'twitch' },
  { id: 'browser', name: 'Navegador', icon: 'globe' },
];

const DEFAULT_INPUTS: TvInputItem[] = [
  { id: 'HDMI_1', name: 'HDMI 1' },
  { id: 'HDMI_2', name: 'HDMI 2' },
  { id: 'HDMI_3', name: 'HDMI 3' },
];

function resolveAppVisual(app: TvAppItem): {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
} {
  const id = app.id.toLowerCase();
  if (id.includes('youtube')) return { icon: 'logo-youtube', color: '#FF4E4E' };
  if (id.includes('netflix')) return { icon: 'film-outline', color: '#F43F5E' };
  if (id.includes('prime')) return { icon: 'play-circle-outline', color: '#38BDF8' };
  if (id.includes('disney')) return { icon: 'sparkles-outline', color: '#60A5FA' };
  if (id.includes('spotify')) return { icon: 'musical-notes-outline', color: '#4ADE80' };
  if (id.includes('globo')) return { icon: 'play-outline', color: '#FB7185' };
  if (id.includes('twitch')) return { icon: 'logo-twitch', color: '#C084FC' };
  return { icon: 'globe-outline', color: '#7DD3FC' };
}

function powerStateMeta(powerState?: string, online?: boolean): { label: string; color: string } {
  const ps = (powerState || '').toLowerCase();
  if (ps === 'on' || ps === 'active') return { label: 'Ligada', color: GLASS.success };
  if (ps === 'standby' || ps === 'sleep') return { label: 'Standby', color: GLASS.warning };
  if (online) return { label: 'Online', color: GLASS.success };
  return { label: 'Offline', color: GLASS.danger };
}

function pulseTactile() {
  try {
    Vibration.vibrate(18);
  } catch {
    // ignore on unsupported environments
  }
}

export function TvControlScreen({
  node,
  settings,
  status,
  loading,
  error,
  onRefresh,
  onToast,
}: TvControlScreenProps) {
  const meta = NODES[node];
  const defaults = ENTERTAINMENT_DEFAULTS[node];
  const accent = meta.accent || '#38BDF8';

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);
  const [needsPairingBanner, setNeedsPairingBanner] = useState(false);

  // Reset pairing banner cleanly when switching between TVs
  const [prevNode, setPrevNode] = useState(node);
  if (prevNode !== node) {
    setPrevNode(node);
    setNeedsPairingBanner(false);
    setBusyKey(null);
    setPairing(false);
  }

  const ip = status?.ip || defaults.ip;
  const mac = status?.mac || defaults.mac;
  const brand = (status?.brand === 'lg' || status?.brand === 'samsung'
    ? status.brand
    : defaults.brand) as 'samsung' | 'lg';
  const psInfo = powerStateMeta(status?.powerState, status?.online);

  const apps = useMemo(
    () => (status?.apps && status.apps.length > 0 ? status.apps : DEFAULT_APPS),
    [status]
  );
  const inputs = useMemo(
    () => (status?.inputs && status.inputs.length > 0 ? status.inputs : DEFAULT_INPUTS),
    [status]
  );

  const copyText = async (label: string, value: string) => {
    await Clipboard.setStringAsync(value);
    pulseTactile();
    onToast(`${label} copiado: ${value}`, 'success');
  };

  const sendAction = async (
    keyTag: string,
    params: {
      action: TvActionKind;
      key?: string;
      appId?: string;
      inputId?: string;
      message?: string;
    },
    successLabel?: string
  ) => {
    pulseTactile();
    setBusyKey(keyTag);
    try {
      const res = await runTvAction(
        {
          deviceId: node,
          ip,
          brand,
          mac,
          ...params,
        },
        settings
      );
      if (res.needsPairing) {
        setNeedsPairingBanner(true);
        onToast(
          res.error || 'TV não pareada. Toque em "Parear TV" e aceite na tela da TV.',
          'error'
        );
        return;
      }
      if (!res.ok) {
        onToast(res.error || 'Falha ao enviar comando para a TV', 'error');
        return;
      }
      setNeedsPairingBanner(false);
      if (successLabel || res.message) {
        onToast(res.message || successLabel || 'Comando enviado', 'success');
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro ao comunicar com a TV via RPi', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePair = async () => {
    pulseTactile();
    setPairing(true);
    onToast('Aceite o aviso "Permitir" na tela da TV agora...', 'info');
    try {
      const res = await runTvAction(
        {
          deviceId: node,
          ip,
          brand,
          mac,
          action: 'pair',
          timeout: 25,
        },
        settings
      );
      if (res.ok || res.paired) {
        setNeedsPairingBanner(false);
        onToast(res.message || 'TV pareada com sucesso!', 'success');
        onRefresh();
      } else {
        onToast(
          res.error || 'Pareamento não confirmado. Verifique se a TV está ligada e aceite o aviso.',
          'error'
        );
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Erro no pareamento da TV', 'error');
    } finally {
      setPairing(false);
    }
  };

  const handlePowerOff = () => {
    pulseTactile();
    Alert.alert(
      `Desligar ${status?.name || meta.name}?`,
      'Enviar comando para desligar a TV agora?',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Desligar',
          style: 'destructive',
          onPress: async () => {
            await sendAction('power-off', { action: 'power-off' }, 'Comando Desligar enviado');
            setTimeout(() => onRefresh(), 1800);
          },
        },
      ]
    );
  };

  const handleWake = async () => {
    await sendAction('wake', { action: 'wake' }, 'Wake-on-LAN enviado para a TV');
    setTimeout(() => onRefresh(), 2500);
  };

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={accent} />
      }
    >
      {error ? <ErrorBanner message={error} onRetry={onRefresh} /> : null}

      {/* Pairing required alert banner */}
      {needsPairingBanner ? (
        <View style={styles.pairBanner}>
          <Ionicons name="shield-half-outline" size={20} color={GLASS.warning} />
          <View style={{ flex: 1 }}>
            <Text style={styles.pairBannerTitle}>Pareamento necessário</Text>
            <Text style={styles.pairBannerText}>
              Toque em &quot;Parear TV&quot; e clique em Permitir / Aceitar no aviso exibido na tela da TV.
            </Text>
          </View>
          <ActionButton
            label="Parear"
            icon="link-outline"
            color={GLASS.warning}
            compact
            busy={pairing}
            onPress={handlePair}
          />
        </View>
      ) : null}

      {/* Status Card */}
      <GlassCard strong style={styles.statusCard}>
        <View style={styles.heroTop}>
          <View style={[styles.heroIconWrap, { backgroundColor: `${accent}24` }]}>
            <Ionicons name="tv-outline" size={25} color={accent} />
          </View>
          <View style={{ flex: 1 }}>
            <View style={styles.rowGapWrap}>
              <Text style={styles.heroTitle} numberOfLines={1}>
                {status?.name || meta.name}
              </Text>
              <Badge label={psInfo.label} color={psInfo.color} />
            </View>
            <Text style={styles.heroSub} numberOfLines={1}>
              {[
                status?.model || (brand === 'samsung' ? 'QN55Q60CAGXZD' : 'LGwebOSTV'),
                status?.os || (brand === 'samsung' ? 'Tizen' : 'webOS'),
                status?.resolution || null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
          <StatusDot color={psInfo.color} size={11} pulse={psInfo.label === 'Ligada'} />
        </View>

        <View style={styles.statusChipsRow}>
          <Badge
            label={status?.paired ? 'Pareada' : 'Não pareada'}
            color={status?.paired ? GLASS.success : GLASS.warning}
          />
          {status?.pingMs != null ? (
            <Badge label={`${status.pingMs.toFixed(1)} ms`} color={accent} />
          ) : null}
          {status?.volume != null ? (
            <Badge
              label={status.muted ? `Vol ${status.volume} (Mudo)` : `Vol ${status.volume}`}
              color={GLASS.info}
            />
          ) : null}
          {status?.currentApp ? (
            <Badge label={status.currentApp} color="#C4B5FD" />
          ) : null}
        </View>

        <View style={styles.metaRow}>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => copyText('IP da TV', ip)}
            style={styles.metaPill}
          >
            <Text style={styles.metaPillLabel}>IP</Text>
            <Text style={styles.metaPillValue}>{ip}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => copyText('MAC da TV', mac)}
            style={styles.metaPill}
          >
            <Text style={styles.metaPillLabel}>MAC</Text>
            <Text style={styles.metaPillValue}>{mac}</Text>
          </TouchableOpacity>
        </View>

        {/* Highlighted Pair Button */}
        <TouchableOpacity
          activeOpacity={0.8}
          disabled={pairing}
          onPress={handlePair}
          style={[
            styles.pairBtn,
            {
              backgroundColor: status?.paired ? `${accent}1A` : 'rgba(251, 191, 36, 0.20)',
              borderColor: status?.paired ? `${accent}55` : 'rgba(251, 191, 36, 0.65)',
            },
          ]}
        >
          {pairing ? (
            <ActivityIndicator size="small" color={status?.paired ? accent : GLASS.warning} />
          ) : (
            <Ionicons
              name={status?.paired ? 'checkmark-done-outline' : 'link-outline'}
              size={18}
              color={status?.paired ? accent : GLASS.warning}
            />
          )}
          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.pairBtnTitle,
                { color: status?.paired ? accent : GLASS.warning },
              ]}
            >
              {pairing
                ? 'Aguardando confirmação na TV...'
                : status?.paired
                  ? 'Re-parear TV'
                  : 'Parear TV'}
            </Text>
            <Text style={styles.pairBtnSub}>
              {pairing
                ? 'Clique em "Permitir" no aviso que apareceu na tela da TV'
                : status?.paired
                  ? 'Token salvo no Raspberry Pi · funciona no Wi-Fi e 5G'
                  : 'Toque aqui e clique em "Permitir" na tela da TV'}
            </Text>
          </View>
        </TouchableOpacity>
      </GlassCard>

      {/* Energia */}
      <SectionTitle title="Energia" accent={accent} />
      <View style={styles.powerRow}>
        <View style={{ flex: 1 }}>
          <ActionButton
            label="Ligar (WoL)"
            icon="power"
            color={GLASS.success}
            busy={busyKey === 'wake'}
            onPress={handleWake}
          />
        </View>
        <View style={{ flex: 1 }}>
          <ActionButton
            label="Desligar"
            icon="power-outline"
            color={GLASS.danger}
            busy={busyKey === 'power-off'}
            onPress={handlePowerOff}
          />
        </View>
      </View>

      {/* Controle Remoto */}
      <SectionTitle title="Controle Remoto" accent={accent} />
      <GlassCard strong style={styles.remoteCard}>
        {/* D-Pad */}
        <View style={styles.dpadWrap}>
          <View style={styles.dpadRing}>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => sendAction('UP', { action: 'key', key: 'UP' })}
              style={[styles.dpadDirBtn, styles.dpadTop]}
            >
              <Ionicons name="chevron-up" size={26} color="#FFFFFF" />
            </TouchableOpacity>

            <View style={styles.dpadMiddle}>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => sendAction('LEFT', { action: 'key', key: 'LEFT' })}
                style={styles.dpadDirBtn}
              >
                <Ionicons name="chevron-back" size={26} color="#FFFFFF" />
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.72}
                onPress={() => sendAction('OK', { action: 'key', key: 'OK' })}
                style={[
                  styles.dpadOkBtn,
                  { backgroundColor: `${accent}30`, borderColor: `${accent}AA` },
                ]}
              >
                {busyKey === 'OK' ? (
                  <ActivityIndicator size="small" color={accent} />
                ) : (
                  <Text style={[styles.dpadOkText, { color: accent }]}>OK</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => sendAction('RIGHT', { action: 'key', key: 'RIGHT' })}
                style={styles.dpadDirBtn}
              >
                <Ionicons name="chevron-forward" size={26} color="#FFFFFF" />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => sendAction('DOWN', { action: 'key', key: 'DOWN' })}
              style={[styles.dpadDirBtn, styles.dpadBottom]}
            >
              <Ionicons name="chevron-down" size={26} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Auxiliary Navigation Row: Voltar, Home, Source */}
        <View style={styles.auxRow}>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => sendAction('BACK', { action: 'key', key: 'BACK' })}
            style={styles.auxBtn}
          >
            <Ionicons name="arrow-back" size={18} color="#FFFFFF" />
            <Text style={styles.auxLabel}>Voltar</Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => sendAction('HOME', { action: 'key', key: 'HOME' })}
            style={[styles.auxBtn, { borderColor: `${accent}55` }]}
          >
            <Ionicons name="home-outline" size={18} color={accent} />
            <Text style={[styles.auxLabel, { color: accent }]}>Home</Text>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => sendAction('SOURCE', { action: 'key', key: 'SOURCE' })}
            style={styles.auxBtn}
          >
            <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />
            <Text style={styles.auxLabel}>Source</Text>
          </TouchableOpacity>
        </View>

        {/* Volume Bar */}
        <View style={styles.controlCluster}>
          <Text style={styles.clusterLabel}>VOLUME</Text>
          <View style={styles.volRow}>
            <TouchableOpacity
              activeOpacity={0.72}
              onPress={() => sendAction('vol-down', { action: 'volume-down' })}
              style={styles.volBtn}
            >
              <Ionicons name="volume-low-outline" size={20} color="#FFFFFF" />
              <Text style={styles.volBtnText}>Vol -</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.72}
              onPress={() => sendAction('mute', { action: 'mute' })}
              style={[styles.volBtn, styles.muteBtn]}
            >
              <Ionicons name="volume-mute-outline" size={20} color={GLASS.warning} />
              <Text style={[styles.volBtnText, { color: GLASS.warning }]}>Mute</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.72}
              onPress={() => sendAction('vol-up', { action: 'volume-up' })}
              style={styles.volBtn}
            >
              <Ionicons name="volume-high-outline" size={20} color="#FFFFFF" />
              <Text style={styles.volBtnText}>Vol +</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Media & Channel Row */}
        <View style={styles.splitClusters}>
          <View style={[styles.controlCluster, { flex: 1 }]}>
            <Text style={styles.clusterLabel}>MÍDIA</Text>
            <View style={styles.pairBtnsRow}>
              <TouchableOpacity
                activeOpacity={0.72}
                onPress={() => sendAction('PLAY', { action: 'key', key: 'PLAY' })}
                style={styles.smallRemoteBtn}
              >
                <Ionicons name="play" size={17} color={GLASS.success} />
                <Text style={styles.smallRemoteText}>Play</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.72}
                onPress={() => sendAction('PAUSE', { action: 'key', key: 'PAUSE' })}
                style={styles.smallRemoteBtn}
              >
                <Ionicons name="pause" size={17} color={GLASS.info} />
                <Text style={styles.smallRemoteText}>Pause</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={[styles.controlCluster, { flex: 1 }]}>
            <Text style={styles.clusterLabel}>CANAL</Text>
            <View style={styles.pairBtnsRow}>
              <TouchableOpacity
                activeOpacity={0.72}
                onPress={() => sendAction('CHDOWN', { action: 'key', key: 'CHDOWN' })}
                style={styles.smallRemoteBtn}
              >
                <Ionicons name="chevron-down" size={17} color="#FFFFFF" />
                <Text style={styles.smallRemoteText}>CH -</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.72}
                onPress={() => sendAction('CHUP', { action: 'key', key: 'CHUP' })}
                style={styles.smallRemoteBtn}
              >
                <Ionicons name="chevron-up" size={17} color="#FFFFFF" />
                <Text style={styles.smallRemoteText}>CH +</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </GlassCard>

      {/* Entradas HDMI */}
      <SectionTitle title="Entradas HDMI" accent={accent} />
      <View style={styles.inputsRow}>
        {inputs.map((inp) => {
          const isBusy = busyKey === `input:${inp.id}`;
          return (
            <TouchableOpacity
              key={inp.id}
              activeOpacity={0.78}
              disabled={isBusy}
              onPress={() =>
                sendAction(
                  `input:${inp.id}`,
                  { action: 'set-input', inputId: inp.id },
                  `Entrada: ${inp.name}`
                )
              }
              style={styles.inputChip}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color={accent} />
              ) : (
                <Ionicons name="hardware-chip-outline" size={16} color={accent} />
              )}
              <Text style={styles.inputChipText} numberOfLines={1}>
                {inp.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Apps Grid */}
      <SectionTitle title="Aplicativos" accent={accent} />
      <View style={styles.appsGrid}>
        {apps.map((app) => {
          const vis = resolveAppVisual(app);
          const isBusy = busyKey === `app:${app.id}`;
          return (
            <TouchableOpacity
              key={app.id}
              activeOpacity={0.78}
              disabled={isBusy}
              onPress={() =>
                sendAction(
                  `app:${app.id}`,
                  { action: 'launch-app', appId: app.id },
                  `Abrindo ${app.name}...`
                )
              }
              style={[styles.appTile, { borderColor: `${vis.color}40` }]}
            >
              <View style={[styles.appIconWrap, { backgroundColor: `${vis.color}22` }]}>
                {isBusy ? (
                  <ActivityIndicator size="small" color={vis.color} />
                ) : (
                  <Ionicons name={vis.icon} size={22} color={vis.color} />
                )}
              </View>
              <Text style={styles.appName} numberOfLines={1}>
                {app.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 112,
    gap: 10,
  },
  pairBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(251, 191, 36, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.55)',
    borderRadius: 16,
    padding: 12,
  },
  pairBannerTitle: {
    color: '#FDE68A',
    fontSize: 13,
    fontWeight: '800',
  },
  pairBannerText: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 11.5,
    marginTop: 2,
    lineHeight: 16,
  },
  statusCard: {
    gap: 12,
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
  rowGapWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 17.5,
    fontWeight: '800',
    flexShrink: 1,
  },
  heroSub: {
    color: GLASS.textSecondary,
    fontSize: 12,
    marginTop: 3,
  },
  statusChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    gap: 8,
  },
  metaPill: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.24)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  metaPillLabel: {
    color: GLASS.textMuted,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  metaPillValue: {
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    marginTop: 2,
  },
  pairBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  pairBtnTitle: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  pairBtnSub: {
    color: GLASS.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  powerRow: {
    flexDirection: 'row',
    gap: 10,
  },
  remoteCard: {
    gap: 16,
  },
  dpadWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  dpadRing: {
    width: 214,
    height: 214,
    borderRadius: 107,
    backgroundColor: 'rgba(0, 0, 0, 0.30)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
  },
  dpadMiddle: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dpadDirBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dpadTop: {},
  dpadBottom: {},
  dpadOkBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dpadOkText: {
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  auxRow: {
    flexDirection: 'row',
    gap: 8,
  },
  auxBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: 14,
    paddingVertical: 11,
  },
  auxLabel: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  controlCluster: {
    gap: 7,
  },
  clusterLabel: {
    color: GLASS.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.9,
    marginLeft: 2,
  },
  volRow: {
    flexDirection: 'row',
    gap: 8,
  },
  volBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: 14,
    paddingVertical: 12,
  },
  muteBtn: {
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
    borderColor: 'rgba(251, 191, 36, 0.36)',
  },
  volBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  splitClusters: {
    flexDirection: 'row',
    gap: 10,
  },
  pairBtnsRow: {
    flexDirection: 'row',
    gap: 7,
  },
  smallRemoteBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: 13,
    paddingVertical: 11,
  },
  smallRemoteText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  inputsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  inputChip: {
    flex: 1,
    minWidth: '30%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: GLASS.bg,
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 10,
  },
  inputChipText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  appsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  appTile: {
    width: '48.2%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: GLASS.bg,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
  },
  appIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appName: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    flex: 1,
  },
});
