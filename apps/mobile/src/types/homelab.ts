export type ServerNodeId = 'homelab' | 'mac' | 'rpi';
export type TvNodeId = 'tv' | 'lg-tv';
export type EntertainmentNodeId = 'ps4' | TvNodeId;
export type NodeId = ServerNodeId | 's24' | EntertainmentNodeId;

export function isServerNode(node: NodeId): node is ServerNodeId {
  return node === 'homelab' || node === 'mac' || node === 'rpi';
}

export function isTvNode(node: NodeId): node is TvNodeId {
  return node === 'tv' || node === 'lg-tv';
}

export function isEntertainmentNode(node: NodeId): node is EntertainmentNodeId {
  return node === 'ps4' || isTvNode(node);
}

export type TabKey = 'overview' | 'services' | 'network' | 'hardware' | 'files' | 'terminal';

export interface NodeMeta {
  id: NodeId;
  name: string;
  subtitle: string;
  platform: 'linux' | 'macos' | 'android' | 'ps4' | 'tizen' | 'webos';
  icon: string;
  group: 'devices' | 'entertainment';
  accent?: string;
  gradient?: [string, string, string];
}

export interface AgentSettings {
  homelabUrl: string;
  macUrl: string;
  rpiUrl: string;
  token: string;
}

export interface HealthResponse {
  ok: boolean;
  hostname: string;
  platform: 'linux' | 'macos' | 'android' | string;
  version: string;
  latencyMs?: number;
  viaProxy?: boolean;
}

export interface DiskMetric {
  mount: string;
  totalGB: number;
  usedGB: number;
}

export interface GpuMetric {
  name?: string;
  util?: number;
  memUsedMB?: number;
  memTotalMB?: number;
  temp?: number;
  power?: number;
  fan?: number;
}

export interface ProbeServiceSummary {
  name: string;
  active: string;
  sub: string;
}

export interface TopProcess {
  pid: number;
  name: string;
  cpu: number;
  memMB: number;
}

export interface ProbeMetrics {
  osName?: string;
  kernel?: string;
  cpuModel?: string;
  cpuCores?: number;
  cpuPercent?: number;
  cpuTemp?: number | null;
  loads?: number[];
  memTotalMB?: number;
  memUsedMB?: number;
  swapTotalMB?: number;
  swapUsedMB?: number;
  disks?: DiskMetric[];
  gpu?: GpuMetric | null;
  rxKbps?: number;
  txKbps?: number;
  lanIP?: string;
  tailscaleIP?: string;
  services?: ProbeServiceSummary[];
  failedSystem?: number;
  failedUser?: number;
  containers?: number;
  top?: TopProcess[];
  // Android S24 enriched fields
  batteryLevel?: number;
  batteryTempC?: number;
  batteryCharging?: boolean;
  batteryPlugged?: string;
  batteryHealth?: string;
  batteryVoltageMv?: number;
  thermalStatus?: string;
  networkType?: string;
  brightness?: number;
  appCacheMB?: number;
}

export interface ProbeResponse {
  hostname: string;
  uptimeSeconds: number;
  load?: number[];
  remoteDesktopActive?: boolean;
  shareMode?: string;
  monitors?: number | unknown[];
  rdpClients?: number | unknown[];
  locked?: boolean;
  listening?: boolean;
  keyrings?: unknown;
  polkitOpen?: boolean;
  sudoNeedsPassword?: boolean;
  user?: string;
  home?: string;
  metrics: ProbeMetrics;
  viaProxy?: boolean;
  latencyMs?: number;
}

export interface SystemResponse {
  rebootRequired?: boolean;
  updates?: number;
  securityUpdates?: number;
  powerProfile?: string;
  powerProfiles?: string[];
  cacheMB?: number;
  failedUser?: number;
  failedSystem?: number;
  sessions?: number;
}

export interface ActionResponse {
  ok: boolean;
  auth?: boolean;
  output?: string;
  url?: string;
  code?: number;
  error?: string;
}

export interface ServiceUnit {
  scope: string;
  name: string;
  description?: string;
  active: string;
  sub?: string;
  enabled?: string;
  custom?: boolean;
  result?: string;
  restarts?: number;
  activeSeconds?: number;
  memoryMB?: number;
  pid?: number;
  file?: string;
}

export interface ServicesResponse {
  units: ServiceUnit[];
}

export interface ContainerItem {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports?: string;
  project?: string;
}

export interface ContainersResponse {
  available: boolean;
  containers: ContainerItem[];
  error?: string;
}

