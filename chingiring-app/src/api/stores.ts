import apiClient from './client';

export interface Store {
  _id: string;
  /** Owner (seller) user id — present on seller-created stores; absent on admin-created ones. */
  ownerId?: string;
  name: string;
  shortName: string;
  slug?: string;
  // Canonical category (STORE_CATEGORIES) or a seller's custom free-text value.
  category: string;
  /** 'physical' = a shop buyers can visit; 'online' = no storefront; 'both'. */
  storeType?: 'physical' | 'online' | 'both';
  description?: string;
  logoUrl?: string;
  images?: string[];
  phone?: string;
  website?: string;
  address: string;
  area?: string;
  city?: string;
  /** Pasted Google Maps link (admin) — backend parses lat/lng from it. */
  mapsUrl?: string;
  /** Parsed from mapsUrl on save; used to place the store's map pin. */
  lat?: number | null;
  lng?: number | null;
  openTime?: string;
  closeTime?: string;
  openDays?: number[];
  /** Computed server-side for display. */
  opensAt?: string;
  isOpen?: boolean;
  /** The public discount the shopper gets. */
  userDiscountPercent: number;
  isActive: boolean;
  isFeatured: boolean;
  isVerified?: boolean;
  rating: number;
  reviewsCount: number;
  // ── admin-only (present only on /api/admin/stores) ──
  platformCommissionPercent?: number;
  maxDiscountCap?: number;
  minBillAmount?: number;
  settlementCycle?: 'weekly' | 'monthly';
  payoutAccount?: { method?: string; upiId?: string; bankName?: string; accountLast4?: string };
  totalGmv?: number;
  totalTxns?: number;
  createdAt?: string;
}

/** Fields a seller may edit on their own store (PATCH /api/stores/mine). */
export interface MyStoreUpdate {
  name?: string;
  shortName?: string;
  category?: string;
  description?: string;
  logoUrl?: string;
  images?: string[];
  phone?: string;
  website?: string;
  address?: string;
  area?: string;
  city?: string;
  openTime?: string;
  closeTime?: string;
  openDays?: number[];
}

export const storesAPI = {
  list: async (params?: {
    page?: number;
    limit?: number;
    category?: string;
    search?: string;
    featured?: string;
    sort?: string;
  }) => {
    const response = await apiClient.get('/api/stores', { params });
    return response.data;
  },

  get: async (id: string) => {
    const response = await apiClient.get(`/api/stores/${id}`);
    return response.data;
  },

  /** Seller: update their own store. */
  updateMine: async (input: MyStoreUpdate) => {
    const response = await apiClient.patch('/api/stores/mine', input);
    return response.data?.data?.store ?? response.data?.store;
  },

  /** Known store categories — canonical suggestions ∪ custom values already in use. */
  getCategories: async (): Promise<string[]> => {
    const response = await apiClient.get('/api/stores/categories');
    return response.data?.data?.categories ?? response.data?.categories ?? [];
  },
};
