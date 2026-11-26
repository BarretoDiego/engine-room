import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { checkNodeHealth, resetProxyHint } from '../services/api';
import {
  clearAllSudoPasswords,
  resetSettingsToDefaults,
  saveSettings,
} from '../services/storage';
import { GLASS } from '../theme/theme';
import { AgentSettings, LanDevice, LanDeviceInput, LanDeviceRole } from '../types/homelab';
import { ActionButton, StatusDot } from './GlassUI';

interface SettingsModalProps {
  visible: boolean;
  settings: AgentSettings;
  onClose: () => void;
  onSaved: (updated: AgentSettings) => void;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

export function SettingsModal({
  visible,
  settings,
  onClose,
  onSaved,
  onToast,
}: SettingsModalProps) {
  const [homelabUrl, setHomelabUrl] = useState(settings.homelabUrl);
  const [macUrl, setMacUrl] = useState(settings.macUrl);
  const [rpiUrl, setRpiUrl] = useState(settings.rpiUrl);
  const [token, setToken] = useState(settings.token);
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResults, setTestResults] = useState<{
    homelab?: string;
    homelabOk?: boolean;
    mac?: string;
    macOk?: boolean;
    rpi?: string;
    rpiOk?: boolean;
  } | null>(null);

  const [prevVisible, setPrevVisible] = useState(visible);
  if (prevVisible !== visible) {
    setPrevVisible(visible);
    if (visible) {
      setHomelabUrl(settings.homelabUrl);
      setMacUrl(settings.macUrl);
      setRpiUrl(settings.rpiUrl);
      setToken(settings.token);
      setTestResults(null);
    }
  }

  const handleSave = async () => {
    const updated = await saveSettings({ homelabUrl, macUrl, rpiUrl, token });
    resetProxyHint();
    onSaved(updated);
    onToast('Configurações salvas no SecureStore', 'success');
    onClose();
  };

  const handleTestAll = async () => {
    setTesting(true);
    const candidate: AgentSettings = {
      homelabUrl: homelabUrl.trim().replace(/\/+$/, ''),
      macUrl: macUrl.trim().replace(/\/+$/, ''),
      rpiUrl: rpiUrl.trim().replace(/\/+$/, ''),
      token: token.trim(),
    };
    resetProxyHint();
    const [hl, mac, rpi] = await Promise.allSettled([
      checkNodeHealth('homelab', candidate, 5000),
      checkNodeHealth('mac', candidate, 5000),
      checkNodeHealth('rpi', candidate, 5000),
    ]);
    setTestResults({
      homelabOk: hl.status === 'fulfilled' && hl.value.ok,
      homelab:
        hl.status === 'fulfilled'
          ? `${hl.value.hostname || 'homelab'} · ${hl.value.latencyMs}ms${hl.value.viaProxy ? ' (via Mac proxy)' : ' (direto)'}`
          : hl.reason instanceof Error
            ? hl.reason.message
            : 'Falhou',
      macOk: mac.status === 'fulfilled' && mac.value.ok,
      mac:
        mac.status === 'fulfilled'
          ? `${mac.value.hostname || 'Mac mini'} · ${mac.value.latencyMs}ms`
          : mac.reason instanceof Error
            ? mac.reason.message
            : 'Falhou',
      rpiOk: rpi.status === 'fulfilled' && rpi.value.ok,
      rpi:
        rpi.status === 'fulfilled'
          ? `${rpi.value.hostname || 'Raspberry Pi'} · ${rpi.value.latencyMs}ms${rpi.value.viaProxy ? ' (via Mac proxy)' : ' (direto)'}`
          : rpi.reason instanceof Error
            ? rpi.reason.message
            : 'Falhou',
    });
    setTesting(false);
  };

  const handleReset = async () => {
    const def = await resetSettingsToDefaults();
    setHomelabUrl(def.homelabUrl);
    setMacUrl(def.macUrl);
    setRpiUrl(def.rpiUrl);
    setToken(def.token);
    onSaved(def);
    onToast('Restaurado para valores padrão (.env.local)', 'info');
  };

