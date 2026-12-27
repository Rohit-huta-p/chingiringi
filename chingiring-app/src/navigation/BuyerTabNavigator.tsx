/**
 * BuyerTabNavigator — 5-tab navigator for users with role === 'buyer'.
 *
 * Adapted from DrawerNavigator's MobileNavigator + MobileTabBar.
 * Active colour: Colors.primary (#4784E2, blue).
 *
 * Tabs: Videos · Stores · Home · Wallet · Profile
 *   - Videos:  MobileVideosScreen
 *   - Stores:  OfflineStoresScreen (nearby stores + Live toggle)
 *   - Home:    MobileHomeScreen (deals/cashback feed; centre anchor tab)
 *   - Wallet:  MobileWalletScreen
 *   - Profile: BuyerProfileScreen
 *
 * All existing stack screens from MobileNavigator are retained so deep-links
 * and push-navigation (StoreDetail, ProductDetail, etc.) keep working.
 */

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Wallet, Store, User, Play, ShoppingBag } from 'lucide-react-native';
import { Colors, Fonts } from '../constants/theme';

// Existing screens reused in tabs
import { MobileHomeScreen } from '../screens/Dashboard/MobileHomeScreen';
import { MobileWalletScreen } from '../screens/Dashboard/MobileWalletScreen';
import { OfflineStoresScreen } from '../screens/Dashboard/OfflineStoresScreen';

// Buyer screens
import { MobileVideosScreen } from '../screens/Dashboard/MobileVideosScreen';
import { BuyerOnboardingScreen } from '../screens/Buyer/BuyerOnboardingScreen';
import { BuyerProfileScreen } from '../screens/Buyer/BuyerProfileScreen';
import { ViewerScreen } from '../screens/Live/ViewerScreen';
import { LiveFeedScreen } from '../screens/Live/LiveFeedScreen';

// Seller public profile (Sprint 5 B2)
import { SellerProfileScreen } from '../screens/Seller/SellerProfileScreen';

// Stack screens (detail views reachable from any tab)
import { MobileEditProfileScreen } from '../screens/Dashboard/MobileEditProfileScreen';
import { MyAddressScreen } from '../screens/Dashboard/MyAddressScreen';
import { MyVideosScreen } from '../screens/Dashboard/MyVideosScreen';
import { AddEditAddressScreen } from '../screens/Dashboard/AddEditAddressScreen';
import { MobileTransactionHistoryScreen } from '../screens/Dashboard/MobileTransactionHistoryScreen';
import { MobileProductDetailScreen } from '../screens/Dashboard/MobileProductDetailScreen';
import { StoreDetailScreen } from '../screens/Dashboard/StoreDetailScreen';
import { MobileSettingsScreen } from '../screens/Dashboard/MobileSettingsScreen';
import { NotificationsScreen } from '../screens/Dashboard/NotificationsScreen';
import { MobileAboutScreen } from '../screens/Dashboard/MobileAboutScreen';
import { MessagesScreen } from '../screens/Messages/MessagesScreen';
import { ChatScreen } from '../screens/Messages/ChatScreen';
import { BlockedAccountsScreen } from '../screens/Dashboard/BlockedAccountsScreen';
import { CategoryProductsScreen } from '../screens/Dashboard/CategoryProductsScreen';
import { LoginScreen } from '../screens/Auth/LoginScreen';
import { SignupScreen } from '../screens/Auth/SignupScreen';
import { CheckoutScreen } from '../screens/Orders/CheckoutScreen';
import { OrderDetailScreen } from '../screens/Orders/OrderDetailScreen';
import { MyOrdersScreen } from '../screens/Orders/OrderListScreens';

// ─── Tab icon map ──────────────────────────────────────────────────────────
// NOTE: the tab *route names* are intentionally kept ('Videos' | 'Stores' |
// 'Home' | 'Wallet' | 'Profile') so deep-links (linking.ts) and every
// navigation.navigate(...) across the app keep resolving. Only the visible
// labels, order, and icons changed:
//   route 'Home'   → label "Products"     (the products / deals feed)
//   route 'Stores' → label "Live Stores"  (centre anchor; store list + live)
const BUYER_TAB_ICON_MAP: Record<string, React.ComponentType<any>> = {
  Videos:  Play,
  Home:    ShoppingBag, // "Products"
  Stores:  Store,       // "Live Stores" (centre)
  Wallet:  Wallet,
  Profile: User,
};

