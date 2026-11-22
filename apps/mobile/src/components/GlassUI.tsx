import React from 'react';
import {
  ActivityIndicator,
  StyleProp,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { GLASS } from '../theme/theme';

export const MONO_FONT = 'monospace';

interface GlassCardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  strong?: boolean;
  onPress?: () => void;
  padding?: number;
}

export function GlassCard({
  children,
  style,
  strong = false,
  onPress,
  padding = 16,
}: GlassCardProps) {
  const cardStyle = [
    styles.card,
    strong && styles.cardStrong,
    { padding },
    style,
  ];
  if (onPress) {
    return (
      <TouchableOpacity
        activeOpacity={0.78}
        onPress={() => {
          Haptics.selectionAsync().catch(() => {});
          onPress();
        }}
        style={cardStyle}
      >
        {children}
      </TouchableOpacity>
    );
  }
  return <View style={cardStyle}>{children}</View>;
}

export function StatusDot({
  color,
  size = 8,
  pulse = false,
}: {
  color: string;
  size?: number;
  pulse?: boolean;
}) {
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        },
        pulse && {
          shadowColor: color,
          shadowOffset: { width: 0, height: 0 },
          shadowOpacity: 0.9,
          shadowRadius: 6,
          elevation: 4,
        },
      ]}
    />
  );
}

export function Badge({
  label,
  color = GLASS.info,
  subtle = true,
}: {
  label: string;
  color?: string;
  subtle?: boolean;
}) {
  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: subtle ? `${color}22` : color,
          borderColor: `${color}55`,
        },
      ]}
    >
      <Text
        style={[
          styles.badgeText,
          { color: subtle ? color : '#081018' },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

export function SectionTitle({
  title,
  right,
  accent,
}: {
  title: string;
  right?: React.ReactNode;
  accent?: string;
}) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionTitleRow}>
        {accent ? <View style={[styles.sectionDot, { backgroundColor: accent }]} /> : null}
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      {right}
    </View>
  );
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  accent,
}: {
  options: { key: T; label: string; badge?: number | string }[];
  value: T;
  onChange: (next: T) => void;
  accent: string;
}) {
  return (
    <View style={styles.segContainer}>
      {options.map((opt) => {
        const active = opt.key === value;
        return (
          <TouchableOpacity
            key={opt.key}
            activeOpacity={0.8}
            onPress={() => {
              if (!active) {
                Haptics.selectionAsync().catch(() => {});
                onChange(opt.key);
              }
            }}
            style={[
              styles.segItem,
              active && {
                backgroundColor: `${accent}29`,
                borderColor: `${accent}66`,
              },
            ]}
          >
            <Text
              style={[
                styles.segLabel,
                active && { color: accent, fontWeight: '700' },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {opt.label}
            </Text>
            {opt.badge !== undefined && opt.badge !== '' ? (
              <Text style={[styles.segBadge, active && { color: accent }]}>
                {opt.badge}
              </Text>
            ) : null}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function ActionOrb({
  icon,
  label,
  accent,
  busy = false,
  active = false,
  danger = false,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  accent: string;
  busy?: boolean;
  active?: boolean;
  danger?: boolean;
  onPress: () => void;
}) {
  const tint = danger ? GLASS.danger : active ? GLASS.success : accent;
  return (
    <TouchableOpacity
      activeOpacity={0.75}
      disabled={busy}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
      style={styles.orbWrapper}
    >
      <View
        style={[
          styles.orbCircle,
          {
            backgroundColor: active ? `${tint}30` : 'rgba(255,255,255,0.09)',
            borderColor: active || danger ? `${tint}88` : 'rgba(255,255,255,0.20)',
          },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={tint} />
        ) : (
          <Ionicons name={icon} size={22} color={tint} />
        )}
      </View>
      <Text style={styles.orbLabel} numberOfLines={2}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

export function ProgressBar({
  percent,
  color,
  height = 7,
}: {
  percent: number;
  color: string;
  height?: number;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  return (
    <View style={[styles.barTrack, { height, borderRadius: height / 2 }]}>
      <View
        style={[
          styles.barFill,
          {
            width: `${clamped}%`,
            backgroundColor: color,
            height,
            borderRadius: height / 2,
          },
        ]}
      />
    </View>
  );
}

export function ActionButton({
  label,
  icon,
  color = GLASS.info,
  busy = false,
  disabled = false,
  compact = false,
  onPress,
}: {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  color?: string;
  busy?: boolean;
  disabled?: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      activeOpacity={0.78}
      disabled={busy || disabled}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
      style={[
        styles.actionBtn,
        compact && styles.actionBtnCompact,
        {
          backgroundColor: `${color}22`,
          borderColor: `${color}66`,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={color} />
      ) : icon ? (
        <Ionicons name={icon} size={compact ? 14 : 16} color={color} />
      ) : null}
      <Text style={[styles.actionBtnText, compact && { fontSize: 12 }, { color }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <View style={styles.errorBox}>
      <Ionicons name="warning" size={18} color={GLASS.danger} />
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? (
        <TouchableOpacity onPress={onRetry} style={styles.retryBtn}>
          <Text style={styles.retryText}>Tentar</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  subtitle,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
}) {
  return (
    <GlassCard style={styles.emptyBox}>
      <Ionicons name={icon} size={32} color={GLASS.textMuted} />
      <Text style={styles.emptyTitle}>{title}</Text>
      {subtitle ? <Text style={styles.emptySub}>{subtitle}</Text> : null}
    </GlassCard>
  );
}

export function ToastBanner({
  message,
  kind = 'info',
}: {
  message: string | null;
  kind?: 'info' | 'success' | 'error';
}) {
  if (!message) return null;
  const color =
    kind === 'success' ? GLASS.success : kind === 'error' ? GLASS.danger : GLASS.info;
  return (
    <View style={[styles.toast, { borderColor: `${color}88` }]}>
      <StatusDot color={color} size={8} pulse />
      <Text style={styles.toastText} numberOfLines={3}>
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: GLASS.bg,
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: GLASS.radius,
  },
  cardStrong: {
    backgroundColor: GLASS.bgStrong,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    marginTop: 6,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  sectionTitle: {
    color: GLASS.text,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  segContainer: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    borderWidth: 1,
    borderColor: GLASS.borderSubtle,
    borderRadius: 16,
    padding: 4,
    gap: 4,
  },
  segItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segLabel: {
    color: GLASS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  segBadge: {
    color: GLASS.textMuted,
    fontSize: 10,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  orbWrapper: {
    alignItems: 'center',
    width: 76,
    gap: 6,
  },
  orbCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbLabel: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 14,
  },
  barTrack: {
    width: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    overflow: 'hidden',
  },
  barFill: {},
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 13,
    borderRadius: 12,
    borderWidth: 1,
  },
  actionBtnCompact: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(251, 113, 133, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.42)',
    borderRadius: 16,
    padding: 12,
  },
  errorText: {
    flex: 1,
    color: '#FFE4E8',
    fontSize: 12,
    lineHeight: 17,
  },
  retryBtn: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    gap: 8,
  },
  emptyTitle: {
    color: GLASS.text,
    fontSize: 14,
    fontWeight: '700',
  },
  emptySub: {
    color: GLASS.textMuted,
    fontSize: 12,
    textAlign: 'center',
  },
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 92,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(11, 15, 28, 0.94)',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
    zIndex: 100,
    elevation: 10,
  },
  toastText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
});
