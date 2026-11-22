import * as SecureStore from 'expo-secure-store';
import { AgentSettings, isServerNode, NodeId } from '../types/homelab';

const KEY_SETTINGS = 'homelab_agent_settings_v1';
const KEY_SUDO_PREFIX = 'homelab_sudo_pw_v1_';
const KEY_TERM_HISTORY = 'homelab_term_history_v1';

export function getDefaultSettings(): AgentSettings {
  return {
    homelabUrl: (process.env.EXPO_PUBLIC_HOMELAB_URL || 'http://100.64.0.20:7420').replace(/\/+$/, ''),
    macUrl: (process.env.EXPO_PUBLIC_MAC_URL || 'http://100.64.0.10:7420').replace(/\/+$/, ''),
    rpiUrl: (process.env.EXPO_PUBLIC_RPI_URL || 'http://diego-rpi.sua-tailnet.ts.net:7420').replace(/\/+$/, ''),
    token: process.env.EXPO_PUBLIC_HOMELAB_TOKEN || '',
  };
}

export async function loadSettings(): Promise<AgentSettings> {
  const defaults = getDefaultSettings();
  try {
    const raw = await SecureStore.getItemAsync(KEY_SETTINGS);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AgentSettings>;
    return {
      homelabUrl: (parsed.homelabUrl?.trim() || defaults.homelabUrl).replace(/\/+$/, ''),
      macUrl: (parsed.macUrl?.trim() || defaults.macUrl).replace(/\/+$/, ''),
      rpiUrl: (parsed.rpiUrl?.trim() || defaults.rpiUrl).replace(/\/+$/, ''),
      token: parsed.token?.trim() || defaults.token,
    };
  } catch {
    return defaults;
  }
}

export async function saveSettings(settings: AgentSettings): Promise<AgentSettings> {
  const clean: AgentSettings = {
    homelabUrl: settings.homelabUrl.trim().replace(/\/+$/, ''),
    macUrl: settings.macUrl.trim().replace(/\/+$/, ''),
    rpiUrl: settings.rpiUrl.trim().replace(/\/+$/, ''),
    token: settings.token.trim(),
  };
  await SecureStore.setItemAsync(KEY_SETTINGS, JSON.stringify(clean));
  return clean;
}

export async function resetSettingsToDefaults(): Promise<AgentSettings> {
  try {
    await SecureStore.deleteItemAsync(KEY_SETTINGS);
  } catch {
    // ignore
  }
  return getDefaultSettings();
}

export async function getSudoPassword(node: NodeId): Promise<string> {
  if (!isServerNode(node)) return '';
  try {
    return (await SecureStore.getItemAsync(KEY_SUDO_PREFIX + node)) || '';
  } catch {
    return '';
  }
}

export async function saveSudoPassword(node: NodeId, password: string): Promise<void> {
  if (!isServerNode(node)) return;
  if (!password) {
    await SecureStore.deleteItemAsync(KEY_SUDO_PREFIX + node).catch(() => {});
    return;
  }
  await SecureStore.setItemAsync(KEY_SUDO_PREFIX + node, password);
}

export async function clearAllSudoPasswords(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(KEY_SUDO_PREFIX + 'homelab').catch(() => {}),
    SecureStore.deleteItemAsync(KEY_SUDO_PREFIX + 'mac').catch(() => {}),
    SecureStore.deleteItemAsync(KEY_SUDO_PREFIX + 'rpi').catch(() => {}),
  ]);
}

export async function loadTerminalHistory(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(KEY_TERM_HISTORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 30) : [];
  } catch {
    return [];
  }
}

export async function saveTerminalHistory(items: string[]): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY_TERM_HISTORY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // ignore
  }
}