export interface ContainerDetailResponse {
  ok: boolean;
  text: string;
  cpu?: string | number;
  memory?: string | number;
}

export interface DockerInspectResponse {
  ok: boolean;
  image?: string;
  created?: string;
  command?: string;
  restart?: string;
  env?: string[];
  mounts?: string[] | unknown[];
  networks?: string[] | Record<string, unknown>;
  ports?: Record<string, unknown> | string[];
  project?: string;
  composeFiles?: string;
}

export interface DockerImageItem {
  id: string;
  name: string;
  size: string | number;
  created?: string;
  inUse?: boolean;
}

export interface DockerImagesResponse {
  available: boolean;
  images: DockerImageItem[];
}

export interface ProcessItem {
  pid: number;
  name: string;
  cpu: number;
  memMB: number;
  seconds?: number;
  user?: string;
  own?: boolean;
  command?: string;
}

export interface ProcessesResponse {
  processes: ProcessItem[];
  cores?: number;
}

export interface PortItem {
  proto: string;
  port: number;
  exposure: string;
  addresses: string[];
  process?: string;
  pid?: number;
  unit?: string;
  container?: string;
  ufwAllowed?: boolean;
}

export interface FirewallInfo {
  state?: string;
  allowed?: number[];
  rules?: string[];
}

export interface PortsResponse {
  ports: PortItem[];
  firewall?: FirewallInfo;
}

export interface TailscaleServeItem {
  port: number;
  path?: string;
  funnel?: boolean;
  target: string;
  url: string;
}

export interface TailscalePeer {
  name: string;
  ip: string;
  os: string;
  online: boolean;
}

export interface TailscaleResponse {
  installed: boolean;
  version?: string;
  state?: string;
  name?: string;
  ips?: string[];
  tailnet?: string;
  health?: string[];
  authURL?: string;
  serve: TailscaleServeItem[];
  peers: TailscalePeer[];
}

export interface CloudflareTunnel {
  id: string;
  name: string;
  created?: string;
  connections?: number;
}

export interface CloudflareQuickTunnel {
  port: number;
  url: string;
}

export interface CloudflareResponse {
  installed: boolean;
  version?: string;
  service?: string;
  loggedIn?: boolean;
  tunnels: CloudflareTunnel[];
  quick: CloudflareQuickTunnel[];
  error?: string;
}

export interface MemoryProcess {
  pid: number;
  user?: string;
  rssMB: number;
  percent?: number;
  name: string;
  command?: string;
  swapMB?: number;
}

export interface MemorySwap {
  name: string;
  type: string;
  sizeMB: number;
  usedMB: number;
  priority?: number;
}

export interface MemoryGroup {
  name: string;
  kind: string;
  memMB: number;
}

export interface MemoryContainer {
  name: string;
  memMB: number;
  limitMB?: number | null;
}

export interface MemoryResponse {
  meminfo: Record<string, number>;
  time?: number;
  swaps?: MemorySwap[];
  pressure?: Record<string, number>;
  vmstat?: Record<string, number>;
  tunables?: Record<string, string>;
  processes: MemoryProcess[];
  groups?: MemoryGroup[];
  containers?: MemoryContainer[];
}

export interface HardwareGroup {
  title: string;
  subtitle?: string;
  icon?: string;
  rows: [string, string | number][];
  badges?: string[];
}

export interface HardwareSection {
  id: string;
  title: string;
  icon?: string;
  summary?: string;
  groups: HardwareGroup[];
}

export interface HardwareSensor {
  chip: string;
  label: string;
  kind?: string;
  value: number | string;
  critical?: number | null;
}

export interface HardwareSummary {
  vendor?: string;
  product?: string;
  board?: string;
  os?: string;
  kernel?: string;
  hostname?: string;
  cpu?: string;
  cores?: number;
  threads?: number;
  memoryGB?: number;
  memoryType?: string;
  gpu?: string;
  storage?: string;
  disks?: number;
}

export interface HardwareResponse {
  sections: HardwareSection[];
  dimms?: unknown[];
  sensors?: HardwareSensor[];
  summary?: HardwareSummary;
  root?: boolean;
  upgrades?: ({ title?: string; detail?: string; text?: string } | string)[];
}

export interface FileEntry {
  name: string;
  dir: boolean;
  link?: boolean;
  size: number;
  mtime?: number;
}

export interface LsResponse {
  path: string;
  parent?: string;
  entries: FileEntry[];
  truncated?: boolean;
  error?: string;
}

export interface FileReadResponse {
  ok: boolean;
  auth?: boolean;
  path: string;
  content?: string;
  writable?: boolean;
  backup?: string;
  error?: string;
}

