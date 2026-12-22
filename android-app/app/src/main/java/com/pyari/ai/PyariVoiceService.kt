package com.pyari.ai

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.Locale
import java.util.UUID

/**
 * Optional Background Voice Assistant Foreground Service for Pyari AI.
 * - Strictly OFF by default. Starts ONLY after explicit user toggle + RECORD_AUDIO permission.
 * - Always displays a clear, ongoing Android notification stating the microphone is active,
 *   with a direct one-tap "Stop" action button.
 * - Uses official free Android SpeechRecognizer + on-device Hindi female TextToSpeech.
 * - Never records, saves, or uploads private audio or conversation transcripts.
 */
class PyariVoiceService : Service(), TextToSpeech.OnInitListener {

    companion object {
        const val PREFS_NAME = "pyari_assistant_prefs"
        const val KEY_ENABLED = "background_voice_enabled"
        const val KEY_USER_NAME = "background_voice_user_name"

        const val ACTION_START = "com.pyari.ai.action.START_VOICE_ASSISTANT"
        const val ACTION_STOP = "com.pyari.ai.action.STOP_VOICE_ASSISTANT"
        const val ACTION_STATUS_CHANGED = "com.pyari.ai.action.VOICE_STATUS_CHANGED"

        const val CHANNEL_ID = "pyari_voice_assistant_channel"
        const val NOTIFICATION_ID = 4102

        @Volatile
        var isRunning: Boolean = false
            private set
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var speechRecognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var isSpeaking = false
    private var isListening = false
    private var stopping = false

    private var followUpUntilMs: Long = 0L
    private var restartBackoffMs: Long = 600L

    private val restartListenRunnable = Runnable {
        if (!stopping && !isSpeaking && isEnabledInPrefs() && hasMicPermission()) {
            startListeningCycle()
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        tts = TextToSpeech(this, this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            setEnabledInPrefs(false)
            stopServiceGracefully()
            return START_NOT_STICKY
        }

        // Strict guard: NEVER run silently without both explicit toggle ON and runtime mic permission.
        if (!isEnabledInPrefs() || !hasMicPermission()) {
            stopServiceGracefully()
            return START_NOT_STICKY
        }

        val notification = buildForegroundNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Exception) {
            setEnabledInPrefs(false)
            stopServiceGracefully()
            return START_NOT_STICKY
        }

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            speak("इस मोबाइल पर वॉइस पहचान सेवा उपलब्ध नहीं है।")
            setEnabledInPrefs(false)
            mainHandler.postDelayed({ stopServiceGracefully() }, 3000L)
            return START_NOT_STICKY
        }

        isRunning = true
        notifyStatusChanged()
        scheduleListening(350L)
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        stopping = true
        mainHandler.removeCallbacksAndMessages(null)
        destroyRecognizer()
        tts?.stop()
        tts?.shutdown()
        tts = null
        isRunning = false
        notifyStatusChanged()
        super.onDestroy()
    }

    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) {
            ttsReady = false
            return
        }
        val engine = tts ?: return
        val hiLocale = Locale("hi", "IN")
        val langRes = engine.setLanguage(hiLocale)
        if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
            engine.setLanguage(Locale("en", "IN"))
        } else {
            // Prefer an installed natural female Hindi voice when available.
            val bestFemaleVoice = engine.voices?.firstOrNull { voice ->
                voice.locale.language == "hi" &&
                    (voice.name.contains("female", ignoreCase = true) ||
                        voice.name.contains("hia", ignoreCase = true) ||
                        voice.name.contains("hid", ignoreCase = true) ||
                        voice.name.contains("hin-ind-x-hie", ignoreCase = true))
            }
            if (bestFemaleVoice != null) {
                engine.voice = bestFemaleVoice
            }
        }
        engine.setPitch(1.04f)
        engine.setSpeechRate(0.98f)
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                isSpeaking = true
                mainHandler.post { stopRecognizerTemporarily() }
            }

            override fun onDone(utteranceId: String?) {
                isSpeaking = false
                mainHandler.post { scheduleListening(350L) }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                isSpeaking = false
                mainHandler.post { scheduleListening(500L) }
            }
        })
        ttsReady = true
    }

    private fun startListeningCycle() {
        if (stopping || isSpeaking || isListening) return
        if (!isEnabledInPrefs() || !hasMicPermission()) {
            stopServiceGracefully()
            return
        }

        if (speechRecognizer == null) {
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
                setRecognitionListener(createListener())
            }
        }

        val recognizerIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hi-IN")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "hi-IN")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
        }

        try {
            isListening = true
            speechRecognizer?.startListening(recognizerIntent)
        } catch (_: Exception) {
            isListening = false
            destroyRecognizer()
            scheduleListening(1800L)
        }
    }

    private fun createListener(): RecognitionListener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            restartBackoffMs = 600L
        }

        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}

        override fun onEndOfSpeech() {
            isListening = false
        }

        override fun onError(error: Int) {
            isListening = false
            if (stopping || isSpeaking) return

            val delayMs = when (error) {
                SpeechRecognizer.ERROR_NO_MATCH,
                SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> 500L
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY,
                SpeechRecognizer.ERROR_CLIENT -> {
                    destroyRecognizer()
                    1400L
                }
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                    setEnabledInPrefs(false)
                    stopServiceGracefully()
                    return
                }
                else -> {
                    val next = restartBackoffMs
                    restartBackoffMs = (restartBackoffMs * 2).coerceAtMost(8000L)
                    next
                }
            }
            scheduleListening(delayMs)
        }

        override fun onResults(results: Bundle?) {
            isListening = false
            if (stopping) return

            val candidates = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
            val awaitingFollowUp = System.currentTimeMillis() < followUpUntilMs
            val userName = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getString(KEY_USER_NAME, "")
                .orEmpty()

            var result: CommandExecutionResult? = null
            for (candidate in candidates) {
                val attempt = VoiceCommandHandler.handleCommand(
                    context = this@PyariVoiceService,
                    rawUtterance = candidate,
                    userName = userName,
                    awaitingFollowUp = awaitingFollowUp
                )
                if (attempt.handled) {
                    result = attempt
                    break
                }
            }

            if (result != null) {
                followUpUntilMs = if (result.wakeOnly) {
                    System.currentTimeMillis() + 8_000L
                } else {
                    0L
                }
                if (result.responseText.isNotEmpty()) {
                    speak(result.responseText)
                    return
                }
            }

            scheduleListening(450L)
        }

        override fun onPartialResults(partialResults: Bundle?) {}
        override fun onEvent(eventType: Int, params: Bundle?) {}
    }

    private fun speak(text: String) {
        if (!ttsReady || tts == null || stopping) {
            scheduleListening(500L)
            return
        }
        stopRecognizerTemporarily()
        isSpeaking = true
        val utteranceId = UUID.randomUUID().toString()
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
    }

    private fun stopRecognizerTemporarily() {
        mainHandler.removeCallbacks(restartListenRunnable)
        isListening = false
        try {
            speechRecognizer?.cancel()
        } catch (_: Exception) {
            // ignore
        }
    }

    private fun destroyRecognizer() {
        mainHandler.removeCallbacks(restartListenRunnable)
        isListening = false
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {
            // ignore
        }
        speechRecognizer = null
    }

    private fun scheduleListening(delayMs: Long) {
        if (stopping) return
        mainHandler.removeCallbacks(restartListenRunnable)
        mainHandler.postDelayed(restartListenRunnable, delayMs)
    }

    private fun stopServiceGracefully() {
        stopping = true
        mainHandler.removeCallbacksAndMessages(null)
        destroyRecognizer()
        isRunning = false
        notifyStatusChanged()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    private fun isEnabledInPrefs(): Boolean {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getBoolean(KEY_ENABLED, false)
    }

    private fun setEnabledInPrefs(enabled: Boolean) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_ENABLED, enabled)
            .apply()
    }

    private fun hasMicPermission(): Boolean {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun notifyStatusChanged() {
        sendBroadcast(Intent(ACTION_STATUS_CHANGED).setPackage(packageName))
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.voice_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.voice_channel_description)
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    private fun buildForegroundNotification(): Notification {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, PyariVoiceService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(getString(R.string.voice_notif_title))
            .setContentText(getString(R.string.voice_notif_text))
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(openPending)
            .addAction(0, getString(R.string.voice_notif_stop), stopPending)
            .build()
    }
}
