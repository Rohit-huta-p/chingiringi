# In-app payments: how to replace "Chat to buy" quickly

Analysis date: 24 December 2026. Later decisions (Razorpay, seller ships, 7% commission, no returns) are reflected in `Checkout_Setup.md`, not here. Based on the code at commit `db1a181` and on web research.

## 1. Recommendation

1. Use **hosted checkout through payment links**. The app asks the backend for a link and opens it in the browser. No payment SDK and no new native module.
2. Start with **products Chingiringi sells itself**. Money you collect for your own goods avoids the marketplace settlement rules.
3. Add **seller products** only after the gateway confirms in writing how it will settle to your sellers (section 3). This is the one thing that can block the plan.
4. Use **Cashfree** unless your Razorpay account is already activated for payment collection and Cashfree's is not.
5. Keep chat for questions and price negotiation. Remove it as the only way to pay.

## 2. What you already have

| Piece | State | Where |
|---|---|---|
| Delivery addresses (API and screens) | Built | `backend/src/modules/addresses/`, `MyAddressScreen.tsx` |
| Coupons (CRUD, validate, apply) | Backend built, no buyer UI calls it | `backend/src/modules/coupons/` |
| Raw-body webhooks with signature checks | Built for payouts | `backend/src/app.js`, `modules/payments/` |
| Gateway keys entered in admin settings | Built for payouts | `adminSettingsModel.js` |
| Notifications | Built | `modules/notifications/` |
| Browser opening (`expo-web-browser`) | Installed | `chingiring-app/package.json` |
| Price offers in chat (accept / decline) | Built, no payment behind them | `chatController.js` |
| Orders, checkout, payment collection, refunds | **Missing** | |
| Stock, variants, shipping fee | **Missing** | `productModel.js` |

The Razorpay and Cashfree code today only **sends money out** (withdrawals). Collecting money is a separate product with its own activation, and on Cashfree its own credentials.

What the buyer sees now:

- Product with a buy link: **Buy Now** opens that link.
- No buy link, seller enabled chat: **Chat to buy** (mobile layout).
- Otherwise: only Share. The desktop layout (`ProductDetailScreen.tsx`) has no chat button at all.

## 3. Who is the seller? (decides the design)

| Model | Who receives the money | Effort | Main constraint |
|---|---|---|---|
| **A. Chingiringi sells** | You | Lowest | You handle stock or dropshipping, invoices, delivery, refunds |
| **B. Seller's own payment link** | Seller | No code | No order record in the app, no commission |
| **C. Marketplace split** (Cashfree Easy Split, Razorpay Route) | Split between seller and you | Higher | Seller KYC, tax duties, the RBI rule below |

### The RBI rule to check before model C

Secondary sources report that the RBI Payment Aggregator Directions of 15 September 2025 let a gateway pay a third party on a merchant's instruction only when:

- the merchant has turnover above ₹40 lakh (or exports above ₹5 lakh), and
- the payee is the one that deals with the buyer in that sale.

In this setup Chingiringi would be the merchant and each seller the payee. If Chingiringi is under the threshold, split settlement may not be available to you. I could not open the RBI text (the site is blocked from this session), and the sources do not say how Razorpay or Cashfree apply it. **Ask the gateway this in writing before building model C.** The sources also say a marketplace cannot pool buyers' money in its own account and pay sellers later without the required licence, so do not work around it with your existing payout code.

### Model B works today

`Buy Now` opens whatever URL is in the product's buy link. A seller with their own Razorpay or Cashfree account can paste their payment page URL there, and the chat button is replaced. Limits:

- The app never learns whether the buyer paid.
- The payment page has to collect the delivery address.
- You earn nothing and can't protect the buyer in a dispute.
- A wrong or malicious link sends buyers' money elsewhere, so review these links.

It is a stopgap for a few trusted sellers, not the product.

## 4. Integration method

| Option | Native build needed | Works on web | Notes |
|---|---|---|---|
| **Payment link + browser** (recommended) | No | Yes | One server call returns a URL |
| Gateway React Native SDK | Yes | Needs a separate web path | Smoother in-app experience |
| Hand-made `upi://` link | No | No | No reliable payment confirmation. Avoid |

