package com.pyari.ai

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * Self-contained native Android host for Pyari AI (com.pyari.ai).
 * - Loads HTML/CSS/JS/images directly from bundled APK assets (assets/www/) via
 *   AndroidX WebViewAssetLoader over the virtual HTTPS origin:
 *   https://appassets.androidplatform.net/index.html
 * - Zero dependency on temporary Google AI Studio preview URLs (eliminates ERR_HTTP_RESPONSE_CODE_FAILURE).
 * - Uses native Credential Manager Google Sign-In, ClipboardManager, Share Sheet,
 *   optional Background Voice Assistant (default OFF), SPA-aware Back button + double-back exit,
 *   native Splash Screen, edge-to-edge display cutout insets, and low-RAM renderer crash recovery.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val LOCAL_ASSET_HOST = "appassets.androidplatform.net"
        private const val LOCAL_START_URL = "https://$LOCAL_ASSET_HOST/index.html"
        private const val ASSET_WWW_ROOT = "www"
    }

    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var offlineView: LinearLayout
    private lateinit var retryButton: Button
    private lateinit var credentialManager: CredentialManager
    private lateinit var assetLoader: WebViewAssetLoader

    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var pendingFilePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraPhotoUri: Uri? = null
    private var pendingAssistantUserName: String = ""

    private var isInitialPageSettled: Boolean = false
    private var splashStartTimeMs: Long = 0L
    private var isShowingErrorOverlay: Boolean = false
    private var lastBackPressedMs: Long = 0L
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallbackRegistered: Boolean = false

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread {
                if (isShowingErrorOverlay && !isFinishing && !isDestroyed) {
                    reloadLocalApp()
                }
            }
        }
    }

    private val assistantStatusReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            pushAssistantStatusToWeb()
        }
    }

    private val assistantPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        val hasMic = hasPermission(Manifest.permission.RECORD_AUDIO)
        if (hasMic) {
            setAssistantEnabledPref(true, pendingAssistantUserName)
            startPyariVoiceService()
        } else {
            setAssistantEnabledPref(false, pendingAssistantUserName)
        }
        pushAssistantStatusToWeb()
    }

    private val deviceAdminLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        pushAssistantStatusToWeb()
    }

    private val webPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val req = pendingWebPermissionRequest ?: return@registerForActivityResult
        pendingWebPermissionRequest = null

        val resourcesToGrant = mutableListOf<String>()
        for (resource in req.resources) {
            when (resource) {
                PermissionRequest.RESOURCE_AUDIO_CAPTURE -> {
                    val granted = results[Manifest.permission.RECORD_AUDIO] == true ||
                        hasPermission(Manifest.permission.RECORD_AUDIO)
                    if (granted) resourcesToGrant.add(resource)
                }
                PermissionRequest.RESOURCE_VIDEO_CAPTURE -> {
                    val granted = results[Manifest.permission.CAMERA] == true ||
                        hasPermission(Manifest.permission.CAMERA)
                    if (granted) resourcesToGrant.add(resource)
                }
            }
        }

        if (resourcesToGrant.isNotEmpty()) {
            req.grant(resourcesToGrant.toTypedArray())
        } else {
            req.deny()
        }
    }

    private val cameraCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = pendingFilePathCallback
        pendingFilePathCallback = null
        val photoUri = pendingCameraPhotoUri
        pendingCameraPhotoUri = null

        if (result.resultCode == Activity.RESULT_OK && photoUri != null) {
            callback?.onReceiveValue(arrayOf(photoUri))
        } else {
            callback?.onReceiveValue(null)
        }
    }

    private val cameraIntentPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            launchNativeCameraIntent()
        } else {
            pendingFilePathCallback?.onReceiveValue(null)
            pendingFilePathCallback = null
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        val splashScreen = installSplashScreen()
        splashStartTimeMs = SystemClock.elapsedRealtime()
        splashScreen.setKeepOnScreenCondition {
            !isInitialPageSettled && (SystemClock.elapsedRealtime() - splashStartTimeMs) < 1000L
        }

        super.onCreate(savedInstanceState)

        credentialManager = CredentialManager.create(this)
        assetLoader = buildBundledAssetLoader()

        // Clean pure-white fullscreen appearance respecting notches and system bars.
        WindowCompat.setDecorFitsSystemWindows(window, true)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.WHITE
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.WHITE
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }

        setContentView(R.layout.activity_main)

        val root = findViewById<View>(R.id.root_container)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val safe = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            insets
        }

        webView = findViewById(R.id.pyari_webview)
        progressBar = findViewById(R.id.load_progress)
        offlineView = findViewById(R.id.offline_container)
        retryButton = findViewById(R.id.retry_button)

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(false)
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = false
            displayZoomControls = false
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
        }

        // Expose minimal, origin-checked native bridges strictly to the bundled origin.
        webView.addJavascriptInterface(PyariAuthBridge(), "PyariAndroidAuth")
        webView.addJavascriptInterface(PyariAssistantBridge(), "PyariAndroidAssistant")
        webView.addJavascriptInterface(PyariAppBridge(), "PyariAndroidApp")

        val statusFilter = IntentFilter(PyariVoiceService.ACTION_STATUS_CHANGED)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(assistantStatusReceiver, statusFilter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(assistantStatusReceiver, statusFilter)
        }

        registerNetworkObserver()

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progressBar.visibility =
                    if (newProgress in 1..99 && !isShowingErrorOverlay) View.VISIBLE else View.GONE
                progressBar.progress = newProgress
                if (newProgress >= 80) {
                    isInitialPageSettled = true
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                runOnUiThread {
                    val reqHost = request.origin?.host
                    val trusted = request.origin?.scheme.equals("https", ignoreCase = true) &&
                        reqHost.equals(LOCAL_ASSET_HOST, ignoreCase = true)

                    if (!trusted) {
                        request.deny()
                        return@runOnUiThread
                    }

                    val neededAndroidPerms = mutableListOf<String>()
                    val immediateGrant = mutableListOf<String>()

                    for (resource in request.resources) {
                        when (resource) {
                            PermissionRequest.RESOURCE_AUDIO_CAPTURE -> {
                                if (hasPermission(Manifest.permission.RECORD_AUDIO)) {
                                    immediateGrant.add(resource)
                                } else {
                                    neededAndroidPerms.add(Manifest.permission.RECORD_AUDIO)
                                }
                            }
                            PermissionRequest.RESOURCE_VIDEO_CAPTURE -> {
                                if (hasPermission(Manifest.permission.CAMERA)) {
                                    immediateGrant.add(resource)
                                } else {
                                    neededAndroidPerms.add(Manifest.permission.CAMERA)
                                }
                            }
                        }
                    }

                    if (neededAndroidPerms.isNotEmpty()) {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        webPermissionLauncher.launch(neededAndroidPerms.toTypedArray())
                    } else if (immediateGrant.isNotEmpty()) {
                        request.grant(immediateGrant.toTypedArray())
                    } else {
                        request.deny()
                    }
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                if (filePathCallback == null || !isTrustedOrigin()) {
                    filePathCallback?.onReceiveValue(null)
                    return false
                }
                pendingFilePathCallback?.onReceiveValue(null)
                pendingFilePathCallback = filePathCallback

                if (hasPermission(Manifest.permission.CAMERA)) {
                    launchNativeCameraIntent()
                } else {
                    cameraIntentPermissionLauncher.launch(Manifest.permission.CAMERA)
                }
                return true
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url ?: return null
                // Serve local app HTML/CSS/JS/assets from APK bundle instantaneously.
                if (url.scheme.equals("https", ignoreCase = true) &&
                    url.host.equals(LOCAL_ASSET_HOST, ignoreCase = true)
                ) {
                    val path = url.encodedPath ?: "/"
                    if (path.startsWith("/api/")) {
                        return null
                    }
                    return assetLoader.shouldInterceptRequest(url)
                }
                return null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return true

                if (scheme == "https") {
                    val host = uri.host?.lowercase() ?: ""
                    if (host == LOCAL_ASSET_HOST) {
                        return false
                    }
                    openExternal(uri)
                    return true
                }

                if (scheme == "tel" || scheme == "mailto" || scheme == "sms") {
                    openExternal(uri)
                    return true
                }
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                isInitialPageSettled = true
                progressBar.visibility = View.GONE
                if (!isShowingErrorOverlay) {
                    offlineView.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                // Only show native fallback if the main local document itself fails to load.
                if (request?.isForMainFrame == true) {
                    isInitialPageSettled = true
                    showErrorOverlay()
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                // Prevent Android's ugly raw ERR_HTTP_RESPONSE_CODE_FAILURE page on main-frame failures.
                if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 200) >= 400) {
                    isInitialPageSettled = true
                    showErrorOverlay()
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                // Recover gracefully on low-RAM Android devices instead of crashing.
                if (view == null) return false
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        recreate()
                    }
                }
                return true
            }
        }

        retryButton.setOnClickListener {
            reloadLocalApp()
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (isShowingErrorOverlay) {
                    handleDoubleBackExit()
                    return
                }
                webView.evaluateJavascript(
                    "(function(){ return window.__handlePyariBack ? Boolean(window.__handlePyariBack()) : false; })()"
                ) { result ->
                    if (result == "true") {
                        return@evaluateJavascript
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        handleDoubleBackExit()
                    }
                }
            }
        })

        // Always load directly from bundled local APK assets — works immediately even offline.
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
            val current = webView.url ?: ""
            if (!current.startsWith("https://$LOCAL_ASSET_HOST")) {
                webView.loadUrl(LOCAL_START_URL)
            }
            isInitialPageSettled = true
        } else {
            webView.loadUrl(LOCAL_START_URL)
        }
    }

    private fun buildBundledAssetLoader(): WebViewAssetLoader {
        val localHandler = WebViewAssetLoader.PathHandler { rawPath ->
            val sanitized = rawPath
                .substringBefore('?')
                .substringBefore('#')
                .trimStart('/')

            if (sanitized.contains("..")) {
                return@PathHandler null
            }

            val requestedPath = if (sanitized.isEmpty()) "index.html" else sanitized
            val assetPath = "$ASSET_WWW_ROOT/$requestedPath"

            tryOpenAssetResponse(assetPath) ?: run {
                // SPA fallback only for extension-less routes (never for missing JS/CSS/images).
                val fileName = requestedPath.substringAfterLast('/')
                if (!fileName.contains('.')) {
                    tryOpenAssetResponse("$ASSET_WWW_ROOT/index.html")
                } else {
                    null
                }
            }
        }

        return WebViewAssetLoader.Builder()
            .setDomain(LOCAL_ASSET_HOST)
            .addPathHandler("/", localHandler)
            .build()
    }

    private fun tryOpenAssetResponse(assetPath: String): WebResourceResponse? {
        return try {
            val stream = assets.open(assetPath)
            val mime = guessMimeType(assetPath)
            val encoding = if (isTextMime(mime)) "UTF-8" else null
            WebResourceResponse(mime, encoding, 200, "OK", emptyMap(), stream)
        } catch (_: IOException) {
            null
        }
    }

    private fun guessMimeType(path: String): String {
        return when (path.substringAfterLast('.', "").lowercase()) {
            "html", "htm" -> "text/html"
            "js", "mjs", "cjs" -> "application/javascript"
            "css" -> "text/css"
            "json", "webmanifest" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "ico" -> "image/x-icon"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            "txt" -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    private fun isTextMime(mime: String): Boolean {
        return mime.startsWith("text/") ||
            mime == "application/javascript" ||
            mime == "application/json" ||
            mime == "image/svg+xml"
    }

    private fun handleDoubleBackExit() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastBackPressedMs < 2000L) {
            finish()
        } else {
            lastBackPressedMs = now
            Toast.makeText(this, getString(R.string.press_back_again), Toast.LENGTH_SHORT).show()
        }
    }

    private fun registerNetworkObserver() {
        val cm = getSystemService(CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        connectivityManager = cm
        try {
            cm.registerDefaultNetworkCallback(networkCallback)
            networkCallbackRegistered = true
        } catch (_: Exception) {
            networkCallbackRegistered = false
        }
    }

    private fun unregisterNetworkObserver() {
        if (networkCallbackRegistered) {
            runCatching { connectivityManager?.unregisterNetworkCallback(networkCallback) }
            networkCallbackRegistered = false
        }
    }

    private fun reloadLocalApp() {
        isShowingErrorOverlay = false
        offlineView.visibility = View.GONE
        webView.visibility = View.VISIBLE
        webView.loadUrl(LOCAL_START_URL)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        pushAssistantStatusToWeb()
    }

    override fun onPause() {
        webView.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        unregisterNetworkObserver()
        runCatching { unregisterReceiver(assistantStatusReceiver) }
        pendingWebPermissionRequest?.deny()
        pendingWebPermissionRequest = null
        pendingFilePathCallback?.onReceiveValue(null)
        pendingFilePathCallback = null
        webView.removeJavascriptInterface("PyariAndroidAuth")
        webView.removeJavascriptInterface("PyariAndroidAssistant")
        webView.removeJavascriptInterface("PyariAndroidApp")
        webView.destroy()
        super.onDestroy()
    }

    private fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(this, permission) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun launchNativeCameraIntent() {
        val capturesDir = File(cacheDir, "captures").apply { mkdirs() }
        val photoFile = File(capturesDir, "pyari_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(
            this,
            "${BuildConfig.APPLICATION_ID}.fileprovider",
            photoFile
        )
        pendingCameraPhotoUri = uri

        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, uri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try {
            cameraCaptureLauncher.launch(intent)
        } catch (_: Exception) {
            pendingCameraPhotoUri = null
            pendingFilePathCallback?.onReceiveValue(null)
            pendingFilePathCallback = null
        }
    }

    private fun isTrustedOrigin(): Boolean {
        val currentUrl = webView.url ?: return false
        val uri = Uri.parse(currentUrl)
        return uri.scheme.equals("https", ignoreCase = true) &&
            uri.host.equals(LOCAL_ASSET_HOST, ignoreCase = true)
    }

    private fun sendTokenToWeb(idToken: String) {
        val quoted = JSONObject.quote(idToken)
        webView.evaluateJavascript(
            "window.__onPyariGoogleIdToken && window.__onPyariGoogleIdToken($quoted);",
            null
        )
    }

    private fun sendErrorToWeb(message: String) {
        val quoted = JSONObject.quote(message)
        webView.evaluateJavascript(
            "window.__onPyariGoogleSignInError && window.__onPyariGoogleSignInError($quoted);",
            null
        )
    }

    private fun startNativeGoogleSignIn() {
        if (!isTrustedOrigin()) {
            sendErrorToWeb("Sign-in is only allowed inside Pyari AI.")
            return
        }

        if (!isNetworkAvailable()) {
            sendErrorToWeb(getString(R.string.offline_title))
            return
        }

        val googleIdOption = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(BuildConfig.GOOGLE_WEB_CLIENT_ID)
            .setAutoSelectEnabled(false)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        lifecycleScope.launch {
            try {
                val result = credentialManager.getCredential(
                    context = this@MainActivity,
                    request = request
                )
                val credential = result.credential
                if (credential is CustomCredential &&
                    credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                ) {
                    val googleCredential = GoogleIdTokenCredential.createFrom(credential.data)
                    sendTokenToWeb(googleCredential.idToken)
                } else {
                    sendErrorToWeb("Unsupported credential type returned. Please try again.")
                }
            } catch (_: GetCredentialCancellationException) {
                sendErrorToWeb("Sign-in was cancelled. Please try again.")
            } catch (_: NoCredentialException) {
                sendErrorToWeb(
                    "No Google account is available on this device, or com.pyari.ai's SHA-1 fingerprint is not yet registered in Firebase."
                )
            } catch (_: GoogleIdTokenParsingException) {
                sendErrorToWeb("Could not read your Google sign-in token. Please try again.")
            } catch (e: GetCredentialException) {
                sendErrorToWeb(
                    e.errorMessage?.toString()
                        ?: "Google Sign-In could not be completed. Please try again."
                )
            } catch (_: Exception) {
                sendErrorToWeb("Google Sign-In failed. Please try again.")
            }
        }
    }

    private fun clearNativeGoogleSignIn() {
        if (!isTrustedOrigin()) return
        lifecycleScope.launch {
            runCatching {
                credentialManager.clearCredentialState(ClearCredentialStateRequest())
            }
        }
    }

    /**
     * Native Android clipboard, share sheet, haptic feedback, toast, and backend URL bridge.
     */
    inner class PyariAppBridge {
        @JavascriptInterface
        fun isNativeApp(): Boolean = true

        @JavascriptInterface
        fun getApiBaseUrl(): String = BuildConfig.PYARI_API_BASE_URL

        @JavascriptInterface
        fun copyToClipboard(text: String): Boolean {
            if (text.isEmpty() || text.length > 200_000) return false
            return try {
                val latch = java.util.concurrent.CountDownLatch(1)
                var copied = false
                runOnUiThread {
                    try {
                        if (isTrustedOrigin()) {
                            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                            if (cm != null) {
                                cm.setPrimaryClip(ClipData.newPlainText(getString(R.string.app_name), text))
                                copied = true
                            }
                        }
                    } finally {
                        latch.countDown()
                    }
                }
                latch.await(1500, java.util.concurrent.TimeUnit.MILLISECONDS)
                copied
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun shareText(title: String, text: String): Boolean {
            if (text.isEmpty() || text.length > 200_000) return false
            val safeTitle = title.ifBlank { getString(R.string.share_title) }.take(80)
            runOnUiThread {
                if (!isTrustedOrigin()) return@runOnUiThread
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TITLE, safeTitle)
                    putExtra(Intent.EXTRA_SUBJECT, safeTitle)
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                runCatching {
                    startActivity(Intent.createChooser(shareIntent, safeTitle))
                }
            }
            return true
        }

        @JavascriptInterface
        fun hapticFeedback() {
            runOnUiThread {
                if (!isTrustedOrigin()) return@runOnUiThread
                webView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            }
        }

        @JavascriptInterface
        fun showToast(message: String) {
            val safeMsg = message.trim().take(160)
            if (safeMsg.isEmpty()) return
            runOnUiThread {
                if (!isTrustedOrigin()) return@runOnUiThread
                Toast.makeText(this@MainActivity, safeMsg, Toast.LENGTH_SHORT).show()
            }
        }
    }

    inner class PyariAuthBridge {
        @JavascriptInterface
        fun isNativeAndroid(): Boolean = true

        @JavascriptInterface
        fun startGoogleSignIn() {
            runOnUiThread { startNativeGoogleSignIn() }
        }

        @JavascriptInterface
        fun clearGoogleSignIn() {
            runOnUiThread { clearNativeGoogleSignIn() }
        }
    }

    private fun isDeviceAdminActive(): Boolean {
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return false
        val admin = ComponentName(this, PyariDeviceAdminReceiver::class.java)
        return dpm.isAdminActive(admin)
    }

    private fun hasNotificationPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            hasPermission(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            true
        }
    }

    private fun setAssistantEnabledPref(enabled: Boolean, userName: String) {
        val editor = getSharedPreferences(PyariVoiceService.PREFS_NAME, MODE_PRIVATE).edit()
            .putBoolean(PyariVoiceService.KEY_ENABLED, enabled)
        if (userName.isNotBlank()) {
            editor.putString(PyariVoiceService.KEY_USER_NAME, userName.trim().take(60))
        }
        editor.apply()
    }

    private fun startPyariVoiceService() {
        val intent = Intent(this, PyariVoiceService::class.java).apply {
            action = PyariVoiceService.ACTION_START
        }
        try {
            ContextCompat.startForegroundService(this, intent)
        } catch (_: Exception) {
            setAssistantEnabledPref(false, pendingAssistantUserName)
        }
    }

    private fun stopPyariVoiceService() {
        val intent = Intent(this, PyariVoiceService::class.java).apply {
            action = PyariVoiceService.ACTION_STOP
        }
        runCatching { stopService(intent) }
    }

    private fun buildAssistantStatusJson(): String {
        val prefs = getSharedPreferences(PyariVoiceService.PREFS_NAME, MODE_PRIVATE)
        val obj = JSONObject()
        obj.put("enabled", prefs.getBoolean(PyariVoiceService.KEY_ENABLED, false))
        obj.put("running", PyariVoiceService.isRunning)
        obj.put("hasMicPermission", hasPermission(Manifest.permission.RECORD_AUDIO))
        obj.put("hasNotificationPermission", hasNotificationPermission())
        obj.put("isDeviceAdminActive", isDeviceAdminActive())
        return obj.toString()
    }

    private fun pushAssistantStatusToWeb() {
        if (!::webView.isInitialized || !isTrustedOrigin()) return
        val quoted = JSONObject.quote(buildAssistantStatusJson())
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__onPyariAssistantStatus && window.__onPyariAssistantStatus($quoted);",
                null
            )
        }
    }

    inner class PyariAssistantBridge {
        @JavascriptInterface
        fun isSupported(): Boolean = true

        @JavascriptInterface
        fun getStatusJson(): String {
            return buildAssistantStatusJson()
        }

        @JavascriptInterface
        fun setBackgroundVoiceEnabled(enabled: Boolean, userName: String) {
            runOnUiThread {
                if (!isTrustedOrigin()) return@runOnUiThread
                pendingAssistantUserName = userName.trim().take(60)
                if (!enabled) {
                    setAssistantEnabledPref(false, pendingAssistantUserName)
                    stopPyariVoiceService()
                    pushAssistantStatusToWeb()
                    return@runOnUiThread
                }

                val permsNeeded = mutableListOf<String>()
                if (!hasPermission(Manifest.permission.RECORD_AUDIO)) {
                    permsNeeded.add(Manifest.permission.RECORD_AUDIO)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    !hasPermission(Manifest.permission.POST_NOTIFICATIONS)
                ) {
                    permsNeeded.add(Manifest.permission.POST_NOTIFICATIONS)
                }

                if (permsNeeded.isNotEmpty()) {
                    assistantPermissionLauncher.launch(permsNeeded.toTypedArray())
                } else {
                    setAssistantEnabledPref(true, pendingAssistantUserName)
                    startPyariVoiceService()
                    pushAssistantStatusToWeb()
                }
            }
        }

        @JavascriptInterface
        fun requestDeviceAdmin() {
            runOnUiThread {
                if (!isTrustedOrigin()) return@runOnUiThread
                val admin = ComponentName(this@MainActivity, PyariDeviceAdminReceiver::class.java)
                val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                    putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, admin)
                    putExtra(
                        DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                        getString(R.string.device_admin_description)
                    )
                }
                runCatching { deviceAdminLauncher.launch(intent) }
            }
        }

        @JavascriptInterface
        fun openAppSettings() {
            runOnUiThread {
                if (!isTrustedOrigin()) return@runOnUiThread
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", packageName, null)
                }
                runCatching { startActivity(intent) }
            }
        }
    }

    private fun showErrorOverlay() {
        isShowingErrorOverlay = true
        progressBar.visibility = View.GONE
        webView.visibility = View.GONE
        offlineView.visibility = View.VISIBLE
    }

    private fun openExternal(uri: Uri) {
        runCatching {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        }
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
