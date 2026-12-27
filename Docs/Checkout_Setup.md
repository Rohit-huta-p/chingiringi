# Turning on in-app checkout

Checkout is off until step 4. Until then the app behaves as before.

1. **Deploy** the backend and the app. On the API host set `PUBLIC_API_URL` to the API's public address.
2. **Razorpay** (start in test mode): copy the Key ID and Key Secret. Add a webhook to
   `<API address>/api/webhooks/razorpay-payments` with a secret of your choosing and the events
   `payment_link.paid`, `payment_link.expired`, `payment_link.cancelled`.
3. **In the app**, as admin: Orders → Setup. Save the Key ID, Key Secret, webhook secret and commission (default 7%).
4. Switch **Online payment** on. Under Orders → Products, switch on each product to sell.
   Products with a buy link keep opening that link.
5. **Schedule** `npm run cron:reconcile-orders` every hour. It catches payments whose webhook was lost.
6. **Test**: buy once with a test key, check it appears for buyer, seller and admin.

## Before using live keys

- Publish refund, shipping and contact pages. State: no returns; refunds only for undelivered, damaged or wrong items.
- Get Razorpay's written answer on settling sellers' money (Route). See `Payment_Gateway_Analysis.md`, section 3.

## Weekly settlement

Orders → Weekly payouts lists what each seller is owed. "Ready" means delivered (as marked by the seller).
**The app sends no money.** "Mark as paid" only records that you did. Automatic Route settlement is not built.

## Refunds

Refund in the Razorpay dashboard first, then use **Mark as refunded** on the order.

## Not included

Cart, variants, delivery fee, coupons, paying with coins, stock counts.
An approved product stays approved if the seller later edits it.