export interface ShellResponse {
  ok: boolean;
  code: number;
  stdout?: string;
  stderr?: string;
  output?: string;
  error?: string;
}

export interface S24Interface {
  name: string;
  ip: string;
  isTailscale: boolean;
}

export interface S24NativeMetrics {
  totalMemMB: number;
  availMemMB: number;
  usedMemMB: number;
  lowMemory: boolean;
  swapTotalMB: number;
  swapFreeMB: number;
  cachedMB: number;
  buffersMB: number;
  storageTotalGB: number;
  storageUsedGB: number;
  storageAvailGB: number;
  uptimeSeconds: number;
  cpuCores: number;
  abis: string[];
  hardware: string;
  socModel: string;
  board: string;
  model: string;
  brand: string;
  androidVersion: string;
  sdkInt: number;
  thermalStatus: string;
  batteryLevel: number;
  batteryTempC: number;
  batteryVoltageMv: number;
  batteryHealth: string;
  batteryCharging: boolean;
  batteryPlugged: string;
  batteryTech: string;
  interfaces: S24Interface[];
  screenWidthPx: number;
  screenHeightPx: number;
  densityDpi: number;
  appCacheMB: number;
  nativeAvailable: boolean;
}

export interface NodeStatusSnapshot {
  online: boolean;
  latencyMs: number | null;
  viaProxy?: boolean;
  hostname?: string;
  lastError?: string;
  stateLabel?: string;
  standby?: boolean;
}

export interface PackageItem {
  name: string;
  version: string;
  latest?: string;
  outdated: boolean;
  kind?: string;
  manager: string;
  description?: string;
}

export interface PackageManagerInfo {
  id: string;
  name: string;
  icon: string;
  version?: string;
  installedCount: number;
  outdatedCount: number;
  canInstall?: boolean;
  canCleanup?: boolean;
  items: PackageItem[];
}

export interface PackagesResponse {
  managers: PackageManagerInfo[];
}

export interface CleanupCategory {
  id: string;
  title: string;
  subtitle: string;
  icon: string;
  sizeMB: number;
  itemCount?: number;
  safe: boolean;
  path?: string;
  detail?: string;
}

export interface MaintenanceTask {
  id: string;
  title: string;
  subtitle: string;
  icon: string;
  needsSudo?: boolean;
}

export interface HeavyFolder {
  name: string;
  path: string;
  sizeMB: number;
}

export interface CleanupScanResponse {
  totalReclaimableMB: number;
  scannedAt?: string | number;
  categories: CleanupCategory[];
  maintenance: MaintenanceTask[];
  topFolders?: HeavyFolder[];
}

export interface CleanupRunResponse extends ActionResponse {
  freedMB?: number;
}

export interface AIAgentInfo {
  id: string;
  name: string;
  kind: 'cli' | 'app' | 'service' | string;
  installed: boolean;
  version?: string;
  path?: string;
  manager?: string;
  running?: boolean;
  canRunPrompt?: boolean;
  canUpdate?: boolean;
  canInstall?: boolean;
  canLaunch?: boolean;
  installHint?: string;
  updateHint?: string;
  icon?: string;
  accent?: string;
}

export interface AIAgentsResponse {
  agents: AIAgentInfo[];
  defaultCwd?: string;
}

export interface AIAgentActionResponse {
  ok: boolean;
  output?: string;
  version?: string;
  durationMs?: number;
  error?: string;
}

export type LanDeviceRole =
  | 'server'
  | 'workstation'
  | 'bridge'
  | 'gateway'
  | 'ap'
  | 'mobile'
  | 'tv'
  | 'other'
  | string;

export interface LanDevice {
  id: string;
  name: string;
  hostname?: string;
  ip?: string;
  altIps?: string[];
  mac: string;
  altMacs?: string[];
  vendor?: string;
  role?: LanDeviceRole;
  online: boolean;
  pingMs?: number | null;
  sshOpen?: boolean;
  agentOpen?: boolean;
  filevaultLocked?: boolean;
  tailscaleIp?: string;
  tailscaleName?: string;
  tailscaleOnline?: boolean;
  wolCapable?: boolean;
  managedHost?: 'homelab' | 'mac' | 'rpi' | string | null;
  capabilities?: string[];
  known?: boolean;
  lastSeen?: string | number | null;
}

export interface LanDeviceInput {
  id?: string;
  name: string;
  ip?: string;
  mac: string;
  role?: LanDeviceRole;
  wolCapable?: boolean;
  managedHost?: string | null;
  altIps?: string[];
  altMacs?: string[];
}

