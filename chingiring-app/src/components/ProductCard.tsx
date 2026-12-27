import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
} from 'react-native';
import { Coins, Star } from 'lucide-react-native';
import { Colors, Fonts } from '../constants/theme';
import type { Product } from '../api/products';
import { cloudinaryFill } from '../utils/cloudinary';

// ─── Helpers ────────────────────────────────────────────────────────────────

function priceFmt(n: number): string {
  return `₹${n.toLocaleString('en-IN')}`;
}

// ─── Product Card ─────────────────────────────────────────────────────────────
// Blinkit-style layout: a compact product photo up top, then a prominent content
// block that leads the card — big price, strike-through MRP + savings, a 2-line
// title and a star rating. Only fields we actually have are rendered; mrp,
// rating and ratingCount are optional, so each of those rows is conditional.

export function ProductCard({
  product,
  width,
  onPress,
}: {
  product: Product;
  width: number;
  onPress: () => void;
}) {
  const rawImage = product.imageUrl || product.mobileImages?.[0] || product.mobileImageUrl;
  // Serve a card-sized thumbnail (~width px), NOT the full original. Native decodes
  // sources at full resolution into memory, so large images (e.g. kids toys at
  // 1500² ≈ 9 MB decoded) fail to load on device and make the grid scroll janky.
  // c_fill at the box size (DPR-capped) → tens of KB, so every image loads fast.
  const gridImage = cloudinaryFill(rawImage, width, width) ?? rawImage;

  const hasMrp = typeof product.mrp === 'number' && product.mrp > product.price;
  const off = hasMrp ? product.mrp! - product.price : 0;
  const hasRating = typeof product.rating === 'number' && product.rating > 0;
  const hasRatingCount = typeof product.ratingCount === 'number' && product.ratingCount > 0;

  return (
    <TouchableOpacity style={[s.card, { width }]} onPress={onPress} activeOpacity={0.85}>
      {/* Smaller photo: a short, light, padded box with the product contained,
          instead of a full-bleed square — so the content below leads the card. */}
      <View style={s.cardImageBox}>
        {gridImage ? (
          <Image source={{ uri: gridImage }} style={s.cardImage} resizeMode="contain" />
        ) : (
          <View style={[StyleSheet.absoluteFillObject, s.cardImageFallback]}>
            <Text style={s.cardImageLetter}>{product.name?.[0] ?? '?'}</Text>
          </View>
        )}
      </View>

      <View style={s.cardBody}>
        {/* Price leads, bigger — strike-through MRP inline, savings below. */}
        <View style={s.priceRow}>
          <Text style={s.cardPrice}>{priceFmt(product.price)}</Text>
          {hasMrp ? <Text style={s.cardMrp}>{priceFmt(product.mrp!)}</Text> : null}
        </View>
        {hasMrp ? <Text style={s.offText}>{priceFmt(off)} OFF</Text> : null}

        <Text style={s.cardTitle} numberOfLines={2}>{product.name}</Text>

        {hasRating ? (
          <View style={s.ratingRow}>
            <Star size={12} color="#F59E0B" fill="#F59E0B" strokeWidth={0} />
            <Text style={s.ratingVal}>{product.rating!.toFixed(1)}</Text>
            {hasRatingCount ? (
              <Text style={s.ratingCount}>({product.ratingCount!.toLocaleString('en-IN')})</Text>
            ) : null}
          </View>
        ) : null}

        {product.coinsPrice > 0 ? (
          <View style={s.coinsPill}>
            <Coins size={11} color={Colors.primary} />
            <Text style={s.coinsPillText}>{product.coinsPrice.toLocaleString('en-IN')} coins</Text>
          </View>
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  // Shorter than the old 1:1 square → the photo is "a bit smaller" and the
  // content block takes over. Light padded box + contained image (Blinkit look).
  cardImageBox: {
    width: '100%',
    aspectRatio: 1.2,
    backgroundColor: Colors.backgroundGrey,
    padding: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardImage: { width: '100%', height: '100%' },
  cardImageFallback: { justifyContent: 'center', alignItems: 'center' },
  cardImageLetter: { fontSize: 28, fontFamily: Fonts.extraBold, color: Colors.primaryLight },

  cardBody: { paddingHorizontal: 10, paddingTop: 9, paddingBottom: 11, gap: 3 },

  priceRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  cardPrice: { fontSize: 18, lineHeight: 20, fontFamily: Fonts.extraBold, color: Colors.text },
  cardMrp: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: Fonts.regular,
    color: Colors.textSecondary,
    textDecorationLine: 'line-through',
  },
  offText: { fontSize: 11.5, fontFamily: Fonts.bold, color: Colors.success },

  // 2 lines reserved (minHeight) so grid rows stay even regardless of title length.
  cardTitle: {
    fontSize: 13,
    lineHeight: 17,
    minHeight: 34,
    marginTop: 2,
    fontFamily: Fonts.bold,
    color: Colors.text,
  },

  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 1 },
  ratingVal: { fontSize: 12, fontFamily: Fonts.bold, color: Colors.text },
  ratingCount: { fontSize: 11.5, fontFamily: Fonts.regular, color: Colors.textSecondary },

  coinsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    alignSelf: 'flex-start',
    marginTop: 4,
    backgroundColor: Colors.primaryLight10,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  coinsPillText: { fontSize: 10.5, fontFamily: Fonts.semiBold, color: Colors.primary },
});
