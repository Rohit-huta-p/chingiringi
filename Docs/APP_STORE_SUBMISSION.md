# Chingiringi — Apple App Store Submission Plan

_Prepared 2026-12-05 against current Apple + Expo docs (sources in §7). App: `chingiring-app/` — Expo SDK 54, RN 0.81, EAS (owner `pratdevix-tech-studios`), bundle `com.chingiringi.app`._

Legend: ✅ done · ⚠️ needs work / verify · ❌ blocker (fails review or breaks) · ❓ your decision

> **Decisions locked 2026-12-05:** (1) Apple Developer account **done & paid**; (2) **iPhone-only** for v1 (`supportsTablet:false`); (3) Google Sign-In → **Option A, hide on iOS** (no Sign in with Apple); (4) age rating **13+**.

---

## 0. TL;DR

- **Build toolchain is fine.** SDK 54's default EAS image is Xcode 26, which satisfies Apple's "build with Xcode 26 / iOS 26 SDK" rule (in force since 28 Apr 2026). No SDK upgrade, as long as we don't pin an old `ios.image` or use `"image":"latest"` (now Xcode 27.1). The iOS 13 min-target rule (Sept 2026) is also met.
- **Biggest unknown: no iOS build has ever been made or run.** Everything iOS (esp. api.video **live broadcasting**, which only has an Android patch) is unverified on a real device. Treat "first iOS build compiles and runs" as task #1.
- **Payments are clean — no In-App Purchase obligation.** Coins are an earn-and-withdraw rewards wallet (money *out* via Cashfree/Razorpay), and physical goods are bought externally on the merchant's site. (The wallet is why the account must be an **Organization** — 3.1.5(i).)
- **Two real code issues:** (1) the **Google Sign-In button shows on iOS but is unconfigured** → decided fix is to **hide it on iOS** (Option A), which also sidesteps Sign in with Apple (4.8); (2) **UGC moderation surfaces** need to cover video/chat, not just live viewers.
- **Account deletion already exists** in-app (Guideline 5.1.1(v) satisfied — pending a backend check).
- The rest is the App Store Connect record, metadata/screenshots, the age-rating + privacy questionnaires, and a reviewer demo account.

Earlier draft note: I first flagged a missing iOS location permission string and SDK-level IAP risk — **both were wrong on inspection** (strings are present; payments are exempt). Corrected below.

---

## 1. Current state (what's already right)

| Item | Status |
|---|---|
| Apple Developer account | ✅ enrolled & paid (confirm Organization tier — §2) |
| Bundle id `com.chingiringi.app` | ✅ set |
| App icon 1024×1024, no alpha | ✅ `assets/icon.png` |
| Xcode 26 / iOS 26 SDK build | ✅ via SDK 54 default image, no action |
| iOS permission strings (camera, mic, photo library, location) | ✅ present in resolved Info.plist (verified via `expo config --type introspect`) — but location text is generic, see §4 |
| Export compliance | ✅ `ITSAppUsesNonExemptEncryption:false` |
| Account deletion in-app | ✅ `Settings → Delete account` (verify backend truly deletes) |
| No In-App Purchase needed | ✅ physical goods external + cash-out wallet |
| Terms accepted at signup | ✅ `AuthParts` "By continuing you agree…" |
| Live viewer Report + Block | ✅ exists (extend to video/chat, §4) |

---

## 2. Requirements to publish (the checklist)

### Account & build
- ✅ **Apple Developer Program — DONE** (enrolled & paid, membership active). _Confirm it's the **Organization** tier — storing a virtual-currency wallet requires it (3.1.5(i)); if it enrolled as Individual, that needs switching._
- ✅ **Xcode 26 / iOS 26 SDK** — met by SDK 54; don't pin an old `ios.image`.
- ⚠️ **iOS signing** — distribution cert + provisioning profile; EAS creates them on first `eas build -p ios` after you log in. No Mac needed (cloud build).
- ⚠️ **APNs key** (you use `expo-notifications`) — EAS manages it during credential setup.

