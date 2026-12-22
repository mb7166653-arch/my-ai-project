# Keep JavaScript bridge methods exposed to the WebView for release APK and Play Store AAB.
-keepattributes *Annotation*
-keepclassmembers class com.pyari.ai.MainActivity$PyariAuthBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class com.pyari.ai.MainActivity$PyariAssistantBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class com.pyari.ai.MainActivity$PyariAppBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.pyari.ai.PyariDeviceAdminReceiver { *; }

# Keep Android Credential Manager and Google ID token classes for release builds.
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
-dontwarn androidx.credentials.**
-dontwarn com.google.android.libraries.identity.googleid.**
