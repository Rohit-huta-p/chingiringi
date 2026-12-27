import React, { useCallback, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Switch } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ordersAPI, Settlement } from '../../api/orders';
import { adminAPI } from '../../api/admin';
import { confirmAsync, notify } from '../../utils/dialog';
import { Page, OrderRow, Loading, Empty, Button, ui, rupees, day, errorText } from './parts';

const TABS = ['Orders', 'Weekly payouts', 'Products', 'Setup'] as const;

export function AdminOrdersScreen() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Orders');
  return (
    <Page title="Orders">
      <View style={ui.wrap}>
        {TABS.map((t) => (
          <TouchableOpacity key={t} style={[ui.chip, tab === t && ui.chipOn]} onPress={() => setTab(t)}>
            <Text style={[ui.chipText, tab === t && { color: '#fff' }]}>{t}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {tab === 'Orders' ? <AllOrders /> : null}
      {tab === 'Weekly payouts' ? <Payouts /> : null}
      {tab === 'Products' ? <Approvals /> : null}
      {tab === 'Setup' ? <Setup /> : null}
    </Page>
  );
}

function AllOrders() {
  const navigation = useNavigation<any>();
  const { data, isLoading, refetch } = useQuery({ queryKey: ['orders', 'admin'], queryFn: ordersAPI.adminList });
  useFocusEffect(useCallback(() => { refetch(); }, [refetch]));
  if (isLoading) return <Loading />;
  if (!data?.length) return <Empty text="No paid orders yet." />;
  return (
    <>
      {data.map((o) => (
        <OrderRow key={o._id} order={o} onPress={() => navigation.navigate('OrderDetail', { orderId: o._id })} />
      ))}
    </>
  );
}

function Payouts() {
  const { data, isLoading, refetch } = useQuery({ queryKey: ['orders', 'settlements'], queryFn: ordersAPI.settlements });
  const [refs, setRefs] = useState<Record<string, string>>({});
  if (isLoading) return <Loading />;
  if (!data?.length) return <Empty text="Nothing is owed to sellers." />;

  const settle = async (row: Settlement, reference: string) => {
    const ok = await confirmAsync(
      'Record as paid?',
      `${rupees(row.ready)} to ${row.storeName}. This only records it — send the money yourself first.`,
    );
    if (!ok) return;
    try {
      await ordersAPI.markSettled(row.readyOrderIds, reference);
      refetch();
    } catch (e) {
      notify('Couldn’t save', errorText(e));
    }
  };

  return (
    <>
      <Text style={ui.muted}>“Ready” counts delivered orders. “Waiting” counts orders not yet delivered.</Text>
      {data.map((row) => {
        const key = `${row.storeId}|${row.week}`;
        return (
          <View key={key} style={ui.card}>
            <View style={ui.between}>
              <Text style={ui.strong}>{row.storeName}</Text>
              <Text style={ui.muted}>Week of {day(row.week)}</Text>
            </View>
            {row.phone ? <Text style={ui.muted} selectable>{row.phone}</Text> : null}
            <Text style={ui.body}>Ready {rupees(row.ready)} · Waiting {rupees(row.waiting)}</Text>
            {row.readyOrderIds.length ? (
              <>
                <TextInput
                  style={ui.input}
                  placeholder="Transaction reference (optional)"
                  value={refs[key] ?? ''}
                  onChangeText={(v) => setRefs((r) => ({ ...r, [key]: v }))}
                />
                <Button secondary label={`Mark ${rupees(row.ready)} as paid`} onPress={() => settle(row, refs[key] ?? '')} />
              </>
            ) : null}
          </View>
        );
      })}
    </>
  );
}

function Approvals() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['orders', 'approvals', search],
    queryFn: () => adminAPI.getProducts({ search, limit: 50 }),
  });
  const products: any[] = data?.data?.products ?? [];

  const toggle = async (id: string, sellable: boolean) => {
    try {
      await adminAPI.updateProduct(id, { sellable });
      queryClient.invalidateQueries({ queryKey: ['orders', 'approvals'] });
    } catch (e) {
      notify('Couldn’t update', errorText(e));
    }
  };

  return (
    <>
      <Text style={ui.muted}>Switched on = buyers can pay for it in the app. Products with a buy link keep using the link.</Text>
      <TextInput style={ui.input} placeholder="Search products" value={search} onChangeText={setSearch} />
      {isLoading ? <Loading /> : null}
      {products.map((p) => (
        <View key={p._id} style={[ui.card, ui.between]}>
          <View style={{ flex: 1 }}>
            <Text style={ui.strong}>{p.name}</Text>
            <Text style={ui.muted}>{rupees(p.price)}{p.affiliateUrl ? ' · has a buy link' : ''}</Text>
          </View>
          <Switch value={!!p.sellable} onValueChange={(v) => toggle(p._id, v)} accessibilityLabel={`Sell ${p.name} in app`} />
        </View>
      ))}
    </>
  );
}

function Setup() {
  const { data, isLoading, refetch } = useQuery({ queryKey: ['orders', 'setup'], queryFn: adminAPI.getSettings });
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (isLoading) return <Loading />;
  const s: any = data?.data?.settings ?? {};

  const save = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await adminAPI.updateSettings(body as any);
      setForm({});
      await refetch();
    } catch (e) {
      notify('Couldn’t save', errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const field = (key: string, label: string, placeholder: string, secret = false) => (
    <View style={{ gap: 4 }}>
      <Text style={ui.muted}>{label}</Text>
      <TextInput
        style={ui.input}
        placeholder={placeholder}
        secureTextEntry={secret}
        autoCapitalize="none"
        autoCorrect={false}
        value={form[key] ?? ''}
        onChangeText={(v) => setForm((f) => ({ ...f, [key]: v }))}
      />
    </View>
  );

  const ready = !!(s.razorpayPgKeyId && s.razorpayPgSecretConfigured && s.razorpayPgWebhookConfigured);

  return (
    <>
      <View style={[ui.card, ui.between]}>
        <View style={{ flex: 1 }}>
          <Text style={ui.strong}>Online payment</Text>
          <Text style={ui.muted}>{ready ? 'Keys are saved.' : 'Save all three keys first.'}</Text>
        </View>
        <Switch
          value={!!s.checkoutEnabled}
          disabled={busy || (!ready && !s.checkoutEnabled)}
          onValueChange={(v) => save({ checkoutEnabled: v })}
          accessibilityLabel="Online payment"
        />
      </View>
      <View style={ui.card}>
        {field('razorpayPgKeyId', 'Razorpay Key ID', s.razorpayPgKeyId || 'rzp_test_…')}
        {field('razorpayPgKeySecret', 'Key Secret', s.razorpayPgSecretConfigured ? 'Saved — type to replace' : 'Not set', true)}
        {field('razorpayPgWebhookSecret', 'Webhook secret', s.razorpayPgWebhookConfigured ? 'Saved — type to replace' : 'Not set', true)}
        {field('commissionPercent', 'Commission %', String(s.commissionPercent ?? 7))}
        <Button
          label="Save"
          disabled={busy || !Object.values(form).some((v) => v.trim())}
          onPress={() => save(Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim())))}
        />
        <Text style={ui.muted}>
          In Razorpay, add a webhook to your API address ending in /api/webhooks/razorpay-payments, with the events
          payment_link.paid, payment_link.expired and payment_link.cancelled.
        </Text>
      </View>
    </>
  );
}
