import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';
import { GLASS } from '../theme/theme';
import { clamp } from '../utils/format';

export function RingGauge({
  value,
  size = 86,
  strokeWidth = 8,
  color,
  centerText,
  subLabel,
}: {
  value: number;
  size?: number;
  strokeWidth?: number;
  color: string;
  centerText: string;
  subLabel?: string;
}) {
  const pct = clamp(Number.isFinite(value) ? value : 0, 0, 100);
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - pct / 100);

  return (
    <View style={[styles.ringContainer, { width: size, height: size }]}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="rgba(255,255,255,0.12)"
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={dashOffset}
          fill="none"
          rotation="-90"
          origin={`${size / 2}, ${size / 2}`}
        />
      </Svg>
      <View style={styles.ringCenter}>
        <Text style={[styles.ringValue, { fontSize: size >= 84 ? 18 : 14 }]}>
          {centerText}
        </Text>
        {subLabel ? <Text style={styles.ringSub}>{subLabel}</Text> : null}
      </View>
    </View>
  );
}

export function Sparkline({
  data,
  color,
  width = 128,
  height = 38,
  maxValue,
}: {
  data: number[];
  color: string;
  width?: number;
  height?: number;
  maxValue?: number;
}) {
  const safe = data.length >= 2 ? data : [0, ...(data.length === 1 ? data : [0])];
  const minVal = 0;
  const maxVal = maxValue ?? Math.max(10, ...safe);
  const range = Math.max(1, maxVal - minVal);
  const padY = 4;
  const usableH = height - padY * 2;
  const stepX = width / Math.max(1, safe.length - 1);

  const points = safe.map((v, i) => {
    const x = i * stepX;
    const norm = clamp((v - minVal) / range, 0, 1);
    const y = padY + usableH * (1 - norm);
    return { x, y };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${width.toFixed(1)} ${height.toFixed(1)} L 0 ${height.toFixed(1)} Z`;
  const gradId = `sp_${color.replace(/[^a-zA-Z0-9]/g, '')}`;

  return (
    <Svg width={width} height={height}>
      <Defs>
        <SvgGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity="0.38" />
          <Stop offset="1" stopColor={color} stopOpacity="0.02" />
        </SvgGradient>
      </Defs>
      <Path d={areaPath} fill={`url(#${gradId})`} />
      <Path d={linePath} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
    </Svg>
  );
}

export interface StackedSegment {
  label: string;
  value: number;
  color: string;
  detail?: string;
}

export function StackedBar({
  segments,
  total,
  height = 14,
}: {
  segments: StackedSegment[];
  total: number;
  height?: number;
}) {
  const safeTotal = Math.max(1, total);
  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.stackTrack, { height, borderRadius: height / 2 }]}>
        {segments.map((seg) => {
          const pct = clamp((seg.value / safeTotal) * 100, 0, 100);
          if (pct <= 0.4) return null;
          return (
            <View
              key={seg.label}
              style={{
                width: `${pct}%`,
                height,
                backgroundColor: seg.color,
              }}
            />
          );
        })}
      </View>
      <View style={styles.legendWrap}>
        {segments.map((seg) => (
          <View key={seg.label} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: seg.color }]} />
            <Text style={styles.legendLabel}>{seg.label}</Text>
            {seg.detail ? <Text style={styles.legendDetail}>{seg.detail}</Text> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ringContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCenter: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringValue: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  ringSub: {
    color: GLASS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    marginTop: 1,
  },
  stackTrack: {
    width: '100%',
    flexDirection: 'row',
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.09)',
  },
  legendWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  legendDetail: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
