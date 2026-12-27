/**
 * api/orders.ts — in-app checkout and order tracking.
 * Backend module: backend/src/modules/orders.
 */
import apiClient from './client';

export type OrderStatus = 'created' | 'paid' | 'shipped' | 'delivered' | 'cancelled' | 'refunded';

export interface Order {
  _id: string;
  status: OrderStatus;
  product: { productId: string; name: string; imageUrl?: string; unitPrice: number };
  quantity: number;
  total: number;
  /** Seller and admin views only. */
  commissionAmount?: number;
  sellerAmount?: number;
  settlement?: { settledAt?: string; reference?: string };
  address: {
    fullName: string; phone: string; addressLine1: string; addressLine2?: string;
    city: string; state: string; pincode: string;
  };
  storeId?: { _id: string; name: string } | string | null;
  payment?: { linkUrl?: string; paidAt?: string };
  courier?: string;
  trackingNumber?: string;
  createdAt: string;
}

export interface Settlement {
  storeId: string;
  storeName: string;
  phone: string;
  week: string;
  ready: number;
  waiting: number;
  readyOrderIds: string[];
}

export const ordersAPI = {
  create: async (input: { productId: string; quantity: number; addressId: string }): Promise<Order> =>
    (await apiClient.post('/api/orders', input)).data.data.order,
  mine: async (): Promise<Order[]> => (await apiClient.get('/api/orders')).data.data.orders,
  get: async (id: string): Promise<{ order: Order; viewer: 'buyer' | 'seller' | 'admin' }> =>
    (await apiClient.get(`/api/orders/${id}`)).data.data,
  sellerList: async (): Promise<{ orders: Order[]; toShip: number }> =>
    (await apiClient.get('/api/orders/seller')).data.data,
  updateStatus: async (
    id: string,
    body: { status: 'shipped' | 'delivered' | 'refunded'; courier?: string; trackingNumber?: string },
    asAdmin = false,
  ): Promise<Order> =>
    (await apiClient.patch(`${asAdmin ? '/api/admin/orders' : '/api/orders/seller'}/${id}`, body)).data.data.order,

  adminList: async (): Promise<Order[]> => (await apiClient.get('/api/admin/orders')).data.data.orders,
  settlements: async (): Promise<Settlement[]> =>
    (await apiClient.get('/api/admin/orders/settlements')).data.data.settlements,
  markSettled: async (orderIds: string[], reference: string) =>
    (await apiClient.post('/api/admin/orders/settlements/mark-settled', { orderIds, reference })).data.data,
};
