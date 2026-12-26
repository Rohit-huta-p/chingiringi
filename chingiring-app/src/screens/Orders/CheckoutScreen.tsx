import React, { useState } from 'react';
import { View, Text, Image, TouchableOpacity } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { productsAPI } from '../../api/products';
import { addressAPI } from '../../api/profile';
import { ordersAPI } from '../../api/orders';
import { Page, Button, Loading, Empty, ui, rupees, errorText } from './parts';

export function CheckoutScreen() {
  const productId: string | undefined = useRoute<any>().params?.productId;
  // Drawer screens stay mounted, so start fresh for each product.
  return <Checkout key={productId} productId={productId} />;
}

function Checkout({ productId }: { productId?: string }) {
  const navigation = useNavigation<any>();
  const [quantity, setQuantity] = useState(1);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const productQuery = useQuery({
    queryKey: ['product', productId, 'checkout'],
    queryFn: () => productsAPI.getProduct(productId!),
    enabled: !!productId,
  });
  const addressQuery = useQuery({ queryKey: ['addresses'], queryFn: addressAPI.getAddresses });

  const product = productQuery.data?.data?.product;
  const addresses: any[] = addressQuery.data?.data?.addresses ?? [];
  const addressId = picked ?? addresses.find((a) => a.isDefault)?._id ?? addresses[0]?._id;

  if (productQuery.isLoading || addressQuery.isLoading) return <Page title="Checkout"><Loading /></Page>;
  if (!product || !product.canCheckout) {
    return <Page title="Checkout"><Empty text="This product can’t be bought online right now." /></Page>;
  }

  const pay = async () => {
    if (!addressId) return;
    setBusy(true);
    setError('');
    try {
      const order = await ordersAPI.create({ productId: product._id, quantity, addressId });
      navigation.navigate('OrderDetail', { orderId: order._id, autoPay: true });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Checkout">
      <View style={ui.card}>
        <View style={ui.productLine}>
          {product.imageUrl ? <Image source={{ uri: product.imageUrl }} style={ui.thumb} /> : null}
          <View style={{ flex: 1 }}>
            <Text style={ui.strong}>{product.name}</Text>
            <Text style={ui.muted}>{rupees(product.price)} each</Text>
          </View>
        </View>
        <View style={ui.between}>
          <Text style={ui.body}>Quantity</Text>
          <View style={[ui.wrap, { alignItems: 'center' }]}>
            <TouchableOpacity style={ui.chip} onPress={() => setQuantity((q) => Math.max(1, q - 1))} accessibilityLabel="Fewer">
              <Text style={ui.chipText}>−</Text>
            </TouchableOpacity>
            <Text style={ui.strong}>{quantity}</Text>
            <TouchableOpacity style={ui.chip} onPress={() => setQuantity((q) => Math.min(10, q + 1))} accessibilityLabel="More">
              <Text style={ui.chipText}>+</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <Text style={ui.strong}>Deliver to</Text>
      {addresses.map((a) => (
        <TouchableOpacity key={a._id} style={[ui.card, a._id === addressId && ui.cardOn]} onPress={() => setPicked(a._id)}>
          <Text style={ui.strong}>{a.fullName} · {a.phone}</Text>
          <Text style={ui.muted}>
            {[a.addressLine1, a.addressLine2, a.city, a.state, a.pincode].filter(Boolean).join(', ')}
          </Text>
        </TouchableOpacity>
      ))}
      <Button secondary label="Add a new address" onPress={() => navigation.navigate('AddEditAddress')} />

      <View style={ui.card}>
        <View style={ui.between}>
          <Text style={ui.strong}>Total</Text>
          <Text style={ui.strong}>{rupees(product.price * quantity)}</Text>
        </View>
        <Text style={ui.muted}>
          No returns or refunds. If your order doesn’t arrive, or arrives damaged or wrong, contact support.
        </Text>
      </View>

      {error ? <Text style={[ui.body, { color: '#b91c1c' }]}>{error}</Text> : null}
      <Button label={busy ? 'Starting payment…' : 'Continue to pay'} onPress={pay} disabled={busy || !addressId} />
    </Page>
  );
}
