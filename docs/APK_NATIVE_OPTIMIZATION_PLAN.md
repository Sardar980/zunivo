# ZUNIVO Android — Genuine APK Optimization & Native/Offline Expansion Plan

**Package:** `com.mobeendigitalsolutions.zunivo` | **Current Release:** `v1.1.0` (`versionCode: 2`, `14.38 MiB` APK / `7.06 MiB` AAB)  
**Policy:** Zero dummy files, zero duplicate assets, zero artificial size padding. Every byte must deliver real user value.

---

## 1. Current Verified APK Composition (`15,075,415 bytes` / `14.38 MiB`)
| Component | Compressed Size | Purpose |
|---|---|---|
| `classes.dex` + `classes2.dex` | `10.54 MiB` | Capacitor 7 runtime, AndroidX AppCompat/WebKit/Core, Material, Firebase Messaging SDK, Kotlin stdlib (`minifyEnabled false`) |
| `resources.arsc` + `res/` | `2.07 MiB` | Adaptive mipmaps (`mdpi`–`xxxhdpi`), splash screens, AndroidX styles & vectors |
| `assets/public/brand/` | `1.35 MiB` | High-resolution dark/light ZUNIVO titanium metallic emblem & feature graphic |
| `assets/public/assets/` | `0.25 MiB` | Code-split React 19 + TypeScript + Supabase + LiveKit bundles (lazy loaded) |

---

## 2. Size Optimization Roadmap (Making Core Smaller & Faster)
1. **Enable R8 Code Shrinking & Resource Shrinking (`minifyEnabled true`, `shrinkResources true`)** with tested Capacitor & `ZunivoNativePlugin` ProGuard keep rules → cuts unused AndroidX/Kotlin/Firebase classes from `10.54 MiB` down to ~`4–5 MiB` DEX, accelerating cold start and reducing RAM footprint on 2–3 GB RAM Android 10–12 phones.
2. **Convert Brand Raster Assets to Lossless/High-Quality WebP** (`zunivo-app-icon.webp`, `zunivo-feature-graphic.webp`, `zunivo-icon-light.webp`) → reduces `assets/public/brand` from `1.35 MiB` to ~`280 kB` with visually identical sharpness.
3. **Google Play App Bundle (AAB) ABI & Density Splits:** Already generating signed `.aab` (`7.06 MiB`), letting Google Play deliver only the exact DPI resources required by each handset.

---

## 3. Genuine High-Value Native Capabilities & Offline Assets (Justification for Future Expansion)
Only add heavier native libraries or bundled media when they unlock **real offline or native functionality**:

| Genuine Feature / Asset | Est. Size Impact | Real User Value |
|---|---|---|
| **Android Telecom `ConnectionService` + `Notification.CallStyle` (API 31–36)** | `~0.4 MiB` | Native system incoming-call UI on lock screen, Bluetooth headset call buttons, seamless VoIP audio focus & GSM interruption handling |
| **Native WorkManager Offline Message Outbox + Encrypted SQLCipher Local Cache** | `~4–6 MiB` (per ABI) | True offline chat history browsing, queued E2EE message sending when signal returns, instant chat open with zero spinner |
| **Native WebRTC (`org.webrtc` / LiveKit Android SDK) + Hardware H.264/VP9 Codecs** | `~18–24 MiB` (multi-ABI `arm64-v8a` + `armeabi-v7a`) | Ultra-low-latency background calling, screen-off audio continuity, echo cancellation (`AcousticEchoCanceler`) & lower battery drain vs WebView WebRTC |
| **Native Media Transcoding (`Media3 Transformer` / FFmpeg-Kit LGPL)** | `~22–35 MiB` (multi-ABI) | On-device lossless Clip trimming, 9:16 crop/resize, thumbnail extraction, and H.264 compression before upload on slow mobile networks |
| **Bundled Royalty-Free Original Audio Pack (ZUNIVO Sound Lab OGG/Opus)** | `~6–10 MiB` | Offline playback of ZUNIVO custom call ringtones, message chimes, and CC0/Original Clips background tracks |
| **Offline-First Vector Emoji/Sticker Kit + Local Language Packs + On-Device ML Kit Translation / Smart Reply Models (Optional Dynamic Feature Module)** | `~20–40 MiB` (via Play Feature Delivery on demand) | True `$0` offline message translation and smart replies on Android without cloud API quota |

> **Target Principle:** Ship the lean, fast core APK (`~10–15 MiB` with WebView + native bridges, or `~45–85 MiB` multi-ABI if native WebRTC + Media3 + SQLCipher are bundled) and deliver large ML translation models via Play Feature Delivery on-demand modules rather than forcing bloat on low-storage devices.
