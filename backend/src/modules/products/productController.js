import Product from './productModel.js';
import { purchaseBlocker } from '../orders/purchasable.js';
import { loadCheckoutConfig, isCheckoutReady } from '../payments/checkoutService.js';
import Store from '../stores/storeModel.js';
import { merchantFromUrl } from '../../utils/merchant.js';
import { buildSearchPipeline } from './searchPipeline.js';
import SearchQuery from '../search/searchQueryModel.js';

// @desc    Get all products (public — only active)
// @route   GET /api/products
// @access  Public
export const getProducts = async (req, res) => {
  const {
    page = 1,
    limit = 12,
    category,
    search,
    storeId,
    featured,
    sort = null,          // null → relevance when searching, newest otherwise
    minPrice,
    maxPrice,
    minCoins,
    maxCoins,
    minRating,
    minDiscount,
  } = req.query;

  const num = (v) => (v === undefined || v === '' ? undefined : Number(v));

  const opts = {
    search: search?.trim() || undefined,
    category: category || undefined,
    storeId: storeId || undefined,
    featured: featured === 'true',
    sort: sort || null,
    minPrice:    num(minPrice),
    maxPrice:    num(maxPrice),
    minCoins:    num(minCoins),
    maxCoins:    num(maxCoins),
    minRating:   num(minRating),
    minDiscount: num(minDiscount),
    page:  Math.max(1, Number(page) || 1),
    limit: Math.max(1, Number(limit) || 12),
  };

  const pipeline = buildSearchPipeline(opts);

  let result;
  try {
    [result] = await Product.aggregate(pipeline);
  } catch (err) {
    // Atlas Search index missing or unavailable — degrade to $text search.
    // The $text index is kept on the schema specifically for this fallback.
    // Atlas-specific errors: local rejection of $search stage, mongot remote error,
    // or "index not found" (the production deploy-gate failure). All other errors
    // (timeouts, disk, schema) are real — rethrow them.
    const isAtlasErr = opts.search && (
      err.message?.includes('$search') ||
      err.message?.includes('mongot') ||
      err.message?.includes('Search index') ||
      err.message?.includes('search index') ||   // lowercase variant from some driver versions
      err.message?.includes('autocomplete') ||   // autocomplete field not mapped in Atlas index
      err.code === 40324   // Unrecognized pipeline stage name: '$search'
    );
    if (isAtlasErr) {
      console.error('[search] Atlas Search unavailable, degrading to $text:', err.message);
      const degradedOpts = { ...opts, search: undefined };
      const degradedPipeline = buildSearchPipeline(degradedOpts);
      // Add $text match manually at the front
      const textMatch = { isActive: true, $text: { $search: opts.search } };
      degradedPipeline.unshift({ $match: textMatch });
      [result] = await Product.aggregate(degradedPipeline);
    } else {
      throw err;
    }
  }

  const products = result?.products ?? [];
  const total    = result?.total?.[0]?.count ?? 0;

  // $text safety-net: Atlas returned 0 results without an error (index built but document
  // not yet synced, or index misconfigured). Fall back to MongoDB's own $text index
  // so the user sees results while Atlas catches up.
  if (result && result.total?.[0]?.count === 0 && opts.search) {
    try {
      const textOpts = { ...opts, search: undefined };
      const textPipeline = buildSearchPipeline(textOpts);
      const textMatch = { isActive: true, $text: { $search: opts.search } };
      textPipeline.unshift({ $match: textMatch });
      const [textResult] = await Product.aggregate(textPipeline);
      if ((textResult?.total?.[0]?.count ?? 0) > 0) {
        console.warn('[search] Atlas returned 0 — using $text fallback for:', opts.search);
        result = textResult;
      }
    } catch {
      // $text unavailable or index missing — keep Atlas's 0-result response
    }
  }

  // Near-miss: if the filtered search returned nothing, run the same Atlas query
  // WITHOUT the non-search filters (drop category, price, coins, rating, discount).
  // Returns up to 6 products so the user sees something instead of a blank page.
  // Runs server-side in the same request — no second round-trip from the client.
  let nearMisses = [];
  const hasFilters = !!(opts.category || opts.minPrice != null || opts.maxPrice != null ||
    opts.minCoins != null || opts.maxCoins != null || opts.minRating != null || opts.minDiscount != null);
  if (total === 0 && opts.search && hasFilters) {
    try {
      const nearPipeline = buildSearchPipeline({
        search: opts.search,
        sort: null,     // relevance order
        page: 1,
        limit: 6,
        // intentionally no category / price / coins / rating / discount
      });
      const [nearResult] = await Product.aggregate(nearPipeline);
      nearMisses = nearResult?.products ?? [];
    } catch {
      // near-miss failure is non-fatal; empty array is fine
    }
  }

  // Demand log — fire-and-forget. A failure here must never affect the response.
  if (opts.search && opts.page === 1 && opts.search.trim().length >= 3) {
    const q = opts.search.toLowerCase().replace(/\s+/g, ' ').trim();
    SearchQuery.findOneAndUpdate(
      { q },
      { $inc: { count: 1 }, $set: { lastResultCount: total, lastSeenAt: new Date() } },
      { upsert: true, new: false },
    ).catch(() => {});
  }

  res.status(200).json({
    status: 'success',
    data: {
      products,
      nearMisses,
      pagination: {
        page:  opts.page,
        limit: opts.limit,
        total,
        pages: Math.ceil(total / opts.limit),
      },
    },
  });
};

