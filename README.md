# s257 v4 — Android app

Android version of s257 (mic boost, voice presets, music mixing) for **Discord, WhatsApp Web and Instagram**,
with the new DP and animated background effects.

## Get the APK
**Option A – GitHub (no installs):** create a free GitHub repo, upload this whole folder (keep the `.github` folder),
open the **Actions** tab -> **Build Android APK** -> **Run workflow**. When it turns green, open the run and download
the `s257-android-apk` artifact (zip containing `app-debug.apk`).

**Option B – Android Studio:** File -> Open this folder, wait for Gradle sync, then Build -> Build APK(s).
Output: `app/build/outputs/apk/debug/app-debug.apk`. (Needs ~5 GB free disk.)

## Install on your phone
Copy `app-debug.apk` to the phone, open it, and allow "Install unknown apps" when asked.

## Using it
- Bottom bar: DP = home, then Discord / WhatsApp / Instagram. ✦ cycles background effects (Full -> Lite -> Off).
- 🖥 toggles **Desktop mode** (desktop user-agent + wide desktop layout for every service, reloads the page). Discord and WhatsApp always use the desktop site.
- **High refresh rate:** the app asks Android for the highest mode up to 144 Hz on your screen's native resolution (falls back to 120/90/60 if that's all the display supports).
- Inside a service, tap the floating **s257** button to open the controls.
- Allow Microphone when asked. Back button goes back in the page, then to home.

## Limits on Android
- "Tab" audio capture isn't available in Android WebView (the panel will say so); use the music/MP3 loader instead.
- Discord and WhatsApp load their desktop sites (the mobile sites just push you to the store apps), so pinch-zoom if needed.
- The mic hook only affects what these sites send; other apps and calls are untouched.
- Requires a recent Android System WebView (Chrome-based). Android 7+.
