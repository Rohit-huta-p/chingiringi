/** Why a product can't be bought in-app, or null when it can. */
export function purchaseBlocker(product, store) {
  if (!product.isActive || !product.sellable) return 'This product isn’t available to buy online.';
  if (product.affiliateUrl) return 'This product is sold on another website.';
  if (!(product.price >= 1)) return 'This product has no price.';
  if (product.storeId && (!store || !store.isActive || !store.ownerId)) return 'This store can’t take orders right now.';
  return null;
}
