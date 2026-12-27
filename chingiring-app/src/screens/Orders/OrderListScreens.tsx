import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { ordersAPI, OrderStatus } from '../../api/orders';
import { Page, OrderRow, Loading, Empty, Button, ui } from './parts';

export function MyOrdersScreen() {
  const navigation = useNavigation<any>();
  const { data: orders, isLoading, isError, refetch } = useQuery({ queryKey: ['orders', 'mine'], queryFn: ordersAPI.mine });
  useFocusEffect(useCallback(() => { refetch(); }, [refetch]));

  return (
    <Page title="My Orders">
      {isLoading ? <Loading /> : null}
      {isError ? <Button secondary label="Couldn’t load orders. Retry" onPress={() => refetch()} /> : null}
      {orders && !orders.length ? <Empty text="You haven’t ordered anything yet." /> : null}
      {orders?.map((o) => (
        <OrderRow key={o._id} order={o} onPress={() => navigation.navigate('OrderDetail', { orderId: o._id })} />
      ))}
    </Page>
  );
}

const FILTERS: Array<{ key: OrderStatus; label: string }> = [
  { key: 'paid', label: 'To ship' },
  { key: 'shipped', label: 'Shipped' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'refunded', label: 'Refunded' },
];

export function SellerOrdersScreen() {
  const navigation = useNavigation<any>();
  const [filter, setFilter] = useState<OrderStatus>('paid');
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['orders', 'seller'], queryFn: ordersAPI.sellerList });
  useFocusEffect(useCallback(() => { refetch(); }, [refetch]));
  const shown = data?.orders.filter((o) => o.status === filter) ?? [];

  return (
    <Page title="Orders">
      <View style={ui.wrap}>
        {FILTERS.map((f) => (
          <TouchableOpacity key={f.key} style={[ui.chip, filter === f.key && ui.chipOn]} onPress={() => setFilter(f.key)}>
            <Text style={[ui.chipText, filter === f.key && { color: '#fff' }]}>
              {f.label} ({data?.orders.filter((o) => o.status === f.key).length ?? 0})
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      {isLoading ? <Loading /> : null}
      {isError ? <Button secondary label="Couldn’t load orders. Retry" onPress={() => refetch()} /> : null}
      {data && !shown.length ? <Empty text="No orders here." /> : null}
      {shown.map((o) => (
        <OrderRow key={o._id} order={o} onPress={() => navigation.navigate('OrderDetail', { orderId: o._id })} />
      ))}
    </Page>
  );
}
