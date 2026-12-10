# Google Play Publishing — Chingiringi

> Living checklist for shipping `com.chingiringi.app` to the Play Store.
> Assessed **5 Dec 2026** against Google's own docs (links at the bottom). The Expo app lives in `chingiring-app/`.

---

## ✅ Already handled (verified in repo)

- **Target API 36** — RN 0.81.5 sets `targetSdk/compileSdk = 36` (meets the 31‑Aug‑2026 rule). `android/` is gitignored with no `.easignore`, so EAS prebuilds fresh from `app.json` — the stale native dir does not ship.
- **AAB build** — `eas.json` `playstore` profile is `buildType: app-bundle`. (Don't publish the `production` profile — it's an APK.)
- **Account deletion** — in‑app (`DeleteAccountModal` + `DELETE /profile`) **and** a web flow (`chingiringi.com/delete-account/`, 6‑digit code). `backend/.../scripts/purgeUser.js` purges across all collections and keeps audit rows. Both halves Google requires exist.
- **No Google Play Billing exposure** — coins are **cashback: earned & withdrawn to INR, never sold.** The backend `payments` module is payout/webhook‑only (Razorpay/Cashfree); there is no buy‑coins / top‑up / in‑app‑purchase path. Physical commerce is affiliate/external.
- **Privacy Policy + Terms** written and live. Use the **trailing‑slash** URLs — `/privacy-policy/` works; `/privacy-policy` (no slash) redirects to `/home`. Policy names processors (Cloudinary, Mux, Razorpay, Cashfree, Google).
- **Lean permissions** — camera, mic, photos, notifications. No location, no Advertising ID, no ads SDK.
- **Delivery scaffolding** — fastlane lanes (`validate` / `internal` / `metadata`) wired in `chingiring-app/fastlane/` (needs a Play service‑account key; `fastlane/metadata` is still empty).

---

## 📋 What Google requires in 2026 (from Google's docs)

1. Play Console account ($25 one‑time) + **identity verification** on the account.
2. **Target API 36** for new apps since 31 Aug 2026 — ✅ met.
3. **Closed testing: 12 testers for 14 continuous days** before production — **only for *personal* accounts** created after 13 Nov 2023. **Organization accounts are outside this rule.**
4. Account deletion: in‑app path **+** public web URL submitted in Console — ✅ both exist.
5. Complete store listing, **content rating** (IARC), **Data safety** form, privacy‑policy URL.
6. **First production release is a full rollout** to all users in the chosen countries; staged % rollouts are for *updates* only.
7. **Developer verification** (newer program): if the Play Console identity is verified, Play auto‑registers the app. India enforcement is 2027+, so not a blocker now.

---

## ❓ Open questions (decisions needed)

- [ ] **Play Console account: created? *personal* or *organization*?** Trading as Pratdevix OPC (a company) ⇒ an **org account skips the 12‑testers/14‑day gate** — the biggest schedule lever. (Separate from the EAS owner `pratdevix-tech-studios`.)
- [ ] **Target age rating** to declare — real‑money withdrawals usually mean **18+**.
- [ ] **Store listing locales** — English only, or Hindi/others?
- [ ] Confirm the **`/delete-account/` page works end‑to‑end** in production.
- [ ] Confirm there is **no screen that lets a user buy coins with money** anywhere (keeps us clear of Play Billing — none found).

---

## 🔧 Items to implement / produce

### Config / code
- [ ] **FCM V1 credentials in EAS** — push *is* used (`getExpoPushTokenAsync` in `src/lib/push.ts`), but there's no FCM/`google-services` config ⇒ Android push silently fails in production.
- [ ] **Confirm Play App‑Signing SHA‑1 is on the `3euseboh` Google OAuth client** — Play re‑signs the AAB; if the SHA isn't registered, Google Sign‑In breaks for store builds.
- [ ] Decide delivery: fill `eas.json submit.production` (service‑account + track) **or** use the fastlane lanes. The **first upload must be manual** in the Console regardless.

### Store assets + listing
- [ ] App icon 512×512
- [ ] Feature graphic 1024×500
- [ ] 2–8 framed phone screenshots (raw ones exist in `screenshots/`)
- [ ] Title (≤30), short description (≤80), full description (≤4000), release notes
- [ ] `fastlane supply init`, then populate `chingiring-app/fastlane/metadata/android`

### Console → "App content"
- [ ] **Data safety** form — camera/mic/photos, email/phone, KYC ID+selfie, bank/UPI payout details, videos, chat, push token, + processors (Cloudinary, Mux, MSG91, Razorpay/Cashfree, Google)
- [ ] Content rating (IARC questionnaire)
- [ ] Privacy‑policy URL (`/privacy-policy/`) + account‑deletion URL (`/delete-account/`)
- [ ] Target audience & content
- [ ] **Financial features** declaration
- [ ] Ads = **No**
- [ ] **App access** — provide an **email+password** demo account (OTP won't reach reviewers) for a **buyer** and a **KYC‑approved seller**; make sure `VIDEO_UPLOADS_DISABLED` / `LIVE_STREAMING_DISABLED` are **off** during review. ⚠️ Render cold‑start can stall first load.

### UGC moderation (Play scrutinizes live/UGC apps)
- [ ] Live viewer Report + Block — ✅ done (PR #25); video reports/blocks exist
- [ ] **Live‑chat moderation** — gap
- [ ] **Admin UI to action stream reports** — gap

---

## ▶️ Suggested order

1. Settle account type → finish Play Console identity verification.
2. Confirm the live legal + delete‑account URLs.
3. FCM credentials + Sign‑In SHA.
4. Store assets + listing copy.
5. Build the AAB (`eas build -p android --profile playstore`) → manual first upload to **internal** → complete all App‑content declarations.
6. Internal → (**closed 12×14 if personal**) → production (full first release).

---

## Sources (Google's own pages)

- [Target API level requirements](https://support.google.com/googleplay/android-developer/answer/11926878)
- [Testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465)
- [Account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111)
- [Prepare and roll out a release](https://support.google.com/googleplay/android-developer/answer/9859348)
- [Staged rollouts](https://support.google.com/googleplay/android-developer/answer/6346149)
- [Android developer verification (blog)](https://developer.android.com/blog/posts/android-developer-verification-rolling-out-to-all-developers-on-play-console-and-android-developer-console)
- [User data / Data safety](https://support.google.com/googleplay/android-developer/answer/10144311)