export interface LanDevicesResponse {
  ok: boolean;
  subnet?: string;
  broadcast?: string;
  interface?: string;
  scannedAt?: string | number;
  devices: LanDevice[];
  error?: string;
}

export interface LanWakeResponse {
  ok: boolean;
  deviceId?: string;
  macs?: string[];
  broadcast?: string;
  packetsSent?: number;
  onlineAfterWait?: boolean;
  waitedSec?: number;
  output?: string;
  error?: string;
}

export interface LanDeviceSaveResponse {
  ok: boolean;
  device?: LanDevice;
  devices?: LanDevice[];
  error?: string;
}

export interface LanDeviceDeleteResponse {
  ok: boolean;
  deleted?: boolean;
  deviceId?: string;
  devices?: LanDevice[];
  error?: string;
}

export type LanDeviceActionKind =
  | 'ping'
  | 'wake'
  | 'suspend'
  | 'reboot'
  | 'poweroff'
  | 'unlock-filevault';

export interface LanDeviceActionResponse {
  ok: boolean;
  action?: LanDeviceActionKind;
  deviceId?: string;
  online?: boolean;
  pingMs?: number | null;
  sshOpen?: boolean;
  agentOpen?: boolean;
  filevaultLocked?: boolean;
  openPorts?: number[];
  method?: string;
  unlocked?: boolean;
  packetsSent?: number;
  onlineAfterWait?: boolean;
  waitedSec?: number;
  output?: string;
  error?: string;
}

// ---- PS4 (OrbisOS / GoldHEN via Raspberry Pi) ----

export interface Ps4Ports {
  ftp: boolean;
  binLoader: boolean;
  klog: boolean;
  remotePlay: boolean;
}

export interface Ps4StatusResponse {
  ok: boolean;
  ip: string;
  mac: string;
  online: boolean;
  state: 'awake' | 'standby' | 'offline' | string;
  pingMs?: number | null;
  hostName?: string | null;
  hostId?: string | null;
  firmware?: string | null;
  runningApp?: string | null;
  ports: Ps4Ports;
  webdavUrl?: string;
  plugins: string[];
  apps: string[];
  appsCount: number;
  configIni: string;
  error?: string;
}

export interface Ps4FsEntry {
  name: string;
  path: string;
  isDir: boolean;
  size?: number | null;
  modified?: string | null;
}

export type Ps4FsOp = 'ls' | 'cat' | 'write' | 'mkdir' | 'rm' | 'mv';

export interface Ps4FsResponse {
  ok: boolean;
  ip?: string;
  op?: Ps4FsOp | string;
  path: string;
  parent?: string | null;
  entries?: Ps4FsEntry[];
  content?: string;
  size?: number;
  truncated?: boolean;
  error?: string;
}

export type Ps4ActionKind = 'klog' | 'payload' | 'wake-ddp';

export interface Ps4ActionResponse {
  ok: boolean;
  ip?: string;
  action: Ps4ActionKind | string;
  seconds?: number;
  bytes?: number;
  output?: string;
  message?: string;
  error?: string;
}

// ---- Smart TVs (Samsung Tizen & LG webOS via Raspberry Pi) ----

export type TvBrand = 'samsung' | 'lg';

export interface TvAppItem {
  id: string;
  name: string;
  icon?: string;
}

export interface TvInputItem {
  id: string;
  name: string;
}

export interface TvStatusResponse {
  ok: boolean;
  id: string;
  ip: string;
  mac: string;
  brand: TvBrand | string;
  name: string;
  model?: string | null;
  os?: string | null;
  online: boolean;
  powerState: 'on' | 'standby' | 'offline' | string;
  paired: boolean;
  pingMs?: number | null;
  volume?: number | null;
  muted?: boolean | null;
  currentApp?: string | null;
  ports: number[];
  apps: TvAppItem[];
  inputs: TvInputItem[];
  resolution?: string | null;
  wifiMac?: string | null;
  tokenAuthSupport?: boolean | null;
  error?: string;
}

export type TvActionKind =
  | 'pair'
  | 'wake'
  | 'power-off'
  | 'key'
  | 'volume-up'
  | 'volume-down'
  | 'mute'
  | 'launch-app'
  | 'set-input'
  | 'toast';

export interface TvActionResponse {
  ok: boolean;
  id?: string;
  brand?: string;
  ip?: string;
  action?: TvActionKind | string;
  paired?: boolean;
  needsPairing?: boolean;
  muted?: boolean;
  message?: string;
  error?: string;
}