// ─── Custom tab bar (pill design, same as DrawerNavigator MobileTabBar) ───
function BuyerMobileTabBar({ state, descriptors, navigation }: any) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.barOuter, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      <View style={styles.barInner}>
        {state.routes.map((route: any, index: number) => {
          const { options } = descriptors[route.key];
          const label = options.tabBarLabel ?? route.name;
          const isFocused = state.index === index;
          const Icon = BUYER_TAB_ICON_MAP[route.name];
          // Centre "Live Stores" tab gets the raised-circle anchor treatment.
          const isCenter = route.name === 'Stores';

          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!isFocused && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          };

          const iconColor = isFocused ? Colors.primary : '#9ca3af';

          // Centre tab uses the raised-circle treatment (centre visual anchor)
          if (isCenter) {
            return (
              <TouchableOpacity
                key={route.key}
                onPress={onPress}
                activeOpacity={0.85}
                style={styles.tabHome}
              >
                <View style={[styles.homeCircle, isFocused && styles.homeCircleActive]}>
                  {Icon ? <Icon size={22} color={iconColor} strokeWidth={2.2} /> : null}
                </View>
                <Text style={[styles.label, isFocused && styles.labelActive]}>{label}</Text>
              </TouchableOpacity>
            );
          }

          return (
            <TouchableOpacity
              key={route.key}
              onPress={onPress}
              activeOpacity={0.75}
              style={styles.tab}
            >
              <View style={[styles.pill, isFocused && styles.pillActive]}>
                {Icon ? <Icon size={20} color={iconColor} strokeWidth={2} /> : null}
                <Text style={[styles.label, isFocused && styles.labelActive]}>{label}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

// ─── Bottom Tab navigator (5 tabs) ────────────────────────────────────────
const Tab = createBottomTabNavigator();

function BuyerBottomTabs() {
  // App opens on the Live Stores feed (the centre tab), not Products.
  return (
    <Tab.Navigator
      initialRouteName="Stores"
      backBehavior="history"
      tabBar={(props) => <BuyerMobileTabBar {...props} />}
      screenOptions={{ headerShown: false }}
    >
      {/* Order: Videos · Products · Live Stores (centre) · Wallet · Profile.
          Route names stay stable (see BUYER_TAB_ICON_MAP note); only labels + order changed. */}
      <Tab.Screen name="Videos"  component={MobileVideosScreen}  options={{ tabBarLabel: 'Videos' }} />
      <Tab.Screen name="Home"    component={MobileHomeScreen}    options={{ tabBarLabel: 'Products' }} />
      <Tab.Screen name="Stores"  component={OfflineStoresScreen} options={{ tabBarLabel: 'Live Stores' }} />
      <Tab.Screen name="Wallet"  component={MobileWalletScreen}  options={{ tabBarLabel: 'Wallet' }} />
      <Tab.Screen name="Profile" component={BuyerProfileScreen}  options={{ tabBarLabel: 'Profile' }} />
    </Tab.Navigator>
  );
}

// ─── Root stack wrapping the tab navigator + all detail screens ────────────
const Stack = createNativeStackNavigator();

export default function BuyerTabNavigator({ insetTop = true }: { insetTop?: boolean }) {
  // When a seller is "shopping as a buyer", the ViewingAsBuyerBanner above us
  // owns the top safe-area inset (RootNavigator passes insetTop={false}). The
  // native SafeAreaView ignores the JS inset-context override, so we drop the
  // 'top' edge here to avoid a doubled status-bar gap below the banner.
  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: Colors.primaryLight }}
      edges={insetTop ? ['top', 'left', 'right'] : ['left', 'right']}
    >
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="MainTabs"          component={BuyerBottomTabs} />
        <Stack.Screen name="EditProfile"       component={MobileEditProfileScreen} />
        <Stack.Screen name="MyAddress"         component={MyAddressScreen} />
        <Stack.Screen name="MyVideos"          component={MyVideosScreen} />
        <Stack.Screen name="AddEditAddress"    component={AddEditAddressScreen} />
        <Stack.Screen name="TransactionHistory" component={MobileTransactionHistoryScreen} />
        <Stack.Screen name="ProductDetail"     component={MobileProductDetailScreen} />
        <Stack.Screen name="StoreDetail"       component={StoreDetailScreen} />
        <Stack.Screen name="BlockedAccounts"   component={BlockedAccountsScreen} />
        <Stack.Screen name="CategoryProducts"  component={CategoryProductsScreen} />
        <Stack.Screen name="Settings"          component={MobileSettingsScreen} />
        <Stack.Screen name="Notifications"     component={NotificationsScreen} />
        <Stack.Screen name="Messages"          component={MessagesScreen} />
        <Stack.Screen name="Chat"              component={ChatScreen} />
        <Stack.Screen name="Checkout" component={CheckoutScreen} />
        <Stack.Screen name="OrderDetail" component={OrderDetailScreen} />
        <Stack.Screen name="MyOrders" component={MyOrdersScreen} />
        <Stack.Screen name="About"             component={MobileAboutScreen} />
        <Stack.Screen name="BuyerOnboarding"   component={BuyerOnboardingScreen} />
        <Stack.Screen name="ViewerScreen"      component={ViewerScreen} />
        <Stack.Screen name="LiveFeed"          component={LiveFeedScreen} />
        <Stack.Screen name="SellerProfile"     component={SellerProfileScreen} />
        <Stack.Screen
          name="AuthLogin"
          component={LoginScreen}
          options={{ presentation: 'modal' }}
        />
        <Stack.Screen
          name="AuthSignup"
          component={SignupScreen}
          options={{ presentation: 'modal' }}
        />
      </Stack.Navigator>
    </SafeAreaView>
  );
}

// ─── Styles (mirrors DrawerNavigator tabStyles) ───────────────────────────
const styles = StyleSheet.create({
  barOuter: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
    backgroundColor: 'transparent',
  },
  barInner: {
    flexDirection: 'row',
    backgroundColor: '#d8dbe2',
    borderRadius: 28,
    paddingVertical: 6,
    paddingHorizontal: 6,
    alignItems: 'center',
    minHeight: 64,
    overflow: 'visible',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 12,
    elevation: 10,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 18,
    gap: 2,
    minWidth: 56,
    overflow: 'hidden',
  },
  pillActive: {
    backgroundColor: '#ffffff',
  },
  tabHome: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  homeCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#f1f5f9',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: -28,
    marginBottom: 4,
    borderWidth: 4,
    borderColor: '#d8dbe2',
  },
  homeCircleActive: {
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 8,
    elevation: 6,
  },
  label: {
    fontSize: 11,
    fontFamily: Fonts.medium,
    color: '#9ca3af',
  },
  labelActive: {
    color: Colors.primary,
    fontFamily: Fonts.bold,
  },
});
