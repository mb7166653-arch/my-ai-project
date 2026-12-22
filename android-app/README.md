# Pyari AI — Self-Contained Android App Cloud Build Guide (APK & Play Store AAB)

यह प्रोजेक्ट **बिना किसी अस्थायी Preview URL (`run.app`) निर्भरता** के पूरा वेब ऐप (HTML, CSS, JavaScript, Logo, Icons) सीधे APK के अंदर (`assets/www/`) **Local Assets** के रूप में Bundle करता है।

- **Application ID:** `com.pyari.ai`
- **Local App Origin:** `https://appassets.androidplatform.net/index.html` (AndroidX `WebViewAssetLoader` — `net::ERR_HTTP_RESPONSE_CODE_FAILURE` हमेशा के लिए खत्म!)
- **Splash Screen & Adaptive Icons:** Pure white native Android 12+ Splash Screen + Pyari AI का मूल Adaptive Icon
- **Native Features:** Credential Manager Google Sign-In, Clipboard Copy, Share Sheet, Haptic Feedback, Smart Back Button + Double-Back Exit, Edge-to-Edge Fullscreen, Optional Background Voice Assistant (डिफ़ॉल्ट OFF), Low-RAM crash recovery
- **API Security:** Gemini API key कभी APK/AAB के अंदर नहीं डाली जाती; यह केवल आपके Production सर्वर पर सुरक्षित रहती है।

---

## फ़ोन से नया APK और AAB बनाने की आसान गाइड (हिंदी में)

### स्टेप 1: Production AI Backend URL जोड़ें (Gemini चैट व Live Voice के लिए ज़रूरी)
चूँकि अब ऐप खुद फ़ोन के अंदर से लोड होता है, Gemini AI चैट और Live Voice के लिए एक स्थायी **HTTPS** सर्वर URL जोड़ना होगा:
1. AI Studio में **Publish** पर क्लिक करके अपना Pyari AI ऐप पब्लिश करें और उसका स्थायी `https://...` URL कॉपी करें (यह `ais-pre-...` वाला अस्थायी Preview URL **नहीं** होना चाहिए)।
2. अपनी GitHub repository में **Settings → Secrets and variables → Actions → New repository secret** पर जाएँ।
3. Name लिखें: **`PYARI_API_BASE_URL`**
4. Value में अपना स्थायी सर्वर URL पेस्ट करें (जैसे `https://your-published-app.example.com`, बिना आखिरी `/` के) और Save कर दें।

*(नोट: अगर आप अभी URL नहीं भी जोड़ेंगे, तब भी ऐप बिना `ERR_HTTP_RESPONSE_CODE_FAILURE` के तुरंत खुल जाएगा और सभी स्क्रीन, Settings, डिज़ाइन, बैक बटन व लॉगिन इंटरफ़ेस लोकली काम करेंगे — AI जवाब भेजते समय साफ़ हिंदी मैसेज दिखेगा कि Production URL सेट करें।)*

### स्टेप 2: GitHub Actions से नया APK & AAB बनाएँ
1. इस अपडेटेड प्रोजेक्ट को GitHub पर Push/Sync करें।
2. GitHub में **Actions → Build Pyari AI Android APK & AAB → Run workflow** चुनें (`both` से Debug APK और Play Store AAB दोनों बनेंगे)।
3. Build अपने-आप नवीनतम वेब ऐप (`npm run build`) को APK के `assets/www/` में बंडल करके **`Pyari-AI-debug-apk`** (`app-debug.apk`) और **`Pyari-AI-playstore-aab`** (`app-release.aab`) तैयार कर देगा।

### स्टेप 3: Google Sign-In और Signed Play Store AAB
- **Firebase Google Sign-In:** Build logs में `Print Debug SHA-1 for Firebase Google Sign-In` से `SHA1` कॉपी करके Firebase Console (`teak-capsule-14cnq`) → Android app (`com.pyari.ai`) में जोड़ें।
- **Signed Play Store AAB:** GitHub Secrets में `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, और `ANDROID_KEY_PASSWORD` जोड़ने पर Release AAB अपने-आप साइन होकर बनेगा।

---

## Android Config Summary
- `android-app/app/src/main/assets/www/` — Bundled Vite production build (HTML/CSS/JS/images)
- `android-app/app/src/main/java/com/pyari/ai/MainActivity.kt` — `WebViewAssetLoader` local asset host + `PyariAndroidAuth`, `PyariAndroidAssistant`, `PyariAndroidApp`
- `android-app/app/build.gradle.kts` — `com.pyari.ai`, `PYARI_API_BASE_URL` (env-based), `core-splashscreen`, Play Store AAB bundle config
- `.github/workflows/build-android-apk.yml` — Node 22 web build + JDK 17 + `setup-android@v4` (Platform 35, Build Tools 35.0.0) + Gradle 8.10.2
