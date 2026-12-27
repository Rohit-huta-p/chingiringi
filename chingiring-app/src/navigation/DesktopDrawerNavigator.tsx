import 'react-native-gesture-handler';
import { createDrawerNavigator } from '@react-navigation/drawer';
import { Colors } from '../constants/theme';
import { Sidebar } from '../components/Sidebar';
import { SettingsScreen } from '../screens/Dashboard/SettingsScreen';
import { HomeScreen } from '../screens/Dashboard/HomeScreen';
import { MobileVideosScreen } from '../screens/Dashboard/MobileVideosScreen';
import { DealsListScreen } from '../screens/Dashboard/DealsListScreen';
import { WalletScreen } from '../screens/Dashboard/WalletScreen';
import { ReferScreen } from '../screens/Dashboard/ReferScreen';
import { ProfileScreen } from '../screens/Dashboard/ProfileScreen';
import { EditProfileScreen } from '../screens/Dashboard/EditProfileScreen';
import { MyAddressScreen } from '../screens/Dashboard/MyAddressScreen';
import { AddEditAddressScreen } from '../screens/Dashboard/AddEditAddressScreen';
import { TransactionHistoryScreen } from '../screens/Dashboard/TransactionHistoryScreen';
import { ProductDetailScreen } from '../screens/Dashboard/ProductDetailScreen';
import { MyVideosScreen } from '../screens/Dashboard/MyVideosScreen';
import { VideoScreen } from '../screens/Dashboard/VideoScreen';
import { BlockedAccountsScreen } from '../screens/Dashboard/BlockedAccountsScreen';
import { CategoryProductsScreen } from '../screens/Dashboard/CategoryProductsScreen';
import { NotificationsScreen } from '../screens/Dashboard/NotificationsScreen';
import { OfflineStoresScreen } from '../screens/Dashboard/OfflineStoresScreen';
import { StoreDetailScreen } from '../screens/Dashboard/StoreDetailScreen';
import { AboutScreen } from '../screens/Dashboard/AboutScreen';
import { ViewerScreen } from '../screens/Live/ViewerScreen';
import { SellerProfileScreen } from '../screens/Seller/SellerProfileScreen';
import { useUIStore } from '../store/uiStore';
import { CheckoutScreen } from '../screens/Orders/CheckoutScreen';
import { OrderDetailScreen } from '../screens/Orders/OrderDetailScreen';
import { MyOrdersScreen } from '../screens/Orders/OrderListScreens';

const Drawer = createDrawerNavigator();

export default function DesktopDrawerNavigator() {
  const isSidebarCollapsed = useUIStore((state) => state.isSidebarCollapsed);

  return (
    <Drawer.Navigator
      initialRouteName="Home"
      // Without this the drawer defaults to `firstRoute`: navigating between
      // sibling screens (e.g. Profile → EditProfile) keeps the router's history
      // length constant, so React Navigation's web integration REPLACES the URL
      // instead of pushing it. The browser Back button then skips the previous
      // screen and jumps straight to Home. `history` accumulates visited routes
      // so each navigation pushes a real history entry → Back/Forward is
      // historical. (No effect on native, where there's no browser history.)
      backBehavior="history"
      drawerContent={(props) => <Sidebar {...props} />}
      screenOptions={{
        drawerType: 'permanent',
        headerShown: false,
        drawerStyle: {
          width: isSidebarCollapsed ? 80 : 250,
          backgroundColor: Colors.surface,
          borderRightWidth: 1,
          borderRightColor: Colors.border,
        },
      }}
    >
      <Drawer.Screen name="Home" component={HomeScreen} />
      <Drawer.Screen name="Videos" component={MobileVideosScreen} />
      <Drawer.Screen name="Deals" component={DealsListScreen} />
      <Drawer.Screen name="Wallet" component={WalletScreen} />
      <Drawer.Screen name="Referrals" component={ReferScreen} />
      <Drawer.Screen name="OfflineStores" component={OfflineStoresScreen} />
      <Drawer.Screen name="Notifications" component={NotificationsScreen} />
      <Drawer.Screen name="Settings" component={SettingsScreen} />
      <Drawer.Screen name="Checkout" component={CheckoutScreen} />
      <Drawer.Screen name="OrderDetail" component={OrderDetailScreen} />
      <Drawer.Screen name="MyOrders" component={MyOrdersScreen} />
      <Drawer.Screen name="About" component={AboutScreen} />
      <Drawer.Screen name="Profile" component={ProfileScreen} />
      <Drawer.Screen name="EditProfile" component={EditProfileScreen} />
      <Drawer.Screen name="MyAddress" component={MyAddressScreen} />
      <Drawer.Screen name="AddEditAddress" component={AddEditAddressScreen} />
      <Drawer.Screen name="TransactionHistory" component={TransactionHistoryScreen} />
      <Drawer.Screen name="MyVideos" component={MyVideosScreen} />
      <Drawer.Screen name="ProductDetail" component={ProductDetailScreen} />
      <Drawer.Screen name="StoreDetail" component={StoreDetailScreen} />
      <Drawer.Screen name="Video" component={VideoScreen} />
      <Drawer.Screen name="BlockedAccounts" component={BlockedAccountsScreen} />
      <Drawer.Screen name="CategoryProducts" component={CategoryProductsScreen} />
      {/* v2 live screens — reachable from the Live toggle in OfflineStores */}
      <Drawer.Screen name="ViewerScreen" component={ViewerScreen} />
      <Drawer.Screen name="SellerProfile" component={SellerProfileScreen} />
    </Drawer.Navigator>
  );
}
