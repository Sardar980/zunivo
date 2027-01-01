# ZUNIVO v1.1.0 — Android Build & Verification Report

**Application ID:** `com.mobeendigitalsolutions.zunivo`  
**Version Name:** `1.1.0`  
**Version Code:** `2`  
**SDK Compatibility:** Android 10 (`minSdk 29`) through Android 16 (`compileSdk 36`, `targetSdk 36`)  
**Creator:** DESIGNED & DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS

## Verified Release Artifacts (v1.1.0)
| Artifact | File | Size | SHA-256 | Signature Status |
|---|---|---|---|---|
| **Signed Release APK** | `ZUNIVO-v1.1.0-release.apk` | `15,075,415 bytes` (`14.38 MiB`) | `2275839740e2f3aa8092acb7642464b357b1802adfee52d3d07fd7cf8dd10dd4` | Verified (`apksigner` APK Signature Scheme v2, 1 signer) |
| **Signed Play Store AAB** | `ZUNIVO-v1.1.0-release.aab` | `7,399,297 bytes` (`7.06 MiB`) | `0a8833fe602c9b4d3fd1586e6f1d43fd5ffa14d159bbdfce430d0647286c47fe` | Signed with RSA-2048 Release Keystore |

## v1.1.0 Android & Performance Improvements
- **Startup & Memory Optimization:** Code-split heavy routes via `React.lazy` + `Suspense` (initial JS bundle cut from `347.43 kB` → `239.40 kB`; `livekit-client` 384 kB chunk now loads strictly on demand), cold-start splash hold trimmed from `750ms` → `260ms`.
- **Keyboard & GPU Polish:** Added `android:windowSoftInputMode="adjustResize"` and `android:hardwareAccelerated="true"` on `MainActivity` + HTTPS App Links aligned to `https://zunivo-lake.vercel.app`.
- **APK Content Transparency:** Zero artificial padding (`classes.dex` + `classes2.dex`: ~10.5 MiB Capacitor/AndroidX/Firebase Messaging runtime; `assets/public/brand`: 1.35 MiB custom metallic brand art; `resources.arsc` + `res`: 2.07 MiB adaptive icons & splash; `assets/public/assets`: 0.25 MiB JS/CSS). Desktop QA screenshots moved to `docs/screenshots/` so they do not bloat the APK.

## Physical Device Testing Disclosure
- Compilation, `lintVitalRelease`, and `apksigner` v2 verification: **PASS**.
- Real physical Android device / KVM emulator install & runtime testing: **NOT TESTED — PHYSICAL DEVICE REQUIRED** (headless Linux cloud container without attached Android hardware or KVM).
