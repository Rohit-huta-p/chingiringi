import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Platform, Linking } from 'react-native';
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { ordersAPI } from '../../api/orders';
import { confirmAsync } from '../../utils/dialog';
import { Page, Button, Loading, Empty, ProductLine, StatusBadge, ui, rupees, shortId, day, errorText } from './parts';

export function OrderDetailScreen() {
  const { orderId, autoPay } = useRoute<any>().params ?? {};
  return <Detail key={orderId} orderId={orderId} autoPay={!!autoPay} />;
}

function Detail({ orderId, autoPay }: { orderId?: string; autoPay: boolean }) {
  const navigation = useNavigation<any>();
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const [courier, setCourier] = useState('');
  const [tracking, setTracking] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const openedAt = useRef(Date.now());
  const autoOpened = useRef(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => ordersAPI.get(orderId!),
    enabled: !!orderId,
    // While the buyer is paying, check for the confirmation for up to 5 minutes.
    refetchInterval: (q) =>
      focused && q.state.data?.viewer === 'buyer' && q.state.data.order.status === 'created'
        && Date.now() - openedAt.current < 5 * 60_000
        ? 8000
        : false,
  });

  const order = data?.order;
  const viewer = data?.viewer;
  const payUrl = order?.status === 'created' && viewer === 'buyer' ? order.payment?.linkUrl : undefined;

  const openPayment = useCallback(async () => {
    if (!payUrl) return;
    openedAt.current = Date.now();
    if (Platform.OS === 'web') await Linking.openURL(payUrl);
    else await WebBrowser.openBrowserAsync(payUrl);
    refetch();
  }, [payUrl, refetch]);

  // Native opens the payment page straight away. Browsers block pop-ups that
  // don't come from a tap, so on web the buyer presses the button.
  useEffect(() => {
    if (autoPay && payUrl && Platform.OS !== 'web' && !autoOpened.current) {
      autoOpened.current = true;
      openPayment().catch(() => setError('Couldn’t open the payment page.'));
    }
  }, [autoPay, payUrl, openPayment]);

  if (isLoading) return <Page title="Order"><Loading /></Page>;
  if (!order) return <Page title="Order"><Empty text="Order not found." /></Page>;

  const canAct = viewer === 'seller' || viewer === 'admin';

  const update = async (status: 'shipped' | 'delivered' | 'refunded') => {
    const question = {
      shipped: 'Mark this order as shipped?',
      delivered: 'Mark this order as delivered?',
      refunded: 'Only do this after refunding in the Razorpay dashboard. This does not send money.',
    }[status];
    if (!(await confirmAsync('Please confirm', question))) return;
    setBusy(true);
    setError('');
    try {
      await ordersAPI.updateStatus(order._id, { status, courier, trackingNumber: tracking }, viewer === 'admin');
      await refetch();
      queryClient.invalidateQueries({ queryKey: ['orders'] });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const a = order.address;
  const storeName = typeof order.storeId === 'object' ? order.storeId?.name : undefined;

  return (
    <Page title="Order">
      <View style={ui.card}>
        <View style={ui.between}>
          <Text style={ui.muted}>{shortId(order._id)} · {day(order.createdAt)}</Text>
          <StatusBadge status={order.status} />
        </View>
        <ProductLine order={order} />
        {storeName ? <Text style={ui.muted}>Sold by {storeName}</Text> : null}
        {order.trackingNumber || order.courier ? (
          <Text style={ui.body}>Tracking: {[order.courier, order.trackingNumber].filter(Boolean).join(' · ')}</Text>
        ) : null}
      </View>

      {payUrl ? (
        <View style={ui.card}>
          <Text style={ui.body}>Pay {rupees(order.total)} to place your order. This page updates once payment is confirmed.</Text>
          <Button label="Pay now" onPress={openPayment} />
          <Button secondary label="I’ve paid — check again" onPress={() => refetch()} />
        </View>
      ) : null}

      <View style={ui.card}>
        <Text style={ui.strong}>Delivery address</Text>
        <Text style={ui.body} selectable>
          {a.fullName}, {a.phone}{'\n'}
          {[a.addressLine1, a.addressLine2, a.city, a.state, a.pincode].filter(Boolean).join(', ')}
        </Text>
      </View>

      {canAct && order.sellerAmount !== undefined ? (
        <View style={ui.card}>
          <View style={ui.between}><Text style={ui.body}>Buyer paid</Text><Text style={ui.body}>{rupees(order.total)}</Text></View>
          <View style={ui.between}><Text style={ui.body}>Commission</Text><Text style={ui.body}>{rupees(order.commissionAmount!)}</Text></View>
          <View style={ui.between}><Text style={ui.strong}>Seller’s share</Text><Text style={ui.strong}>{rupees(order.sellerAmount)}</Text></View>
          <Text style={ui.muted}>
            {order.settlement?.settledAt ? `Settled on ${day(order.settlement.settledAt)}` : 'Not settled yet'}
          </Text>
        </View>
      ) : null}

      {canAct && order.status === 'paid' ? (
        <View style={ui.card}>
          <TextInput style={ui.input} placeholder="Courier (optional)" value={courier} onChangeText={setCourier} />
          <TextInput style={ui.input} placeholder="Tracking number (optional)" value={tracking} onChangeText={setTracking} />
          <Button label="Mark as shipped" disabled={busy} onPress={() => update('shipped')} />
        </View>
      ) : null}
      {canAct && order.status === 'shipped' ? (
        <Button label="Mark as delivered" disabled={busy} onPress={() => update('delivered')} />
      ) : null}
      {viewer === 'admin' && ['paid', 'shipped', 'delivered'].includes(order.status) ? (
        <Button secondary label="Mark as refunded" disabled={busy} onPress={() => update('refunded')} />
      ) : null}

      {error ? <Text style={[ui.body, { color: '#b91c1c' }]}>{error}</Text> : null}
      {viewer === 'buyer' && order.status !== 'created' ? (
        <>
          <Text style={ui.muted}>No returns or refunds. Contact support if something is wrong with your order.</Text>
          <Button secondary label="See all my orders" onPress={() => navigation.navigate('MyOrders')} />
        </>
      ) : null}
    </Page>
  );
}
