# Pyari AI — Android App Cloud Build Guide (APK & Play Store AAB)

यह प्रोजेक्ट **बिना कंप्यूटर / लैपटॉप और बिना Android Studio** के सीधे **Android फ़ोन + GitHub Actions** से **Debug APK** (फ़ोन में सीधे इंस्टॉल करने के लिए) और **Release AAB** (Google Play Store के लिए) बनाने के लिए तैयार है।

- **Application ID / Package Name:** `com.pyari.ai`
- **App Experience:** Standalone Native Android App (कोई ब्राउज़र एड्रेस बार या Chrome कंट्रोल नहीं)
- **Splash Screen & Icons:** Pure white native Android 12+ Splash Screen + Adaptive Launcher Icons (Pyari AI का मूल लोगो)
- **Native Bridges:**
  - Google Sign-In via Android Credential Manager + Firebase Authentication
  - Native Android Clipboard Copy (`ClipboardManager`), Share Sheet (`Intent.ACTION_SEND`), Haptic Feedback & Toast
  - Optional Background Voice Assistant (डिफ़ॉल्ट रूप से **OFF**; केवल Settings में अनुमति देने पर ही चलता है)
- **Back Button:** हर modal/menu/drawer/privacy/terms पेज से पहले पीछे लौटता है; होम स्क्रीन पर बाहर निकलने के लिए 2 बार Back दबाने का सुरक्षा गार्ड है।
- **Offline Support:** इंटरनेट बंद होने पर खाली स्क्रीन नहीं दिखती — स्पष्ट हिंदी मैसेज दिखता है और कनेक्शन वापस आते ही ऐप अपने-आप रीलोड हो जाता है।
- **Performance:** Hardware Acceleration और Low-RAM WebView crash recovery (`onRenderProcessGone`) चालू है।
- **API Security:** Gemini API key केवल सर्वर पर रहती है; APK/AAB के अंदर कोई private secret नहीं है।

> **महत्वपूर्ण स्थिति:** इस workspace में Android SDK / Gradle / GitHub Actions अभी चले नहीं हैं, इसलिए **APK और AAB अभी तैयार नहीं हुए हैं**। नीचे दिए गए स्टेप्स से आप तुरंत दोनों फ़ाइलें Cloud में बना और डाउनलोड कर सकते हैं।

---

## फ़ोन से APK / AAB बनाने और इंस्टॉल करने की गाइड (हिंदी में)

### स्टेप 1: इस प्रोजेक्ट को GitHub पर डालें
1. अपने Android फ़ोन में Chrome खोलें और **github.com** पर लॉग इन करें।
2. **`+`** → **New repository** पर टैप करें और repository बना लें।
3. इस पूरे प्रोजेक्ट (खासकर `.github/workflows/build-android-apk.yml` और `android-app/`) को GitHub repository में Push/Sync करें।
   - ध्यान रखें: `.env` या कोई private API key कभी अपलोड न करें (`.gitignore` इसे पहले से रोकता है)।

### स्टेप 2: GitHub Actions से Cloud Build चलाएँ
1. GitHub repository में **Actions** टैब पर टैप करें।
2. **Build Pyari AI Android APK & AAB** पर टैप करें।
3. **Run workflow** चुनें → Target में **`both`** (या केवल `apk` / `aab`) चुनकर हरे रंग के **Run workflow** बटन पर टैप करें।
4. लगभग **4–8 मिनट** इंतज़ार करें। सफल होने पर **हरा टिक (✓)** दिखेगा।

### स्टेप 3: APK या AAB डाउनलोड करें
1. हरे टिक (✓) वाले बिल्ड को खोलें और नीचे **Artifacts** सेक्शन में जाएँ:
   - **`Pyari-AI-debug-apk`** → इसे डाउनलोड करके unzip करें और **`app-debug.apk`** फ़ोन में इंस्टॉल करें।
   - **`Pyari-AI-playstore-aab`** → Google Play Store के लिए **`app-release.aab`** फ़ाइल।
2. *(ध्यान दें: Google Play Store पर अपलोड करने के लिए Signed AAB ज़रूरी होता है। GitHub repository की Settings → Secrets → Actions में ये 4 secrets जोड़ने पर AAB अपने-आप साइन होकर बनेगा: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`।)*

### स्टेप 4: Native Google Sign-In चालू करें (एक बार करना है)
1. हरे टिक वाले बिल्ड में **`Print Debug SHA-1 for Firebase Google Sign-In`** step से **`SHA1: ...`** कॉपी करें।
2. **console.firebase.google.com** खोलें → प्रोजेक्ट **`teak-capsule-14cnq`** चुनें।
3. **Project Settings → Your apps → Add app → Android** पर जाएँ।
4. Package name में लिखें: **`com.pyari.ai`** और SHA-1 पेस्ट करके **Register app** पर टैप करें।
5. **Authentication → Sign-in method → Google** चालू (Enabled) रखें।

---

## Android Permissions (केवल ज़रूरी)
- `INTERNET`, `ACCESS_NETWORK_STATE` — चैट और ऑनलाइन/ऑफ़लाइन स्थिति जानने के लिए।
- `CAMERA`, `RECORD_AUDIO` — केवल तब मांगे जाते हैं जब यूज़र कैमरा या माइक बटन दबाए।
- `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `POST_NOTIFICATIONS` — केवल तब उपयोग होते हैं जब यूज़र Settings में जाकर **Background Voice Assistant** को खुद ON करे (डिफ़ॉल्ट रूप से OFF)।

---

## Main Android Project Files
- `.github/workflows/build-android-apk.yml` — GitHub Actions cloud build (APK + AAB)
- `android-app/app/build.gradle.kts` — `com.pyari.ai`, SplashScreen, Bundle config, optional env signing
- `android-app/app/src/main/java/com/pyari/ai/MainActivity.kt` — Native Splash, Clipboard/Share/Haptic bridge, Credential Manager Google Sign-In, smart Back button, offline auto-reconnect, low-RAM recovery
- `android-app/app/src/main/res/mipmap-anydpi-v26/` — Adaptive Launcher Icons (Android 8–15)
- `android-app/app/src/main/res/drawable-nodpi/splash_logo.png` — Native Splash Screen logo
- `android-app/app/src/main/res/layout/activity_main.xml` — Pure white app container + Hindi offline retry view
- `android-app/app/src/main/res/values/strings.xml`, `themes.xml` — Hindi offline/exit messages + SplashScreen theme
- `android-app/app/proguard-rules.pro` — Release APK/AAB keep rules for all native bridges
