# ZUNIVO v1.0.0 — Android Build & Verification Report

**Application ID:** `com.mobeendigitalsolutions.zunivo`  
**Version Name:** `1.0.0`  
**Version Code:** `1`  
**SDK Compatibility:** Android 10 (`minSdk 29`) through Android 16 (`compileSdk 36`, `targetSdk 36`)  
**Creator:** DESIGNED & DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS

## Verified Release Artifacts
| Artifact | File | Size | SHA-256 | Signature Status |
|---|---|---|---|---|
| **Signed Release APK** | `ZUNIVO-v1.0.0-release.apk` | `15,058,524 bytes` (`14.36 MiB`) | `a83e7044c67f6bbae4a3e9a85487bb209c1271c25d990c84c5fd0c00a0f0cac5` | Verified (`apksigner` APK Signature Scheme v2, 1 signer) |
| **Signed Play Store AAB** | `ZUNIVO-v1.0.0-release.aab` | `7,381,089 bytes` (`7.04 MiB`) | `8ae4579e18bad50f5861e8864003efb54c194258646be7e2f1303c0956c66920` | Signed with RSA-2048 Release Keystore |

## Native Integrations Included
- `ZunivoNativePlugin.java`: Android Keystore AES-256-GCM secure vault, Foreground Call Service bridge, tablet/foldable capability telemetry, incoming Share Intent handoff.
- `ZunivoCallService.java`: Dedicated Foreground Call Service (`microphone|camera`, API 29–36 notification channels).
- `MainActivity.java`: Registers native plugin & captures incoming `ACTION_SEND` (`text/plain`, `image/*`, `video/*`) Share Intents.
- 10 Official Capacitor Native Plugins: App, Camera, Filesystem, Haptics, Keyboard, Network, Push Notifications, Share, Splash Screen, Status Bar.
- Deep Links: `zunivo://` custom scheme + `https://zunivo.vercel.app` HTTPS App Links.
- Adaptive Launcher Icons across `mdpi`, `hdpi`, `xhdpi`, `xxhdpi`, `xxxhdpi` + portrait/landscape splash screens.

## Installation Instructions (Android 10–16)
1. Download `ZUNIVO-v1.0.0-release.apk` from GitHub Releases (`v1.0.0`).
2. Verify SHA-256 checksum matches `a83e7044c67f6bbae4a3e9a85487bb209c1271c25d990c84c5fd0c00a0f0cac5`.
3. Enable *Install unknown apps* for your browser or file manager on your Android device.
4. Tap the APK to install, grant Camera/Microphone/Notification permissions as prompted.

## Emulator / Physical Device Testing Note
- Compilation, resource packaging, lintVitalRelease, and cryptographic signature verification: **PASS**.
- Live boot/install testing on Android 10–16 emulators / physical devices: **NOT TESTED** in this headless cloud VM (no KVM/emulator system images present in container).
