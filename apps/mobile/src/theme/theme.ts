import { NodeId, NodeMeta, TabKey } from '../types/homelab';

export interface SectionTheme {
  gradient: [string, string, string];
  accent: string;
  accentSoft: string;
  glow: string;
  label: string;
  icon: string;
}

export const SECTION_THEMES: Record<TabKey, SectionTheme> = {
  overview: {
    gradient: ['#2B2552', '#1C183B', '#131129'],
    accent: '#5CE1FF',
    accentSoft: 'rgba(92, 225, 255, 0.16)',
    glow: 'rgba(92, 225, 255, 0.25)',
    label: 'Geral',
    icon: 'pulse',
  },
  services: {
    gradient: ['#0D5527', '#083B1D', '#052313'],
    accent: '#A6F7B8',
    accentSoft: 'rgba(166, 247, 184, 0.16)',
    glow: 'rgba(166, 247, 184, 0.24)',
    label: 'Serviços',
    icon: 'layers',
  },
  network: {
    gradient: ['#8A1040', '#5E0B2C', '#38071C'],
    accent: '#FFB0C8',
    accentSoft: 'rgba(255, 176, 200, 0.16)',
    glow: 'rgba(255, 176, 200, 0.24)',
    label: 'Rede',
    icon: 'globe',
  },
  hardware: {
    gradient: ['#24384C', '#162433', '#0C141D'],
    accent: '#A9DCFF',
    accentSoft: 'rgba(169, 220, 255, 0.16)',
    glow: 'rgba(169, 220, 255, 0.24)',
    label: 'Hardware',
    icon: 'hardware-chip',
  },
  files: {
    gradient: ['#075560', '#053B45', '#03242D'],
    accent: '#8FF5E6',
    accentSoft: 'rgba(143, 245, 230, 0.16)',
    glow: 'rgba(143, 245, 230, 0.24)',
    label: 'Arquivos',
    icon: 'folder-open',
  },
  terminal: {
    gradient: ['#8A2A12', '#601C0C', '#3C0F08'],
    accent: '#FFC98A',
    accentSoft: 'rgba(255, 201, 138, 0.16)',
    glow: 'rgba(255, 201, 138, 0.24)',
    label: 'Terminal',
    icon: 'terminal',
  },
};

export const NODES: Record<NodeId, NodeMeta> = {
  homelab: {
    id: 'homelab',
    name: 'Home Lab',
    subtitle: 'Ubuntu Server · Tailscale',
    platform: 'linux',
    icon: 'server',
    group: 'devices',
  },
  mac: {
    id: 'mac',
    name: 'Mac mini',
    subtitle: 'Apple M4 · macOS',
    platform: 'macos',
    icon: 'desktop',
    group: 'devices',
  },
  rpi: {
    id: 'rpi',
    name: 'Raspberry Pi',
    subtitle: 'DiegoRPi · Subnet Router & WoL',
    platform: 'linux',
    icon: 'hardware-chip',
    group: 'devices',
  },
  s24: {
    id: 's24',
    name: 'Galaxy S24',
    subtitle: 'SM-S926B · Este Dispositivo',
    platform: 'android',
    icon: 'phone-portrait',
    group: 'devices',
  },
  ps4: {
    id: 'ps4',
    name: 'PS4-Diego',
    subtitle: 'OrbisOS · GoldHEN · 192.168.1.92',
    platform: 'ps4',
    icon: 'game-controller-outline',
    group: 'entertainment',
    accent: '#60A5FA',
    gradient: ['#0F295C', '#0A1B3D', '#060F24'],
  },
  tv: {
    id: 'tv',
    name: 'TV Quarto Diego',
    subtitle: 'Samsung QN55Q60C · Tizen · 192.168.1.150',
    platform: 'tizen',
    icon: 'tv-outline',
    group: 'entertainment',
    accent: '#38BDF8',
    gradient: ['#0C3559', '#08233C', '#051424'],
  },
  'lg-tv': {
    id: 'lg-tv',
    name: 'LG webOS TV',
    subtitle: 'LG webOS · 192.168.1.94',
    platform: 'webos',
    icon: 'tv-outline',
    group: 'entertainment',
    accent: '#F472B6',
    gradient: ['#591038', '#3B0A26', '#210617'],
  },
};

export const DEVICE_NODE_ORDER: NodeId[] = ['homelab', 'mac', 'rpi', 's24'];
export const ENTERTAINMENT_NODE_ORDER: NodeId[] = ['ps4', 'tv', 'lg-tv'];
export const NODE_ORDER: NodeId[] = [...DEVICE_NODE_ORDER, ...ENTERTAINMENT_NODE_ORDER];

export const ENTERTAINMENT_DEFAULTS = {
  ps4: {
    ip: '192.168.1.92',
    mac: 'DC:A2:66:DA:A2:59',
    webdavUrl: (process.env.EXPO_PUBLIC_PS4_WEBDAV_URL || '').trim(),
  },
  tv: {
    deviceId: 'tv' as const,
    ip: '192.168.1.150',
    mac: 'BC:45:5B:7C:DB:E4',
    brand: 'samsung' as const,
  },
  'lg-tv': {
    deviceId: 'lg-tv' as const,
    ip: '192.168.1.94',
    mac: 'EC:F4:51:0D:50:B4',
    brand: 'lg' as const,
  },
};

export function getAllowedTabsForNode(node: NodeId): TabKey[] {
  if (node === 'ps4') return ['overview', 'files', 'network'];
  if (node === 'tv' || node === 'lg-tv') return ['overview', 'network'];
  return ['overview', 'services', 'network', 'hardware', 'files', 'terminal'];
}

export const GLASS = {
  bg: 'rgba(255, 255, 255, 0.08)',
  bgStrong: 'rgba(255, 255, 255, 0.12)',
  bgDeep: 'rgba(7, 10, 20, 0.52)',
  border: 'rgba(255, 255, 255, 0.16)',
  borderSubtle: 'rgba(255, 255, 255, 0.10)',
  text: '#FFFFFF',
  textSecondary: 'rgba(255, 255, 255, 0.72)',
  textMuted: 'rgba(255, 255, 255, 0.48)',
  success: '#4ADE80',
  warning: '#FBBF24',
  danger: '#FB7185',
  info: '#38BDF8',
  radius: 20,
  radiusSm: 14,
  radiusPill: 999,
};