// @desc    Get featured products
// @route   GET /api/products/featured
// @access  Public
export const getFeaturedProducts = async (req, res) => {
  const products = await Product.find({ isActive: true, isFeatured: true })
    .sort('-createdAt')
    .limit(12)
    .lean();

  res.status(200).json({ status: 'success', data: { products } });
};

// @desc    Get single product
// @route   GET /api/products/:id
// @access  Public
export const getProduct = async (req, res) => {
  const product = await Product.findById(req.params.id).lean();

  if (!product) {
    res.status(404);
    throw new Error('Product not found');
  }

  // Attach the seller store that posted this product — powers the "Sold by"
  // attribution card + buy-method line on the buyer product page.
  if (product.storeId) {
    const store = await Store.findById(product.storeId)
      .select('name shortName logoUrl isVerified slug')
      .lean();
    if (store) product.store = store;
  }

  // Whether the app should offer in-app checkout for this product.
  const checkout = await loadCheckoutConfig();
  const fullStore = product.storeId
    ? await Store.findById(product.storeId).select('isActive ownerId').lean()
    : null;
  product.canCheckout = isCheckoutReady(checkout) && !purchaseBlocker(product, fullStore);

  res.status(200).json({ status: 'success', data: { product } });
};

// @desc    Create product (admin only)
// @route   POST /api/products
// @access  Private/Admin
export const createProduct = async (req, res) => {
  // Auto-fill the store from the buy link when the admin left it blank.
  if (!req.body.merchant && req.body.affiliateUrl) {
    req.body.merchant = merchantFromUrl(req.body.affiliateUrl);
  }
  const product = await Product.create(req.body);
  res.status(201).json({ status: 'success', data: { product } });
};

// @desc    Bulk-create products (admin only) — CSV/paste import + paste-many links
// @route   POST /api/products/bulk
// @access  Private/Admin
export const bulkCreateProducts = async (req, res) => {
  const items = Array.isArray(req.body?.products) ? req.body.products : [];
  if (!items.length) {
    res.status(400);
    throw new Error('products[] is required');
  }
  if (items.length > 500) {
    res.status(400);
    throw new Error('Max 500 products per import');
  }

  // Validate + normalise each row. Rows that fail (no name / bad price) are
  // reported by index instead of aborting the whole batch. imageUrl/mobileImageUrl
  // mirror gallery[0] exactly like the single-create form does.
  const docs = [];
  const errors = [];
  items.forEach((p, i) => {
    const name = String(p?.name ?? '').trim();
    const price = Number(p?.price);
    if (!name) return errors.push({ row: i, error: 'name is required' });
    if (!Number.isFinite(price) || price < 0) return errors.push({ row: i, error: 'price must be a number ≥ 0' });

    const images = (Array.isArray(p.images) ? p.images : []).map((u) => String(u).trim()).filter(Boolean);
    const mobileImages = (Array.isArray(p.mobileImages) ? p.mobileImages : []).map((u) => String(u).trim()).filter(Boolean);
    const affiliateUrl = String(p.affiliateUrl ?? '').trim();
    const merchant = String(p.merchant ?? '').trim() || merchantFromUrl(affiliateUrl);
    docs.push({
      name,
      description: String(p.description ?? '').trim(),
      category: String(p.category ?? '').trim(),
      price,
      mrp: Number(p.mrp) > 0 ? Number(p.mrp) : 0,
      merchant,
      affiliateUrl,
      images,
      imageUrl: images[0] ?? String(p.imageUrl ?? '').trim(),
      mobileImages,
      mobileImageUrl: mobileImages[0] ?? String(p.mobileImageUrl ?? '').trim(),
      rating: Math.max(0, Math.min(5, Number(p.rating) || 0)),
      ratingCount: Math.max(0, Math.round(Number(p.ratingCount) || 0)),
    });
  });

  let created = 0;
  if (docs.length) {
    const inserted = await Product.insertMany(docs, { ordered: false });
    created = inserted.length;
  }

  res.status(201).json({
    status: 'success',
    data: { received: items.length, created, failed: errors.length, errors },
  });
};