Because `app.json` uses the `fingerprint` runtime version, a JavaScript-only change can ship by EAS Update to installed builds with a matching fingerprint. Check that your released builds match before relying on this. Move to the native SDK later if drop-off at the browser step is high.

Selling **physical goods** through an outside gateway is what Apple (guideline 3.1.3(e)) and Google Play require; in-app purchase must not be used. Digital goods or coins sold for money would fall under different rules.

## 5. Design for the first release

### Flow

```
Product page -> Buy Now -> pick address -> confirm total
  -> POST /api/orders            (server computes the price, creates order + link)
  -> browser opens hosted page   (UPI, cards, net banking)
  -> gateway webhook             (the only thing that marks an order paid)
  -> app reads GET /api/orders/:id and shows the result
```

### Data

One new `Order` collection:

- `buyerId`, `storeId` (empty for your own products)
- snapshot of product id, name, image, unit price, quantity
- snapshot of the address
- `subtotal`, `discount`, `shippingFee`, `total`
- `status`: `created`, `paid`, `shipped`, `delivered`, `cancelled`, `refunded`
- `gateway`, `gatewayLinkId`, `gatewayPaymentId`, `paidAt`, `trackingNote`

No cart yet. One product per order is enough to replace chat.

### Endpoints

| Method and path | Purpose |
|---|---|
| `POST /api/orders` | Create order and payment link |
| `GET /api/orders`, `GET /api/orders/:id` | Buyer's orders |
| `POST /api/webhooks/payments` | Mark paid (raw body, signature check) |
| `GET /api/admin/orders`, `PATCH /api/admin/orders/:id` | Ship, cancel |
| `POST /api/admin/orders/:id/refund` | Refund through the gateway |

### Rules that protect the money

- Take price, discount and shipping from the database. Accept only product id, quantity, address id and coupon code from the app.
- Verify the webhook signature, then check that the paid amount equals the order total.
- Make the webhook safe to receive twice (change `created` to `paid` in one conditional update).
- Never mark an order paid because the browser returned to the app.
- Expire unpaid links, and reconcile orders still `created` against the gateway.

### Files

Backend (new): `modules/orders/` (model, controller, routes), `modules/payments/checkoutService.js`, tests.

Backend (change): `app.js` (webhook mount), `adminSettingsModel.js` and its controller (collection keys), `productModel.js` (a `sellable` flag, set by admin), `notificationTemplates.js`, `legalDocs.js`.

App (new): `api/orders.ts`, a checkout sheet, a "My orders" screen, an admin orders screen.

App (change): `MobileProductDetailScreen.tsx` and `ProductDetailScreen.tsx`. Button priority: buy link, then in-app checkout if `sellable`, then chat.

### Leave out for now

Cart, variants, coins as payment, coupons, courier integration, automatic stock. Each can follow without reworking the order model. If you add stock early, a single number with an atomic decrement is enough.

## 6. Fix these while doing it

1. **`POST /api/coupons/apply` trusts the app.** It takes `orderValue` and `orderId` from the request and uses up coupon quota. When coupons join checkout, apply them inside order creation and remove this route.
2. **Temporary diagnostic in the Cashfree webhook** (`paymentsController.js`) logs up to 500 characters of the raw request body. Remove it.
3. **The rate limiter runs before the webhook routes** (`app.js`), so a burst of gateway calls could get HTTP 429. Skip it for webhook paths.
4. **Stores keep only the last 4 digits** of a bank account. Seller settlement needs vendor onboarding at the gateway, not this field.

## 7. Cost per order

These rates come from search summaries and secondary sites that disagree in places. Confirm on the gateway's pricing page or in your agreement.

| Item | Reported rate | On a ₹1,000 order |
|---|---|---|
| Cashfree standard fee | 1.95% + 18% GST | about ₹23 |
| Razorpay standard fee | 2% + 18% GST | about ₹23.60 |
| Cashfree Easy Split (model C) | extra 0.2% | about ₹2 before GST |
| Razorpay Route (model C) | 0.1% or 0.25%, sources conflict | ₹1 to ₹2.50 before GST |

