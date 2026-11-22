import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  DEVICE_NODE_ORDER,
  ENTERTAINMENT_NODE_ORDER,
  GLASS,
  NODES,
} from '../theme/theme';
import { isEntertainmentNode, NodeId, NodeStatusSnapshot } from '../types/homelab';
import { StatusDot } from './GlassUI';

interface TopBarProps {
  activeNode: NodeId;
  onSelectNode: (node: NodeId) => void;
  statuses: Record<NodeId, NodeStatusSnapshot>;
  accent: string;
  onOpenSettings: () => void;
  onRefresh: () => void;
  refreshing?: boolean;
}

function getStatusDotColor(id: NodeId, st: NodeStatusSnapshot): string {
  if (id === 's24') return GLASS.success;
  if (!st.online) return GLASS.danger;
  if (st.standby) return GLASS.warning;
  return GLASS.success;
}

function getStatusText(id: NodeId, st: NodeStatusSnapshot): string {
  if (id === 's24') return 'Local';
  if (!st.online) return st.stateLabel || 'Offline';
  if (isEntertainmentNode(id)) {
    const label = st.stateLabel || (st.standby ? 'Standby' : 'Online');
    return st.latencyMs != null ? `${label} · ${Math.round(st.latencyMs)}ms` : label;
  }
  return st.viaProxy
    ? `Proxy · ${st.latencyMs ?? 0}ms`
    : `Online · ${st.latencyMs ?? 0}ms`;
}

export function TopBar({
  activeNode,
  onSelectNode,
  statuses,
  accent,
  onOpenSettings,
  onRefresh,
  refreshing = false,
}: TopBarProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const currentMeta = NODES[activeNode];
  const currentStatus = statuses[activeNode];
  const dotColor = getStatusDotColor(activeNode, currentStatus);

  const renderNodeRow = (id: NodeId) => {
    const meta = NODES[id];
    const st = statuses[id];
    const selected = id === activeNode;
    const rowAccent = meta.accent || accent;
    const rowDotColor = getStatusDotColor(id, st);
    return (
      <TouchableOpacity
        key={id}
        activeOpacity={0.8}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
          onSelectNode(id);
          setPickerOpen(false);
        }}
        style={[
          styles.nodeRow,
          selected && {
            borderColor: rowAccent,
            backgroundColor: `${rowAccent}1E`,
          },
        ]}
      >
        <View
          style={[
            styles.nodeIconWrap,
            selected
              ? { backgroundColor: `${rowAccent}30` }
              : meta.accent
                ? { backgroundColor: `${meta.accent}18` }
                : null,
          ]}
        >
          <Ionicons
            name={meta.icon as keyof typeof Ionicons.glyphMap}
            size={20}
            color={selected || meta.accent ? rowAccent : GLASS.text}
          />
        </View>
        <View style={{ flex: 1 }}>
          <View style={styles.nodeRowTop}>
            <Text style={styles.nodeRowTitle} numberOfLines={1}>
              {meta.name}
            </Text>
            <StatusDot
              color={rowDotColor}
              size={8}
              pulse={st.online && !st.standby}
            />
            <Text
              style={[
                styles.nodeRowStatus,
                { color: rowDotColor },
              ]}
              numberOfLines={1}
            >
              {getStatusText(id, st)}
            </Text>
          </View>
          <Text style={styles.nodeRowSub} numberOfLines={1}>
            {meta.subtitle}
          </Text>
        </View>
        {selected ? (
          <Ionicons name="checkmark-circle" size={22} color={rowAccent} />
        ) : null}
      </TouchableOpacity>
    );
  };

  return (
    <>
      <View style={styles.bar}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            setPickerOpen(true);
          }}
          style={[styles.nodePill, { borderColor: `${accent}55` }]}
        >
          <StatusDot
            color={dotColor}
            size={9}
            pulse={currentStatus.online && !currentStatus.standby}
          />
          <Ionicons
            name={currentMeta.icon as keyof typeof Ionicons.glyphMap}
            size={15}
            color={accent}
          />
          <Text style={styles.nodeName} numberOfLines={1}>
            {currentMeta.name}
          </Text>
          {currentStatus.viaProxy ? (
            <View style={styles.proxyChip}>
              <Text style={styles.proxyText}>PROXY</Text>
            </View>
          ) : null}
          {currentStatus.latencyMs != null && activeNode !== 's24' ? (
            <Text style={styles.latencyText}>{Math.round(currentStatus.latencyMs)}ms</Text>
          ) : null}
          <Ionicons name="chevron-down" size={14} color={GLASS.textSecondary} />
        </TouchableOpacity>

        <View style={styles.rightActions}>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              onRefresh();
            }}
            style={styles.iconBtn}
          >
            <Ionicons
              name={refreshing ? 'sync' : 'refresh'}
              size={19}
              color={GLASS.text}
            />
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              onOpenSettings();
            }}
            style={styles.iconBtn}
          >
            <Ionicons name="settings-outline" size={19} color={GLASS.text} />
          </TouchableOpacity>
        </View>
      </View>

      <Modal
        visible={pickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setPickerOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Alternar Ambiente</Text>
            <Text style={styles.sheetSub}>
              Servidores, dispositivo local e entretenimento via Raspberry Pi & Tailscale
            </Text>

            <ScrollView
              style={styles.sheetScroll}
              contentContainerStyle={styles.sheetScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.groupLabel}>SERVIDORES & DISPOSITIVOS</Text>
              <View style={styles.groupList}>
                {DEVICE_NODE_ORDER.map(renderNodeRow)}
              </View>

              <Text style={[styles.groupLabel, { marginTop: 16 }]}>ENTRETENIMENTO</Text>
              <View style={styles.groupList}>
                {ENTERTAINMENT_NODE_ORDER.map(renderNodeRow)}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 10,
    gap: 10,
  },
  nodePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
    maxWidth: '75%',
  },
  nodeName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.2,
    flexShrink: 1,
  },
  proxyChip: {
    backgroundColor: 'rgba(251, 191, 36, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.55)',
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  proxyText: {
    color: '#FBBF24',
    fontSize: 9,
    fontWeight: '800',
  },
  latencyText: {
    color: GLASS.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    borderWidth: 1,
    borderColor: GLASS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 14, 0.72)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#12162A',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    maxHeight: '86%',
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  sheetSub: {
    color: GLASS.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  sheetScroll: {
    marginTop: 14,
  },
  sheetScrollContent: {
    paddingBottom: 12,
  },
  groupLabel: {
    color: GLASS.textMuted,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 1.1,
    marginBottom: 8,
    marginLeft: 4,
  },
  groupList: {
    gap: 9,
  },
  nodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 18,
    padding: 13,
  },
  nodeIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  nodeRowTitle: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  nodeRowStatus: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  nodeRowSub: {
    color: GLASS.textMuted,
    fontSize: 11.5,
    marginTop: 2,
  },
});
