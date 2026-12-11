import { create } from 'zustand';
import { authAPI } from '../api/auth';
import { referralsAPI } from '../api/referrals';
import { clearTokens, getCachedUser, setCachedUser, hasStoredAccessToken, isNative, setStoredReferralCode, setOnForcedSignOut } from '../api/client';
import { unregisterForPush } from '../lib/push';
import { navigationRef } from '../lib/navigationRef';
import type { NotificationPrefs } from '../api/notifications';

export interface UserType {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  role?: 'buyer' | 'seller' | 'admin' | null;
  referralCode?: string;
  avatarUrl?: string;
  isEmailVerified?: boolean;
  notificationPrefs?: NotificationPrefs;
}

interface AuthState {
  isAuthenticated: boolean;
  isReady: boolean;
  user: UserType | null;
  showWelcome: boolean;
  setShowWelcome: (v: boolean) => void;
  dismissWelcome: () => void;
  setRole: (role: UserType['role']) => void;
  // Client-only "shop as a buyer" view mode for sellers (see RootNavigator). Not
  // persisted — a seller relaunching the app lands back in the seller experience.
  viewAsBuyer: boolean;
  setViewAsBuyer: (v: boolean) => void;
  hydrate: () => Promise<void>;
  logout: () => Promise<void>;
  // Referral capture for logged-out guests (lib/referralCapture + ReferralBanner)
  pendingReferralCode: string | null;
  referralBannerDismissed: boolean;
  setPendingReferralCode: (code: string | null) => void;
  dismissReferralBanner: () => void;
  clearPendingReferral: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  isAuthenticated: false,
  isReady: false,
  user: null,
  showWelcome: false,

  // First-sign-in welcome. Set true only on account creation (see backend
  // `isNewUser`), consumed once by WelcomeModal, then dismissed.
  setShowWelcome: (v) => set({ showWelcome: v }),
  dismissWelcome: () => set({ showWelcome: false }),

  // Role selection — called after PATCH /users/me/role confirms the save.
  setRole: (role) => set((state) => ({
    user: state.user ? { ...state.user, role } : null,
  })),

  // Seller "shop as a buyer" view mode (client-only, no backend). The seller keeps
  // role==='seller'; RootNavigator renders the buyer navigator while this is true.
  viewAsBuyer: false,
  setViewAsBuyer: (v) => set({ viewAsBuyer: v }),

  // Referral capture (guest arrives via a referral link). setPending persists via
  // client storage so it survives reload/browse; cleared once applied on signup.
  pendingReferralCode: null,
  referralBannerDismissed: false,
  setPendingReferralCode: (code) => { setStoredReferralCode(code); set({ pendingReferralCode: code }); },
  dismissReferralBanner: () => set({ referralBannerDismissed: true }),
  clearPendingReferral: () => { setStoredReferralCode(null); set({ pendingReferralCode: null, referralBannerDismissed: false }); },

  hydrate: async () => {
    // ─── 1. Offline-first on native: show cached user immediately if token exists ───
    if (isNative) {
      try {
        const tokenExists = await hasStoredAccessToken();
        const cached = await getCachedUser();
        if (tokenExists && cached) {
          // Show user as logged-in right away
          set({ isAuthenticated: true, user: cached, isReady: true });
        }
      } catch {
        // ignore — will fall through to network check
      }
    }

    // ─── 2. Validate with backend (cookies on web, bearer on native) ───
    try {
      const response = await authAPI.getMe();
      if (response?.data?.user) {
        set({ isAuthenticated: true, user: response.data.user, isReady: true });
        // Confirm a pending referral now that we know this is a real app login.
        // Native only — the web client must never call claim (that's the gate).
        // Best-effort: a failure here must never break hydrate.
        if (isNative) { referralsAPI.claim().catch(() => {}); }
        // Refresh cache
        if (isNative) await setCachedUser(response.data.user);
      } else {
        // No user returned — if we had a cached session, keep it (backend issue); otherwise clear
        if (!isNative) {
          set({ isAuthenticated: false, user: null, isReady: true });
        } else {
          set({ isReady: true });
        }
      }
    } catch (err: any) {
      // Network/auth error:
      // - On web: no cookies → not authenticated
      // - On native: a 401/403 means the stored token is genuinely invalid — and
      //   a failed refresh makes the interceptor clear it (see client.ts). Either
      //   signal → finalize logged-out, so protected actions (Follow, Chat, …)
      //   prompt a fresh sign-in instead of firing with no credentials and
      //   hitting "no token attached to cookies". A transient network error
      //   (no response) with the token still present → keep the cached session
      //   (offline-first).
      if (!isNative) {
        set({ isAuthenticated: false, user: null, isReady: true });
      } else {
        const status = err?.status ?? err?.response?.status;
        const authFailed = status === 401 || status === 403;
        const stillHasToken = await hasStoredAccessToken().catch(() => false);
        set((state) => (state.isAuthenticated && stillHasToken && !authFailed)
          ? { isReady: true }
          : { isAuthenticated: false, user: null, isReady: true });
      }
    }
  },

  logout: async () => {
    try {
      await authAPI.logout();
    } catch (err: any) {
      console.warn('Backend logout failed', err.message);
    }
    // Unregister the push token while the auth token is still present (the
    // DELETE call needs it) — best-effort, cannot throw into logout.
    await unregisterForPush();
    // Clear stored tokens + cached user (native) and purge state
    await clearTokens();
    set({ isAuthenticated: false, user: null, showWelcome: false, viewAsBuyer: false });
    // Land on Home: reset to the root's first route — "Home" on the desktop
    // drawer, "MainTabs" (initial tab Home) on the mobile stack. Covers every
    // caller (logout buttons + delete-account) in one place. Admin logout
    // swaps the whole navigator anyway, so the reset there is harmless.
    if (navigationRef.isReady()) {
      const name = navigationRef.getRootState()?.routeNames?.[0];
      if (name) navigationRef.resetRoot({ index: 0, routes: [{ name }] });
    }
  },
}));

// Mid-session hardening: when the API client force-clears tokens after a
// rejected refresh, mirror it in auth state so the app drops to logged-out
// immediately (the next protected action then prompts a fresh sign-in instead
// of 401ing with no credentials). Registered at module load, before any
// request can trigger it. Pairs with hydrate's boot-time logged-out finalize.
setOnForcedSignOut(() => {
  useAuthStore.setState({ isAuthenticated: false, user: null, showWelcome: false, viewAsBuyer: false });
});