// @desc    Update product (admin only)
// @route   PUT /api/products/:id
// @access  Private/Admin
export const updateProduct = async (req, res) => {
  const product = await Product.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true,
  });

  if (!product) {
    res.status(404);
    throw new Error('Product not found');
  }

  res.status(200).json({ status: 'success', data: { product } });
};

// @desc    Delete product (admin only)
// @route   DELETE /api/products/:id
// @access  Private/Admin
export const deleteProduct = async (req, res) => {
  const product = await Product.findByIdAndDelete(req.params.id);

  if (!product) {
    res.status(404);
    throw new Error('Product not found');
  }

  res.status(200).json({ status: 'success', message: 'Product deleted' });
};

// ── Seller-scoped product writes (own store only) ────────────────────────────
// Fields a seller may set on their own products. Everything else on the schema
// (merchant, rating, isFeatured, storeId, sold, coinsPrice, isActive) is
// admin-controlled or computed, and is ignored on seller writes.
const SELLER_PRODUCT_FIELDS = [
  'name', 'description', 'category', 'price', 'mrp',
  'imageUrl', 'mobileImageUrl', 'images', 'mobileImages', 'affiliateUrl',
  'buyViaChat',
];

function pickSellerFields(body = {}) {
  const out = {};
  for (const k of SELLER_PRODUCT_FIELDS) if (k in body) out[k] = body[k];
  // Keep the cover mirror consistent (imageUrl mirrors images[0]).
  if (Array.isArray(out.images) && out.images.length && !out.imageUrl) out.imageUrl = out.images[0];
  if (Array.isArray(out.mobileImages) && out.mobileImages.length && !out.mobileImageUrl) {
    out.mobileImageUrl = out.mobileImages[0];
  }
  return out;
}

// Resolve the caller's own store (one store per seller) or 403.
async function ownStoreOr403(req, res) {
  const store = await Store.findOne({ ownerId: req.user._id });
  if (!store) {
    res.status(403);
    throw new Error('Create your store before managing products.');
  }
  return store;
}

// @desc    Seller creates a product on their own store
// @route   POST /api/products/mine
// @access  Private (seller)
export const createMyProduct = async (req, res) => {
  const store = await ownStoreOr403(req, res);
  const fields = pickSellerFields(req.body);
  if (!fields.name || fields.price == null) {
    res.status(400);
    throw new Error('name and price are required.');
  }
  const product = await Product.create({ ...fields, storeId: store._id });
  res.status(201).json({ status: 'success', data: { product } });
};

// @desc    Seller updates one of their own products
// @route   PUT /api/products/mine/:id
// @access  Private (seller)
export const updateMyProduct = async (req, res) => {
  const store = await ownStoreOr403(req, res);
  const product = await Product.findOne({ _id: req.params.id, storeId: store._id });
  if (!product) {
    res.status(404);
    throw new Error('Product not found.');
  }
  Object.assign(product, pickSellerFields(req.body));
  await product.save();
  res.status(200).json({ status: 'success', data: { product } });
};

// @desc    Seller deletes one of their own products
// @route   DELETE /api/products/mine/:id
// @access  Private (seller)
export const deleteMyProduct = async (req, res) => {
  const store = await ownStoreOr403(req, res);
  const product = await Product.findOneAndDelete({ _id: req.params.id, storeId: store._id });
  if (!product) {
    res.status(404);
    throw new Error('Product not found.');
  }
  res.status(200).json({ status: 'success', message: 'Product deleted' });
};

// @desc    Admin list (all products, including inactive)
// @route   GET /api/admin/products
// @access  Private/Admin
export const getAllProductsAdmin = async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const search = req.query.search || '';

  const query = search
    ? {
        $or: [
          { name: { $regex: search, $options: 'i' } },
          { description: { $regex: search, $options: 'i' } },
          { category: { $regex: search, $options: 'i' } },
        ],
      }
    : {};

  const [products, total] = await Promise.all([
    Product.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Product.countDocuments(query),
  ]);

  res.json({
    status: 'success',
    data: { products, total, page, pages: Math.ceil(total / limit) },
  });
};
