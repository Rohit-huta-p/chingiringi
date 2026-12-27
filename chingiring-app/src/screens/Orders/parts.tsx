import React from 'react';
import { View, Text, Image, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ArrowLeft, Package } from 'lucide-react-native';
import { Colors, Fonts } from '../../constants/theme';
import type { Order, OrderStatus } from '../../api/orders';

export const rupees = (n: number) => `₹${Number(n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const shortId = (id: string) => `#${id.slice(-8).toUpperCase()}`;
export const day = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const errorText = (e: any) => e?.response?.data?.message || 'Something went wrong. Please try again.';

const STATUS: Record<OrderStatus, { label: string; fg: string; bg: string }> = {
  created:   { label: 'Waiting for payment', fg: '#92400e', bg: '#fef3c7' },
  paid:      { label: 'Paid · to ship',      fg: '#1d4ed8', bg: '#dbeafe' },
  shipped:   { label: 'Shipped',             fg: '#6d28d9', bg: '#ede9fe' },
  delivered: { label: 'Delivered',           fg: '#047857', bg: '#d1fae5' },
  cancelled: { label: 'Not paid',            fg: '#475569', bg: '#e2e8f0' },
  refunded:  { label: 'Refunded',            fg: '#b91c1c', bg: '#fee2e2' },
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  const s = STATUS[status];
  return (
    <View style={[ui.badge, { backgroundColor: s.bg }]}>
      <Text style={[ui.badgeText, { color: s.fg }]}>{s.label}</Text>
    </View>
  );
}

export function Page({ title, children, onBack }: { title: string; children: React.ReactNode; onBack?: false }) {
  const navigation = useNavigation<any>();
  return (
    <View style={ui.root}>
      <View style={ui.header}>
        {onBack !== false && navigation.canGoBack() ? (
          <TouchableOpacity onPress={() => navigation.goBack()} style={ui.back} accessibilityLabel="Back">
            <ArrowLeft size={22} color={Colors.text} />
          </TouchableOpacity>
        ) : null}
        <Text style={ui.title}>{title}</Text>
      </View>
      <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </View>
  );
}

export function Button({ label, onPress, disabled, secondary }: {
  label: string; onPress: () => void; disabled?: boolean; secondary?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.85}
      accessibilityRole="button"
      style={[ui.button, secondary && ui.buttonSecondary, disabled && { opacity: 0.5 }]}
    >
      <Text style={[ui.buttonText, secondary && { color: Colors.primary }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export const Loading = () => <ActivityIndicator size="large" color={Colors.primary} style={{ marginTop: 40 }} />;

export function Empty({ text }: { text: string }) {
  return (
    <View style={ui.empty}>
      <Package size={32} color={Colors.textSecondary} />
      <Text style={ui.muted}>{text}</Text>
    </View>
  );
}

export function ProductLine({ order }: { order: Order }) {
  return (
    <View style={ui.productLine}>
      {order.product.imageUrl ? (
        <Image source={{ uri: order.product.imageUrl }} style={ui.thumb} />
      ) : (
        <View style={[ui.thumb, ui.thumbEmpty]}><Package size={20} color={Colors.textSecondary} /></View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={ui.strong} numberOfLines={2}>{order.product.name}</Text>
        <Text style={ui.muted}>Qty {order.quantity} · {rupees(order.total)}</Text>
      </View>
    </View>
  );
}

export function OrderRow({ order, onPress }: { order: Order; onPress: () => void }) {
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.85} style={ui.card}>
      <ProductLine order={order} />
      <View style={ui.between}>
        <Text style={ui.muted}>{shortId(order._id)} · {day(order.createdAt)}</Text>
        <StatusBadge status={order.status} />
      </View>
    </TouchableOpacity>
  );
}

export const ui = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 14 },
  back: { padding: 4 },
  title: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  content: { padding: 16, paddingBottom: 120, gap: 12, width: '100%', maxWidth: 640, alignSelf: 'center' },
  card: { backgroundColor: Colors.surface, borderRadius: 14, padding: 14, gap: 10, borderWidth: 1, borderColor: Colors.border },
  cardOn: { borderColor: Colors.primary, borderWidth: 2 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  strong: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  body: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.text },
  muted: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.textSecondary },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { fontFamily: Fonts.semiBold, fontSize: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  chipOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.text },
  button: { backgroundColor: Colors.primary, borderRadius: 12, paddingVertical: 14, paddingHorizontal: 16, alignItems: 'center' },
  buttonSecondary: { backgroundColor: Colors.primaryLight10 },
  buttonText: { fontFamily: Fonts.bold, fontSize: 15, color: '#fff' },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: 10, padding: 12, fontFamily: Fonts.regular, fontSize: 14, color: Colors.text, backgroundColor: Colors.surface },
  productLine: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  thumb: { width: 56, height: 56, borderRadius: 10, backgroundColor: Colors.backgroundGrey },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 48 },
});
