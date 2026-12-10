import apiClient from './client';

export interface UserProfile {
  _id: string;
  name: string;
  email?: string;
  phone?: string;
  role: string;
  referralCode?: string;
  avatarUrl?: string;
  isPhoneVerified: boolean;
  isEmailVerified: boolean;
  createdAt: string;
}

export interface Address {
  _id: string;
  userId: string;
  label: 'home' | 'work' | 'other';
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

export const profileAPI = {
  getProfile: async () => {
    const response = await apiClient.get('/api/profile');
    return response.data;
  },

  updateProfile: async (data: { name?: string; email?: string; phone?: string; avatarUrl?: string }) => {
    const response = await apiClient.put('/api/profile', data);
    return response.data;
  },

  deleteAccount: async () => {
    const response = await apiClient.delete('/api/profile');
    return response.data;
  },

  // Email a 6-digit verification code to the account's email.
  sendEmailOtp: async () => {
    const response = await apiClient.post('/api/profile/email/send-otp');
    return response.data;
  },

  // Verify the email with the code → sets isEmailVerified on the account.
  verifyEmailOtp: async (otp: string) => {
    const response = await apiClient.post('/api/profile/email/verify', { otp });
    return response.data;
  },

  // Report another user (abusive chat, bad store conduct). App Store Guideline 1.2.
  // `context` records where it was filed, for the moderator. Throws on failure.
  reportUser: async (
    userId: string,
    reason: string,
    note?: string,
    context: 'chat' | 'profile' | 'comment' | 'livechat' = 'profile',
    evidence?: { text?: string; streamId?: string },
  ) => {
    const response = await apiClient.post(`/api/profile/${userId}/report`, { reason, note, context, evidence });
    return response.data;
  },
};

export const addressAPI = {
  getAddresses: async () => {
    const response = await apiClient.get('/api/addresses');
    return response.data;
  },

  createAddress: async (data: Omit<Address, '_id' | 'userId' | 'isDefault'>) => {
    const response = await apiClient.post('/api/addresses', data);
    return response.data;
  },

  updateAddress: async (id: string, data: Partial<Address>) => {
    const response = await apiClient.put(`/api/addresses/${id}`, data);
    return response.data;
  },

  deleteAddress: async (id: string) => {
    const response = await apiClient.delete(`/api/addresses/${id}`);
    return response.data;
  },

  setDefault: async (id: string) => {
    const response = await apiClient.patch(`/api/addresses/${id}/default`);
    return response.data;
  },
};