  const handleClearSudo = async () => {
    await clearAllSudoPasswords();
    onToast('Senhas sudo removidas do cofre', 'success');
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Conexão Tailscale</Text>
              <Text style={styles.sub}>Endereços dos agentes (porta 7420) e Bearer Token</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 18 }}>
            <View style={styles.field}>
              <Text style={styles.label}>Home Lab (Ubuntu · Tailscale URL)</Text>
              <TextInput
                value={homelabUrl}
                onChangeText={setHomelabUrl}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="http://homelab.example.invalid:7420"
                placeholderTextColor={GLASS.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Mac mini (Apple M4 · Tailscale URL)</Text>
              <TextInput
                value={macUrl}
                onChangeText={setMacUrl}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="http://mac.example.invalid:7420"
                placeholderTextColor={GLASS.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Raspberry Pi (Tailscale URL)</Text>
              <TextInput
                value={rpiUrl}
                onChangeText={setRpiUrl}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="http://rpi.example.invalid:7420"
                placeholderTextColor={GLASS.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Bearer Token Compartilhado</Text>
              <View style={styles.tokenRow}>
                <TextInput
                  value={token}
                  onChangeText={setToken}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry={!showToken}
                  placeholder="Token do agente"
                  placeholderTextColor={GLASS.textMuted}
                  style={[styles.input, { flex: 1 }]}
                />
                <TouchableOpacity
                  onPress={() => setShowToken((s) => !s)}
                  style={styles.eyeBtn}
                >
                  <Ionicons
                    name={showToken ? 'eye-off-outline' : 'eye-outline'}
                    size={19}
                    color={GLASS.textSecondary}
                  />
                </TouchableOpacity>
              </View>
            </View>

            {testResults ? (
              <View style={styles.testCard}>
                <View style={styles.testRow}>
                  <StatusDot color={testResults.homelabOk ? GLASS.success : GLASS.danger} />
                  <Text style={styles.testLabel}>Home Lab:</Text>
                  <Text style={styles.testValue} numberOfLines={2}>
                    {testResults.homelab}
                  </Text>
                </View>
                <View style={styles.testRow}>
                  <StatusDot color={testResults.macOk ? GLASS.success : GLASS.danger} />
                  <Text style={styles.testLabel}>Mac mini:</Text>
                  <Text style={styles.testValue} numberOfLines={2}>
                    {testResults.mac}
                  </Text>
                </View>
                <View style={styles.testRow}>
                  <StatusDot color={testResults.rpiOk ? GLASS.success : GLASS.danger} />
                  <Text style={styles.testLabel}>Raspberry Pi:</Text>
                  <Text style={styles.testValue} numberOfLines={2}>
                    {testResults.rpi}
                  </Text>
                </View>
                <View style={styles.testRow}>
                  <StatusDot color={GLASS.success} />
                  <Text style={styles.testLabel}>Galaxy S24:</Text>
                  <Text style={styles.testValue}>Local (pronto)</Text>
                </View>
              </View>
            ) : null}

            <View style={styles.btnRow}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Testar Nós"
                  icon="pulse"
                  color="#5CE1FF"
                  busy={testing}
                  onPress={handleTestAll}
                />
              </View>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Salvar"
                  icon="checkmark-circle"
                  color={GLASS.success}
                  onPress={handleSave}
                />
              </View>
            </View>

            <View style={styles.btnRow}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Limpar Sudo"
                  icon="key-outline"
                  color={GLASS.warning}
                  compact
                  onPress={handleClearSudo}
                />
              </View>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Restaurar Padrão"
                  icon="refresh-outline"
                  color={GLASS.textSecondary}
                  compact
                  onPress={handleReset}
                />
              </View>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface SudoPromptModalProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
  loading?: boolean;
  onCancel: () => void;
  onSubmit: (password: string, remember: boolean) => void;
}

export function SudoPromptModal({
  visible,
  title = 'Autenticação Sudo Necessária',
  subtitle = 'Digite a senha do administrador para executar esta ação.',
  loading = false,
  onCancel,
  onSubmit,
}: SudoPromptModalProps) {
  const [pw, setPw] = useState('');
  const [remember, setRemember] = useState(true);

  const [prevVisible, setPrevVisible] = useState(visible);
  if (prevVisible !== visible) {
    setPrevVisible(visible);
    if (visible) setPw('');
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.centerBackdrop} onPress={onCancel}>
        <Pressable style={styles.dialog} onPress={() => {}}>
          <View style={styles.dialogIconRow}>
            <Ionicons name="shield-checkmark" size={22} color="#FFC98A" />
            <Text style={styles.dialogTitle}>{title}</Text>
          </View>
          <Text style={styles.dialogSub}>{subtitle}</Text>
          <TextInput
            value={pw}
            onChangeText={setPw}
            secureTextEntry
            autoFocus
            placeholder="Senha sudo"
            placeholderTextColor={GLASS.textMuted}
            style={[styles.input, { marginTop: 12 }]}
            onSubmitEditing={() => pw && onSubmit(pw, remember)}
          />
          <View style={styles.rememberRow}>
            <Text style={styles.rememberText}>Salvar no SecureStore do dispositivo</Text>
            <Switch
              value={remember}
              onValueChange={setRemember}
              trackColor={{ false: 'rgba(255,255,255,0.2)', true: 'rgba(92,225,255,0.45)' }}
              thumbColor={remember ? '#5CE1FF' : '#9CA3AF'}
            />
          </View>
          <View style={[styles.btnRow, { marginTop: 14 }]}>
            <View style={{ flex: 1 }}>
              <ActionButton
                label="Cancelar"
                color={GLASS.textSecondary}
                onPress={onCancel}
              />
            </View>
            <View style={{ flex: 1 }}>
              <ActionButton
                label="Confirmar"
                color="#FFC98A"
                busy={loading}
                disabled={!pw}
                onPress={() => onSubmit(pw, remember)}
              />
            </View>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

interface FileVaultUnlockModalProps {
  visible: boolean;
  deviceName?: string;
  loading?: boolean;
  onCancel: () => void;
  onSubmit: (password: string, username?: string) => void;
}

export function FileVaultUnlockModal({
  visible,
  deviceName = 'Mac mini',
  loading = false,
  onCancel,
  onSubmit,
}: FileVaultUnlockModalProps) {
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');

  const [prevVisible, setPrevVisible] = useState(visible);
  if (prevVisible !== visible) {
    setPrevVisible(visible);
    if (!visible) {
      setPassword('');
      setUsername('');
    }
  }

  const handleSubmit = () => {
    const pw = password;
    const user = username.trim() || undefined;
    if (!pw || loading) return;
    setPassword('');
    onSubmit(pw, user);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.centerBackdrop}
      >
        <Pressable style={styles.centerBackdropInner} onPress={onCancel}>
          <Pressable style={styles.dialog} onPress={() => {}}>
            <View style={styles.dialogIconRow}>
              <Ionicons name="lock-open" size={22} color={GLASS.warning} />
              <Text style={styles.dialogTitle}>Desbloquear FileVault</Text>
            </View>
            <Text style={styles.dialogSub}>
              Envia a senha via SSH pré-boot pelo Raspberry Pi para destravar o volume do{' '}
              {deviceName}. A senha nunca é salva no dispositivo nem no histórico.
            </Text>

            <View style={[styles.field, { marginTop: 12 }]}>
              <Text style={styles.label}>Senha do usuário macOS (FileVault)</Text>
              <TextInput
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                placeholder="Digite a senha do FileVault"
                placeholderTextColor={GLASS.textMuted}
                style={styles.input}
                onSubmitEditing={handleSubmit}
              />
            </View>

            <View style={[styles.field, { marginTop: 10 }]}>
              <Text style={styles.label}>Usuário (opcional)</Text>
              <TextInput
                value={username}
                onChangeText={setUsername}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="Padrão configurado no Raspberry Pi"
                placeholderTextColor={GLASS.textMuted}
                style={styles.input}
              />
            </View>

            <View style={[styles.btnRow, { marginTop: 16 }]}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Cancelar"
                  color={GLASS.textSecondary}
                  disabled={loading}
                  onPress={onCancel}
                />
              </View>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Desbloquear"
                  icon="lock-open-outline"
                  color={GLASS.warning}
                  busy={loading}
                  disabled={!password}
                  onPress={handleSubmit}
                />
              </View>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const LAN_ROLE_OPTIONS: { key: LanDeviceRole; label: string }[] = [
  { key: 'server', label: 'Server' },
  { key: 'workstation', label: 'Workstation' },
  { key: 'bridge', label: 'Bridge' },
  { key: 'gateway', label: 'Gateway' },
  { key: 'ap', label: 'AP' },
  { key: 'mobile', label: 'Mobile' },
  { key: 'tv', label: 'TV' },
  { key: 'other', label: 'Outro' },
];

interface LanDeviceFormModalProps {
  visible: boolean;
  initial?: LanDevice | null;
  saving?: boolean;
  onClose: () => void;
  onSave: (device: LanDeviceInput) => void;
}

export function LanDeviceFormModal({
  visible,
  initial,
  saving = false,
  onClose,
  onSave,
}: LanDeviceFormModalProps) {
  const [name, setName] = useState('');
  const [mac, setMac] = useState('');
  const [ip, setIp] = useState('');
  const [role, setRole] = useState<LanDeviceRole>('workstation');
  const [wolCapable, setWolCapable] = useState(true);

  const [prevOpenKey, setPrevOpenKey] = useState<string>('');
  const openKey = visible ? `open:${initial?.id || initial?.mac || 'new'}` : 'closed';
  if (prevOpenKey !== openKey) {
    setPrevOpenKey(openKey);
    if (visible) {
      setName(initial?.name || '');
      setMac(initial?.mac || '');
      setIp(initial?.ip || '');
      setRole(initial?.role || 'workstation');
      setWolCapable(initial?.wolCapable ?? true);
    }
  }

  const canSubmit = name.trim().length > 0 && mac.trim().length >= 11;

  const handleSave = () => {
    if (!canSubmit || saving) return;
    onSave({
      ...(initial?.id ? { id: initial.id } : {}),
      name: name.trim(),
      mac: mac.trim().toLowerCase(),
      ...(ip.trim() ? { ip: ip.trim() } : {}),
      role,
      wolCapable,
      ...(initial?.managedHost ? { managedHost: initial.managedHost } : {}),
      ...(initial?.altIps?.length ? { altIps: initial.altIps } : {}),
      ...(initial?.altMacs?.length ? { altMacs: initial.altMacs } : {}),
    });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>
                {initial ? 'Editar Dispositivo LAN' : 'Novo Dispositivo LAN'}
              </Text>
              <Text style={styles.sub}>
                Salvo no registro persistente do Raspberry Pi para WoL e monitoramento
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 18 }}>
            <View style={styles.field}>
              <Text style={styles.label}>Apelido / Nome *</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Ex.: PC Escritório, Apple TV, NAS"
                placeholderTextColor={GLASS.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Endereço MAC *</Text>
              <TextInput
                value={mac}
                onChangeText={setMac}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="aa:bb:cc:dd:ee:ff"
                placeholderTextColor={GLASS.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>IP na LAN (opcional)</Text>
              <TextInput
                value={ip}
                onChangeText={setIp}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="numbers-and-punctuation"
                placeholder="192.168.1.x"
                placeholderTextColor={GLASS.textMuted}
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Papel do Dispositivo</Text>
              <View style={styles.roleWrap}>
                {LAN_ROLE_OPTIONS.map((opt) => {
                  const active = role === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      onPress={() => setRole(opt.key)}
                      style={[
                        styles.roleChip,
                        active && {
                          backgroundColor: 'rgba(255, 176, 200, 0.22)',
                          borderColor: '#FFB0C8',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.roleChipText,
                          active && { color: '#FFB0C8', fontWeight: '800' },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.rememberRow}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.label}>Suporta Wake-on-LAN (WoL)</Text>
                <Text style={styles.sub}>Exibir botão de acordar via Magic Packet</Text>
              </View>
              <Switch
                value={wolCapable}
                onValueChange={setWolCapable}
                trackColor={{ false: 'rgba(255,255,255,0.2)', true: 'rgba(74,222,128,0.45)' }}
                thumbColor={wolCapable ? GLASS.success : '#9CA3AF'}
              />
            </View>

            <View style={[styles.btnRow, { marginTop: 6 }]}>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Cancelar"
                  color={GLASS.textSecondary}
                  disabled={saving}
                  onPress={onClose}
                />
              </View>
              <View style={{ flex: 1 }}>
                <ActionButton
                  label="Salvar no RPi"
                  icon="checkmark-circle"
                  color={GLASS.success}
                  busy={saving}
                  disabled={!canSubmit}
                  onPress={handleSave}
                />
              </View>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 14, 0.78)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#12152A',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 24,
    maxHeight: '88%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  sub: {
    color: GLASS.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  field: {
    gap: 6,
  },
  label: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: '#FFFFFF',
    fontSize: 13,
    fontFamily: 'monospace',
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  testCard: {
    backgroundColor: 'rgba(0,0,0,0.32)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 16,
    padding: 12,
    gap: 8,
  },
  testRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  testLabel: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    width: 78,
  },
  testValue: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: 'monospace',
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  centerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 14, 0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  centerBackdropInner: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  roleChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  roleChipText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  dialog: {
    width: '100%',
    backgroundColor: '#151930',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 22,
    padding: 18,
  },
  dialogIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dialogTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  dialogSub: {
    color: GLASS.textSecondary,
    fontSize: 12,
    marginTop: 6,
    lineHeight: 17,
  },
  rememberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  rememberText: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
});
