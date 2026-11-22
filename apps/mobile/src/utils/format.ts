export function formatUptime(seconds?: number | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function formatMB(mb?: number | null, decimals = 1): string {
  if (mb == null || !Number.isFinite(mb)) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(decimals)} GB`;
  return `${Math.round(mb)} MB`;
}

export function formatGB(gb?: number | null, decimals = 1): string {
  if (gb == null || !Number.isFinite(gb)) return '—';
  if (gb >= 1024) return `${(gb / 1024).toFixed(2)} TB`;
  return `${gb.toFixed(decimals)} GB`;
}

export function formatBytes(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatRateKbps(kbps?: number | null): string {
  if (kbps == null || !Number.isFinite(kbps)) return '0 KB/s';
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
  return `${kbps.toFixed(kbps >= 10 ? 0 : 1)} KB/s`;
}

export function formatPercent(val?: number | null): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return `${Math.round(Math.max(0, Math.min(100, val)))}%`;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function formatRelativeMtime(mtime?: number): string {
  if (!mtime) return '';
  const date = new Date(mtime > 1e12 ? mtime : mtime * 1000);
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'agora';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1)
    .toString()
    .padStart(2, '0')}`;
}

export function statusColor(status?: string): string {
  const s = (status || '').toLowerCase();
  if (['active', 'running', 'online', 'up', 'good', 'none', 'healthy'].includes(s)) {
    return '#4ADE80';
  }
  if (['activating', 'reloading', 'restarting', 'paused', 'light', 'moderate', 'degraded'].includes(s)) {
    return '#FBBF24';
  }
  if (['failed', 'error', 'exited', 'dead', 'stopped', 'severe', 'critical', 'offline', 'overheat'].includes(s)) {
    return '#FB7185';
  }
  return 'rgba(255,255,255,0.55)';
}

/** "hoje", "ontem", "há 12 dias", "há 3 meses", "há 1,5 ano" for a unix-seconds timestamp. */
export function formatAgo(unixSeconds?: number | null): string {
  if (!unixSeconds || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return '—';
  const ms = unixSeconds > 1e12 ? unixSeconds : unixSeconds * 1000;
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  if (days < 30) return `há ${days} dias`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    return months === 1 ? 'há 1 mês' : `há ${months} meses`;
  }
  const years = days / 365;
  return years < 2 ? `há ${years.toFixed(1).replace('.', ',')} ano` : `há ${Math.floor(years)} anos`;
}