### App Store Connect & submission
- ⚠️ **Create the App Store Connect app record** → gives the numeric **`ascAppId`** EAS Submit needs.
- ⚠️ **EAS Submit config** — `eas.json` `submit.production` is empty `{}`; add an `ios` block (§6).

### Privacy
- ⚠️ **App Privacy details** (ASC questionnaire) — declare: email, phone, name, photos, **precise location**, user content (live video/photos), **identity documents (KYC)**, device IDs, usage data; each with purpose + whether linked to identity. Required to submit.
- ⚠️ **Privacy policy URL** — live (trailing-slash form, see §3 Q7).
- ⚠️ **Privacy manifest** — Expo's own modules ship theirs; for the two native third-party SDKs (**@api.video/react-native-livestream**, **@react-native-google-signin**) Apple may email you after the first upload to add "required-reason" API entries — fixable then, rarely a hard block. (hls.js, mapbox-gl, react-map-gl, socket.io-client are JS-only → no manifest.)

### Guideline compliance
- ⚠️ **1.2 User-Generated Content** — must have: content filtering, a report mechanism + timely response, user blocking, and published contact info. (No EULA or fixed "24-hour" rule in the current text — that's an old myth.) Live viewer report/block exists; extend to videos + chat (§4). If treated as a "creator app," 1.2.1(a) adds an age-restriction mechanism for content above the age rating.
- ✅ **4.8 Login Services — resolved by Option A.** Hiding the Google button on iOS means the app uses only your own account systems there → 4.8 does not apply, **no Sign in with Apple needed**. (Implementation: §4 item 2.)
- ✅ **5.1.1(v)** — account deletion in-app (present).
- ✅ **3.1 Payments** — physical goods consumed outside the app must use non-IAP methods (3.1.3(e)); a cash-out rewards wallet isn't IAP. Keep it that way (see §3 Q5).

### Assets & metadata
- ⚠️ **Screenshots** — iPhone only (iPad dropped). Provide **6.9″ (1320×2868)** and/or **6.3″ (1179×2556)**; a consistent UI scales down from the largest. Min 1 / max 10 per size, no alpha.
- ⚠️ **Listing** — name (≤30), subtitle (≤30), description, keywords (≤100), promotional text, support URL, category (likely **Shopping**; secondary **Social Networking**).
- ✅/⚠️ **Age rating — targeting 13+** (decided). Live feed = the "Social Media" capability → 13+. (If your Terms state a higher minimum age, Apple will make you match it.)
- ❌ **Reviewer demo account + notes** — login is email/password (phone is OTP, which reviewers can't receive). Seed a **buyer** and an **already-KYC-approved seller** email/password account; confirm the video/live **pause flags are OFF** in prod and that a **stream will be live** during review; add notes explaining live + KYC.

### Testing
- ⚠️ **TestFlight** smoke test on a real iPhone before submitting (first-ever iOS build).

---

## 3. Decisions

### Decided (2026-12-05)
1. ✅ **Developer account — DONE.** Enrolled & paid (membership active). _One check: confirm it's the **Organization** tier — the coins wallet requires it (3.1.5(i)); if it enrolled as Individual, switch it._
2. ✅ **iPhone-only for v1** → set `supportsTablet:false` (§4 item 2b). No iPad screenshots or iPad layout work.
3. ✅ **Google Sign-In → Option A** — hide the Google button on iOS (email + phone OTP only). 4.8 does not apply → **no Sign in with Apple**; also removes the broken button.
4. ✅ **Age rating — 13+.** (A higher minimum-age clause in your Terms would force a higher rating.)

### Still open
5. **Payments confirm** — confirm there is truly **no** way to spend real money *inside* the app (no buy-coins, no paid live gifts/tips, no in-app card checkout). Any of those would pull in mandatory IAP.
6. **Live moderation** — can you action reports promptly and show how (admin tooling)? Is **live chat** reportable/mutable, or should it be off for v1? (Memory: chat is unmoderated and there's no admin UI for stream reports.)
7. **Public URLs** — privacy policy + terms are live but **use the trailing-slash form** (`chingiringi.com/privacy-policy/`; the no-slash URL redirects to home). Confirm the **support URL** and `chingiringi.com/delete-account/` resolve. (Desktop-web Settings "Support" links are dead no-ops — mobile is fine.)
8. **Backend cold starts** — Render cold-starts (per memory); a reviewer hitting a 30–60s cold load can reject under 2.1. Warm/upgrade it before review?
9. **Listing copy & screenshots** — draft them myself, or will you supply?

### Questions App Store Connect itself will ask at submission
- **Age-rating questionnaire** — content descriptors + capabilities (User-Generated Content, Messaging/Chat, Social Media, Unrestricted Web Access) with frequency.
- **App Privacy** — which data types you collect, link to identity, and use to track.
- **Export compliance** — already answered (no non-exempt encryption).
- **Content rights** — confirm you have rights to the content shown (UGC/marketplace answer).
- **Advertising identifier (IDFA)** — you don't use ads → No.
- **EU Digital Services Act "trader status"** — required if you distribute in the EU.
- **Territories & price** — free app; which countries (India primary?).

---

## 4. Items to implement (engineering), priority order

> **Shipped 2026-12-05** (on branch `feat/products-redesign`; verified `tsc` clean + `expo config --type introspect`): item 2 (Google gated off iOS), item 2b (`supportsTablet:false`), item 4 (specific location strings). **Note on item 4:** expo-location's Expo plugin force-injects the two "Always" location keys and autolinking re-adds them even after a strip plugin deletes them, so they can't be removed via config. Instead all three strings are now specific (not the vague default) and background location is disabled. Truly removing the Always keys would need a prebuild/dangerous-mod step — not worth it for a foreground-only app. (On-device confirmation of the hidden Google button comes with item 1, the first iOS build.)

1. ❌ **First iOS build + device smoke test** — gates everything. Pre-flight done 2026-12-05:
   - ✅ Broadcaster is correctly platform-split (`LiveStreamView.native.tsx` → real `ApiVideoLiveStreamView`; web gets a null stub), so iOS builds include and mount the native live module.
   - ✅ The portrait fix lives in the **JS** layer (`resolveResolution`, in the api.video patch), so it **applies to iOS too** — not "Android-only" as earlier believed. The patch's Android `.kt` edits are unrelated; no iOS native files are patched.
   - ⚠️ **New Architecture is ON by default (SDK 54).** `@api.video/react-native-livestream@2.0.2` must compile/run under it on iOS. It works on Android, so likely OK via interop, but the iOS compile is the real unknown the build will answer.
   - ⚠️ **iOS encoder must accept portrait 480×848.** The JS patch requests portrait dims; whether the iOS native encoder accepts non-landscape is unverified (same open question that existed for Android).
   - ❌ **BLOCKER — EAS account access.** Logged in as `vcrohithuta` (orgs: `vcrohithuta`, `netsaa`); the project (`owner: pratdevix-tech-studios`, id `d0d7487b…`) is **not accessible** to that login (`eas project:info` → "Entity not authorized"). Must be resolved before any build.

   **Runbook (you run these — the build needs your Apple Developer login and the smoke test needs a physical iPhone; Claude can't enter Apple credentials or drive the device):**
   1. **Fix EAS access:** `eas login` as the account that owns the project (or add `vcrohithuta`/`netsaa` to `pratdevix-tech-studios` in the Expo dashboard). Alternatively re-point the project with `eas init` under your own org — but that mints a new `projectId` + `updates.url`, which affects the EAS Update/OTA setup. Verify with `eas project:info`.
   2. **Register your iPhone** (for internal distribution): `eas device:create`, then follow the on-phone profile install.
   3. **Build:** `eas build --platform ios --profile preview` — first run prompts the Apple login and creates the distribution cert + provisioning profile. ~20–40 min on EAS cloud.
   4. **Install** the finished build on your iPhone (EAS returns a QR/link), then run the smoke test.

   **On-device smoke test:** app launches; **no Google button on the iOS sign-in screen** (confirm it's gone); sign in with **email/password** and with **phone OTP**; the location prompt shows the new specific string; open **Go Live** and start a broadcast → it connects (RTMPS) and the video is **portrait, not squeezed/landscape**; a second device sees the stream; ending the stream is clean; **Settings → Delete account** works.
2. ❌ **Gate Google Sign-In off iOS (Option A, decided).** In `useGoogleSignIn.native.ts` + the auth screens, make the Google button not render / `googleConfigured=false` on iOS so iOS uses email + phone OTP only. Satisfies 4.8 (no Sign in with Apple) and removes the button that currently renders on iOS but fails (no iOS client id / URL scheme).
   - 2b. ✅ **Set `supportsTablet:false`** in `app.json` (iPhone-only, decided) — drops the iPad screenshot + layout requirement.
3. ⚠️ **UGC moderation surfaces (1.2):** ensure report + block exist on **videos, profiles, and chat/comments**, not just live viewers; add/verify admin handling of reports; decide on live-chat moderation (or disable for v1).
4. ⚠️ **Tighten location purpose strings:** resolved Info.plist currently has generic "Allow Chingiringi to access your location" and includes *Always* variants though only foreground is used. Add the `expo-location` plugin config with a specific `locationWhenInUsePermission` and drop the Always strings.
5. ⚠️ **`eas.json` submit block** (§6), once `ascAppId` exists.
6. ⚠️ **Verify backend** actually deletes on `profileAPI.deleteAccount` and that coins can't be topped-up with money (confirms §3 Q5).

The quick, no-regret code changes (items 2, 2b, 4) can land now; items 1/3/5 depend on the account/ASC steps.

---

## 5. Suggested order

1. ✅ You: Apple Developer account done; §3 decisions made (iPhone-only, Option A, 13+).
2. Me: gate Google off iOS (Option A) + `supportsTablet:false` + tighten location strings + UGC surfaces.
3. First `eas build -p ios --profile production` → TestFlight → device smoke test (auth, live, location, delete account).
4. Create ASC app record → get `ascAppId` → add `eas.json` submit block.
5. Fill ASC: privacy details, age rating (13+), screenshots, description, **reviewer demo accounts + notes**, EU trader status, territories.
6. `eas submit -p ios` → submit for review.

---

## 6. `eas.json` iOS submit block (with an EAS-managed API key)

Create the key once with `eas credentials -p ios` (Account Holder/Admin → "App Store Connect API Key" → set up for Submit). Then the profile only needs the app id:

```json
"submit": {
  "production": {
    "ios": {
      "ascAppId": "<numeric App Store Connect app id>"
    }
  }
}
```
(Bring-your-own options exist too — `appleId` + `EXPO_APPLE_APP_SPECIFIC_PASSWORD`, or a team key via `ascApiKeyPath`/`ascApiKeyId`/`ascApiKeyIssuerId`. Needed for CI/non-interactive submits.) No build-profile change for Xcode 26.

---

## 7. Sources (read 2026-12-05)

- Apple App Review Guidelines (1.2, 3.1.x, 3.1.5, 3.2.2, 4.8, 5.1.1(v)) — page "Last Updated October 16, 2026": https://developer.apple.com/app-store/review/guidelines/
- Apple upcoming requirements (Xcode 26 since 28 Apr 2026; iOS 13 target since 9 Sep 2026; iOS 27 SDK from Apr 2027): https://developer.apple.com/news/upcoming-requirements/ and https://developer.apple.com/app-store/submitting/
- Apple screenshot specifications: https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications/
- Apple age ratings (tiers + questionnaire; responses were due 31 Jan 2026): https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating/ and https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions
- Expo — App Store Connect minimum SDK (SDK 54/55 → Xcode 26 by default): https://expo.dev/blog/app-store-connect-minimum-sdk-26
- Expo — EAS Build infrastructure (image aliases): https://docs.expo.dev/build-reference/infrastructure/
- Expo — Submit to the App Store + eas.json submit fields: https://docs.expo.dev/submit/ios/ and https://docs.expo.dev/submit/eas-json/
- Expo — Apple privacy manifest guide: https://docs.expo.dev/guides/apple-privacy/