- **UPI:** since 15 October 2026, a 0.4% merchant charge (capped at ₹300) is reported for bank-account UPI payments above ₹2,000, free at or below that. Whether a gateway also charges its platform fee on UPI is unclear from the sources.
- **New-account offers:** Cashfree reportedly charges 0% up to ₹20 lakh of sales until 31 March 2027 for sign-ups from 21 July 2026. Razorpay has a smaller offer with unclear terms. An existing payouts account may not qualify.

## 8. Outside the code

These usually take longer than the build, so start them first.

- [ ] Activate payment collection (not only payouts). Cashfree states 24 to 48 working hours after document review.
- [ ] Publish refund, cancellation, shipping and contact pages. Your terms currently leave these to "the respective merchant", which does not work when you are the seller.
- [ ] Confirm GST registration and invoicing for your own sales with a CA.
- [ ] For model C also: GST TCS (reported 0.5%), income-tax TDS (reported 0.1%), and whether each seller needs GST registration. Sources were unclear on the last point.
- [ ] Get sandbox keys and register the webhook URL.
- [ ] Check the backend host stays awake enough to receive webhooks promptly.

## 9. Order of work

| Step | What | Done when |
|---|---|---|
| 0 | Send the gateway the model C question; start activation | Request sent |
| 1 | Order model, checkout service, webhook, tests | Sandbox payment marks an order paid; bad signature and wrong amount are rejected |
| 2 | Checkout sheet, Buy Now logic, My orders | End-to-end sandbox purchase on Android and web |
| 3 | Admin orders, refund, notifications, policy pages | An order can be shipped and refunded |
| 4 | One real low-value purchase and refund, then release | Money arrives and returns |
| 5 | Seller products (model C), "Pay" button on accepted chat offers | Depends on step 0 |

The code for steps 1 to 3 is small: if Claude Code writes it, expect about an hour of working time, plus your testing. The calendar is set by activation, policy pages and any app store release.

## 10. Questions for you

1. Who sells the products that currently use "Chat to buy": you or independent sellers? If mostly sellers, model A alone will not reduce chat much.
2. Which gateway account is already activated for collecting payments?
3. What is Chingiringi's annual turnover, relative to ₹40 lakh?
4. Who ships, and is there a delivery fee?

## Sources

Gateway and RBI official pages could not be opened from this session. Everything below was read as search result summaries.

- RBI directions: [TaxGuru copy](https://taxguru.in/rbi/rbi-regulation-payment-aggregators-directions-2025.html), [Khaitan & Co.](https://www.khaitanco.com/sites/default/files/2025-10/ERGO%20-%20PA%20Master%20Directions%20-%203%20Oct%202025.pdf), [Cyril Amarchand Mangaldas](https://www.cyrilshroff.com/wp-content/uploads/2025/10/Client-Alert-RBI-Introduces-Consolidated-Framework-for-Payment-Aggregators-3.pdf)
- Cashfree: [charges blog](https://www.cashfree.com/blog/payment-gateway-charges-india-free-payment-gateway/), [Easy Split FAQs](https://www.cashfree.com/docs/help/easy-split/faqs/faqs), [onboarding FAQs](https://www.cashfree.com/docs/help/onboarding-related/onboarding-faqs)
- Razorpay: [ScaleSaathi](https://scalesaathi.in/guides/razorpay-charges/), [ProductGrowth](https://productgrowth.in/tools/payments/razorpay/)
- UPI charge: [freefincalc](https://www.freefincalc.net/blog/upi-mdr-charges-2026), [CAclubindia](https://www.caclubindia.com/articles/new-upi-rules-starting-from-15th-october-2026-complete-fee-structure-for-transactions-56345.asp)
- Tax: [EasyEcom](https://www.easyecom.io/resources/blog/tcs-for-ecommerce-sellers), [Patron Accounting](https://www.patronaccounting.com/blog/section-194o-tds-ecommerce-guide)
- App stores: [Apple developer forum quote of 3.1.3(e)](https://developer.apple.com/forums/thread/687921), [Google Play payments policy](https://support.google.com/googleplay/android-developer/answer/9858738?hl=en)
