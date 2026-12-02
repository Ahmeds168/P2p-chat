# P2P Chat Android app

Capacitor wrapper that opens the live web version (WebRTC) inside a real Android app, with no browser bar.

- Config: `capacitor.config.json` (`server.url` + `allowNavigation`)
- Build: push to the `android-app` branch, or run **Actions → Build Android APK**. The APK is attached to the run as an artifact.
- Local build: `npm ci && npx cap sync android`, then open `android/` in Android Studio.
