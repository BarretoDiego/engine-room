import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  getAllowedTabsForNode,
  GLASS,
  NODES,
  SECTION_THEMES,
} from '../theme/theme';
import { isTvNode, NodeId, TabKey } from '../types/homelab';

interface BottomNavProps {
  activeNode: NodeId;
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  bottomInset: number;
}

export function BottomNav({
  activeNode,
  activeTab,
  onSelectTab,
  bottomInset,
}: BottomNavProps) {
  const tabs = getAllowedTabsForNode(activeNode);
  const nodeAccent = NODES[activeNode].accent;
  const tvMode = isTvNode(activeNode);

  return (
    <View style={[styles.outer, { paddingBottom: Math.max(bottomInset, 10) }]}>
      <View style={styles.pill}>
        {tabs.map((key) => {
          const baseTheme = SECTION_THEMES[key];
          const isOverview = key === 'overview';
          const accent = isOverview && nodeAccent ? nodeAccent : baseTheme.accent;
          const accentSoft = isOverview && nodeAccent ? `${nodeAccent}28` : baseTheme.accentSoft;
          const label =
            tvMode && isOverview
              ? 'Controle'
              : baseTheme.label;
          const iconName =
            tvMode && isOverview
              ? 'keypad-outline'
              : activeNode === 'ps4' && isOverview
                ? 'game-controller-outline'
                : baseTheme.icon;
          const active = activeTab === key;

          return (
            <TouchableOpacity
              key={key}
              activeOpacity={0.8}
              onPress={() => {
                if (!active) {
                  Haptics.selectionAsync().catch(() => {});
                  onSelectTab(key);
                }
              }}
              style={[
                styles.item,
                active && {
                  backgroundColor: accentSoft,
                  borderColor: `${accent}66`,
                },
              ]}
            >
              <Ionicons
                name={iconName as keyof typeof Ionicons.glyphMap}
                size={19}
                color={active ? accent : GLASS.textMuted}
              />
              <Text
                style={[
                  styles.label,
                  active && { color: accent, fontWeight: '800' },
                ]}
                numberOfLines={1}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 10,
    paddingTop: 6,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(10, 12, 24, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: 26,
    padding: 5,
    gap: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 18,
    elevation: 14,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    paddingHorizontal: 2,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 3,
  },
  label: {
    color: GLASS.textMuted,
    fontSize: 9.5,
    fontWeight: '600',
  },
});
