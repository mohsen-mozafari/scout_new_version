# MOHSEN SCOUT

An Android-first personal reader for space news and YouTube updates, with public YouTube video search and offline English-to-Persian translation. The interface is in English. News translated on Android is shown in Persian right-to-left, without replacing the original.

## Features

- **Space News**: publisher RSS/Atom, chronological feeds, publisher/date filters, search, source health, cached results and a labeled NASA archive story when no live stories are available.
- **YouTube News**: official and independent sources, topic and date filters, and a relevance filter for broader publications.
- **YouTube Search**: public search via `search.list` and enrichment via `videos.list`, including duration and public statistics when available. Search supports ordering, publication window, duration, results per page and pagination.
- **Library**: saved stories, cached Persian translations, language pack management, API key management and separate cache clearing.

News is shown as received from the feeds. “Available feed text” is not a guarantee of a complete article. The source panel includes official reference pages where no reliable syndication endpoint is configured. Some publishers do not allow browser RSS requests; Android uses the publisher feeds directly. No website is embedded in a WebView.

## Setup

Use Node.js 22+, npm, JDK 17, and the Android SDK/NDK versions selected by the generated Gradle project. Use a Google Play-enabled Android device or emulator for language pack download. Install the Android SDK platform-tools and current build-tools (including `zipalign` and `apksigner`).

```sh
npm ci
npm test
npm run lint
npm run lint:css
npm run expo-check
npx expo run:android
```

Expo Go and the web preview do not include the custom translation module. A local Android build is required. The native module is in `modules/scout-translation` and is discovered by Expo autolinking. `android/` is generated; the local module within `modules/` is source and must be committed.

## YouTube API key

Enable **YouTube Data API v3** in Google Cloud and create a key restricted to that API. Enter it only in the app at **Library → API Connections**, then select **Test connection**. The Android key is stored via SecureStore and sent only to Google's YouTube API in an HTTPS request header. Protect the project’s quota, and rotate the key if exposed. A client-held key is not a backend secret. A browser key is session-only. News and saved stories work without a key; no `.env` key is required.

## Persian translation

On Android, go to **Library → Offline Persian Translation** and select **Download Persian Language Pack** with Wi-Fi or mobile data. Wait for **Ready**. Then select **Translate to Persian** on a story. **Show Original** and **Show Persian** switch between the two. A repair reinstalls the pack and requires internet. No news text goes to a translation service.

## Signed Android APK

This repository builds **MOHSEN SCOUT NEXT** as a separate Android application that can be installed alongside the earlier MOHSEN SCOUT app. Its dedicated Android application ID is `com.mohsenmozafari.scoutnext` (the earlier copied project used `me.bilt.mohsenscout.standalone`), so Android treats the two apps as separate installs. This update is version `1.0.1` with Android `versionCode` 2. Keep the application ID and release certificate unchanged for upgrade compatibility; increase `versionCode` for every subsequent update. This repository uses its own dedicated Android release keystore; never reuse the previous app's keystore and never commit any keystore, password, account token or signing credential.

On a machine with the Android build toolchain, set `ANDROID_SDK_ROOT`, `ANDROID_BUILD_TOOLS`, `SCOUT_SIGNING_KEYSTORE` (absolute local path), `SCOUT_SIGNING_ALIAS`, `SCOUT_STORE_PASSWORD` and `SCOUT_KEY_PASSWORD` from your environment or local secret store. From a clean release checkout:

```sh
npm ci
bash scripts/android-release.sh
adb install dist/android/MOHSEN-SCOUT-release.apk
```

The script generates Android resources, runs the fixture checks, compiles the release, signs it using the supplied key and verifies the signature. The final upload candidate is `dist/android/MOHSEN-SCOUT-release.apk`. Bilt's Android download is an AAB, not a directly installable APK. Do not attach a debug APK to a release.

## Verification and release gates

1. **Launcher**: after clean prebuild, inspect `android/app/src/main/res/mipmap*` and the generated launcher XML. Run `apkanalyzer manifest print` and `apkanalyzer files list` on the signed APK, extract the packaged launcher PNGs and inspect their foreground, background and monochrome variants. Compare them with `public/icons/scout.svg`. Fresh-install and inspect normal/themed launcher icons on Android (themed icons require a compatible launcher). Generated PNGs are derived from the single SVG during `npm ci` and `npm run icons`.
2. **Native offline**: download the pack and verify **Ready**. Save two English stories. Translate the first, show original and Persian, stop the app, enable airplane mode with Wi-Fi off, reopen, check **Ready**, and translate the second story for the first time. Confirm Persian body, paragraph order and absence of crashes. Also test download with unavailable Play services, no network and repair.
3. **Feeds and storage**: refresh both desks on-device; compare healthy publishers with their originals; block one feed without blocking the others; check timestamps and date filters, RSS/Atom text and optional images. Save/remove stories, force-stop, restart, and clear cache without losing saved stories, their translations or the language pack.
4. **YouTube**: on-device, test a valid restricted key, invalid key, wrong API restrictions, quota exhaustion, no network, no results, and pagination. Compare public statistics by video ID and verify omitted metrics are absent.
5. **Repository**: connect through Bilt Settings → GitHub → Accounts and create a new private `MOHSEN-SCOUT` mirror from the Repository tab. Build from the exact checked-out SHA to be tagged. Pass the checks, then attach the signed APK to the GitHub Release, verify repository access and asset download, and record the tag, commit SHA and APK checksum.

The fixture suite covers parser inputs, deduplication, filters, a simulated request timeout, API merge/error/paging cases, translation segmentation and generated PNG dimensions. A web preview or fixture check is not evidence of successful offline translation, APK contents or release readiness.

### Workspace verification status

- Lint and TypeScript: passed. Expo Doctor: 20/20 checks passed; Expo dependency compatibility passed.
- Browser: visual checks covered all four tabs, including narrow Library and Search layouts. YouTube News rendered live stories; some publisher feeds were blocked by browser CORS. A Bilt security scan flagged opening runtime URLs for manual review; the app checks for HTTP(S), rejects embedded credentials and verifies the publisher host against the source allowlist before opening.
- Icon: canonical SVG and generated color and monochrome PNGs inspected. Generated native mipmaps and packaged APK resources have not been inspected.
- Not executed in this workspace: `npm test`, Android release build and fresh install, live authenticated YouTube Search, and native ML Kit translation in airplane mode. GitHub repository, tag, release and APK links have not been created or verified.
