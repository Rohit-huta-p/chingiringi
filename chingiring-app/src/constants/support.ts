import { Linking } from 'react-native';

/**
 * Single source of truth for how users reach Chingiringi support.
 * The public page (chingiring-app/public/support.html) shows the same email,
 * the company details and the help topics, and is the "Support URL" given to
 * App Store Connect / Google Play.
 */
export const SUPPORT_EMAIL = 'support@chingiringi.com';
export const SUPPORT_URL = 'https://chingiringi.com/support/';

/**
 * Opens the public Support page in the system browser. Prefer this for
 * "Help & Support": it works on devices with no mail account set up, and the
 * page itself carries the email address.
 */
export const openSupportPage = () => Linking.openURL(SUPPORT_URL).catch(() => {});

/** Opens the user's mail app with a message addressed to support. */
export const openSupportEmail = () =>
  Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=Chingiringi%20support`).catch(() => {});
