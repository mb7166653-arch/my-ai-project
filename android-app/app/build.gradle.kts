plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Optional permanent HTTPS backend origin for Gemini AI & Live Voice API calls.
// Provided safely at build time via environment variable / GitHub Secret (never hardcodes a temporary preview URL).
val rawApiBaseUrl = (System.getenv("PYARI_API_BASE_URL") ?: "").trim().trimEnd('/')
val safeApiBaseUrl = if (rawApiBaseUrl.startsWith("https://")) rawApiBaseUrl else ""
val escapedApiBaseUrl = safeApiBaseUrl.replace("\\", "\\\\").replace("\"", "\\\"")

val releaseKeystorePath = System.getenv("PYARI_KEYSTORE_PATH")
val releaseKeystorePassword = System.getenv("PYARI_KEYSTORE_PASSWORD")
val releaseKeyAlias = System.getenv("PYARI_KEY_ALIAS")
val releaseKeyPassword = System.getenv("PYARI_KEY_PASSWORD")
val hasReleaseSigning =
    !releaseKeystorePath.isNullOrBlank() &&
        !releaseKeystorePassword.isNullOrBlank() &&
        !releaseKeyAlias.isNullOrBlank() &&
        !releaseKeyPassword.isNullOrBlank() &&
        file(releaseKeystorePath).exists()

android {
    namespace = "com.pyari.ai"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.pyari.ai"
        minSdk = 24
        targetSdk = 35
        versionCode = 2
        versionName = "1.0.1"

        // Permanent HTTPS production backend origin for /api/chat and /api/live.
        // Empty by default until you publish your backend server — the app UI loads locally from APK assets.
        buildConfigField(
            "String",
            "PYARI_API_BASE_URL",
            "\"$escapedApiBaseUrl\""
        )

        // Public Google OAuth Web Client ID from Firebase project (teak-capsule-14cnq).
        // Used by Android Credential Manager to mint an ID token for Firebase Authentication.
        buildConfigField(
            "String",
            "GOOGLE_WEB_CLIENT_ID",
            "\"754652016208-c8qavf4m5vv22ifoarkj18tulp95nhti.apps.googleusercontent.com\""
        )
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseKeystorePath!!)
                storePassword = releaseKeystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    bundle {
        language {
            enableSplit = false
        }
        density {
            enableSplit = true
        }
        abi {
            enableSplit = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.webkit:webkit:1.12.1")

    // Native Google Sign-In via Android Credential Manager (no Chrome Custom Tabs / TWA).
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
}
