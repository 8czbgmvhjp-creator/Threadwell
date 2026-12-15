# Beyond Today: iPhone and Android app

This folder wraps the web app in a real iPhone and Android app with [Capacitor](https://capacitorjs.com).
The app opens **https://beyondtoday.app** inside a native shell, so every web update shows up in the app right away,
with no new App Store release needed. On top of the website, it adds:

- **Apple Health** (iPhone) and **Health Connect** (Android, including Samsung Galaxy Watch): steps, resting heart rate,
  heart rate variability and sleep are read directly, with no Shortcut. Read-only. Turn it on in Fitness → Watch & devices.

## What you need
- A Mac with **Xcode** (latest) and **Android Studio**
- **Node.js 24 or newer** (`node -v` to check; install from nodejs.org)
- To install on a real iPhone or publish: an **Apple Developer account** ($99/year). For Google Play: a **Play Console account** ($25 once).
  Both need an account holder who is 18 or older.

## First run
```bash
cd native
npm install
npx cap sync
```

### iPhone
```bash
npx cap open ios
```
1. In Xcode, click **App** in the left sidebar, then the **Signing & Capabilities** tab.
2. Pick your **Team** (your Apple ID). Xcode creates the signing certificate for you.
3. HealthKit is already turned on (`App/App.entitlements`). If Xcode shows a HealthKit warning, click **+ Capability → HealthKit**.
4. Plug in your iPhone, pick it at the top, and press **▶ Run**.

### Android
```bash
npx cap open android
```
1. Wait for Gradle to finish syncing.
2. Plug in an Android phone with developer mode on (or start an emulator) and press **▶ Run**.
3. Phones on Android 13 or older need the **Health Connect** app from the Play Store.

## Good to know
- **Sign-in to health records and Fitbit/Oura** opens in the phone's browser (Google and most hospitals block sign-in inside apps).
  The connection is still saved to your account: switch back to the app afterwards and it syncs.
- Only read permissions are requested: on Android, every write permission the health plugin declares is removed in `AndroidManifest.xml`.
- The Health Connect privacy-policy link points to https://beyondtoday.app/terms.html#privacy.
- App ID: `app.beyondtoday`. Change it in `capacitor.config.json` before the first store upload if you want a different one.
