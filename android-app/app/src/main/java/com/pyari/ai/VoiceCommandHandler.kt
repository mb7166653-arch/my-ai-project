package com.pyari.ai

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import java.util.Locale

data class CommandExecutionResult(
    val handled: Boolean,
    val wakeOnly: Boolean = false,
    val responseText: String = "",
    val executedAction: Boolean = false
)

/**
 * Parses explicit Hindi / Hinglish / English wake-word commands and executes ONLY
 * safe, clearly matched Android actions via official system APIs:
 * - Open YouTube (Intent / PackageManager)
 * - Lock screen (official DevicePolicyManager.lockNow() with explicit Device Admin opt-in)
 * - Open other installed apps (safe PackageManager launcher query, no QUERY_ALL_PACKAGES)
 *
 * Ambiguous speech is ignored safely with zero unintended actions.
 */
object VoiceCommandHandler {

    private val WAKE_PREFIXES = listOf(
        "प्यारी एआई",
        "प्यारी ए आई",
        "प्यारी ai",
        "pyari ai",
        "pyaari ai",
        "hey pyari",
        "हेलो प्यारी",
        "hello pyari",
        "ok pyari",
        "प्यारी",
        "pyari",
        "pyaari"
    )

    // Common Hindi/English app name aliases -> matched safely against launchable installed apps.
    private val APP_ALIASES: Map<String, List<String>> = mapOf(
        "youtube" to listOf("youtube", "यूट्यूब", "यू ट्यूब", "you tube"),
        "whatsapp" to listOf("whatsapp", "व्हाट्सएप", "व्हाट्सऐप", "वॉट्सऐप", "whats app"),
        "chrome" to listOf("chrome", "क्रोम", "google chrome"),
        "camera" to listOf("camera", "कैमरा"),
        "settings" to listOf("settings", "setting", "सेटिंग", "सेटिंग्स"),
        "calculator" to listOf("calculator", "कैलकुलेटर"),
        "clock" to listOf("clock", "अलार्म", "alarm", "घड़ी", "टाइमर"),
        "calendar" to listOf("calendar", "कैलेंडर"),
        "maps" to listOf("maps", "google maps", "मैप", "मैप्स", "नक्शा"),
        "gmail" to listOf("gmail", "जीमेल", "ईमेल", "email"),
        "gallery" to listOf("gallery", "photos", "गैलरी", "फोटो", "फ़ोटो"),
        "messages" to listOf("messages", "message", "sms", "मैसेज", "एसएमएस"),
        "phone" to listOf("phone", "dialer", "कॉल", "फोन डायलर", "डायलर"),
        "instagram" to listOf("instagram", "इंस्टाग्राम", "इंस्टा"),
        "facebook" to listOf("facebook", "फेसबुक"),
        "telegram" to listOf("telegram", "टेलीग्राम"),
        "spotify" to listOf("spotify", "स्पॉटिफाई"),
        "play store" to listOf("play store", "google play", "प्ले स्टोर")
    )

    private val LOCK_PHRASES = listOf(
        "मोबाइल लॉक",
        "फोन लॉक",
        "फ़ोन लॉक",
        "स्क्रीन लॉक",
        "लॉक कर दो",
        "लॉक करो",
        "lock screen",
        "lock my phone",
        "lock phone",
        "lock the phone",
        "lock mobile",
        "mobile lock",
        "phone lock"
    )

    private val OPEN_MARKERS = listOf(
        "खोल दीजिए",
        "खोल दो",
        "खोलना",
        "खोलो",
        "चालू करो",
        "चालू कर दो",
        "ऑन करो",
        "ओपन करो",
        "ओपन कर दो",
        "open ",
        "launch ",
        "start "
    )

    fun extractAfterWakeWord(rawText: String, awaitingFollowUp: Boolean): Pair<Boolean, String> {
        val cleaned = rawText
            .lowercase(Locale.ROOT)
            .replace(Regex("[,.!?;:।]+"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()

        if (cleaned.isEmpty()) return Pair(false, "")

        for (prefix in WAKE_PREFIXES) {
            if (cleaned == prefix) {
                return Pair(true, "")
            }
            if (cleaned.startsWith("$prefix ")) {
                return Pair(true, cleaned.removePrefix("$prefix ").trim())
            }
        }

        // If user already said "प्यारी AI" within the short follow-up window, accept their next command directly.
        if (awaitingFollowUp) {
            return Pair(true, cleaned)
        }

        return Pair(false, "")
    }

    fun handleCommand(
        context: Context,
        rawUtterance: String,
        userName: String,
        awaitingFollowUp: Boolean
    ): CommandExecutionResult {
        val (wakeDetected, commandText) = extractAfterWakeWord(rawUtterance, awaitingFollowUp)
        if (!wakeDetected) {
            return CommandExecutionResult(handled = false)
        }

        val safeName = userName.trim().ifEmpty { "" }
        val politePrefix = if (safeName.isNotEmpty()) "जी $safeName जी" else "जी"

        // Only wake word spoken ("प्यारी AI") — listen for the follow-up command briefly.
        if (commandText.isBlank()) {
            return CommandExecutionResult(
                handled = true,
                wakeOnly = true,
                responseText = if (safeName.isNotEmpty()) "जी $safeName जी, बताइए क्या करूँ?" else "जी, बताइए क्या करूँ?"
            )
        }

        // 1) Explicit Screen Lock Command (Official Device Administration API ONLY).
        if (LOCK_PHRASES.any { commandText.contains(it) }) {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
            val adminComponent = ComponentName(context, PyariDeviceAdminReceiver::class.java)
            return if (dpm != null && dpm.isAdminActive(adminComponent)) {
                try {
                    dpm.lockNow()
                    CommandExecutionResult(
                        handled = true,
                        executedAction = true,
                        responseText = "$politePrefix, आपका मोबाइल लॉक कर रही हूँ।"
                    )
                } catch (_: SecurityException) {
                    CommandExecutionResult(
                        handled = true,
                        executedAction = false,
                        responseText = "मोबाइल लॉक करने की अनुमति उपलब्ध नहीं है। कृपया Settings में जाकर Device Admin चालू करें।"
                    )
                }
            } else {
                CommandExecutionResult(
                    handled = true,
                    executedAction = false,
                    responseText = "मोबाइल लॉक करने के लिए पहले Pyari AI की Settings में जाकर Device Admin अनुमति चालू करें।"
                )
            }
        }

        // 2) Open YouTube Command.
        val wantsOpen = OPEN_MARKERS.any { commandText.contains(it) }
        val mentionsYouTube = APP_ALIASES["youtube"]!!.any { commandText.contains(it) }
        if (wantsOpen && mentionsYouTube) {
            return launchYouTube(context, politePrefix)
        }

        // 3) Open any other installed app safely via PackageManager launch intent.
        if (wantsOpen) {
            val targetName = extractTargetAppName(commandText)
            if (targetName.length >= 2) {
                return launchInstalledAppByName(context, targetName, politePrefix)
            }
        }

        // Ambiguous utterance after wake word — safely take NO phone action.
        return CommandExecutionResult(
            handled = true,
            executedAction = false,
            responseText = "मुझे यह कमांड साफ सुनाई नहीं दिया। कृपया फिर से स्पष्ट रूप से कहें।"
        )
    }

    private fun launchYouTube(context: Context, politePrefix: String): CommandExecutionResult {
        val pm = context.packageManager
        val youtubeIntent = pm.getLaunchIntentForPackage("com.google.android.youtube")
        if (youtubeIntent != null) {
            youtubeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            return try {
                context.startActivity(youtubeIntent)
                CommandExecutionResult(
                    handled = true,
                    executedAction = true,
                    responseText = "$politePrefix, YouTube खोल रही हूँ।"
                )
            } catch (_: Exception) {
                CommandExecutionResult(
                    handled = true,
                    executedAction = false,
                    responseText = "YouTube खोलने में समस्या आई। कृपया फिर से कोशिश करें।"
                )
            }
        }

        // Graceful fallback if YouTube app isn't installed on this phone.
        return try {
            val webIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://m.youtube.com")).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (webIntent.resolveActivity(pm) != null) {
                context.startActivity(webIntent)
                CommandExecutionResult(
                    handled = true,
                    executedAction = true,
                    responseText = "YouTube ऐप नहीं मिला, इसलिए इसे ब्राउज़र में खोल रही हूँ।"
                )
            } else {
                CommandExecutionResult(
                    handled = true,
                    executedAction = false,
                    responseText = "यह ऐप आपके मोबाइल में नहीं मिला।"
                )
            }
        } catch (_: Exception) {
            CommandExecutionResult(
                handled = true,
                executedAction = false,
                responseText = "यह ऐप आपके मोबाइल में नहीं मिला।"
            )
        }
    }

    private fun extractTargetAppName(commandText: String): String {
        var result = commandText
        for (marker in OPEN_MARKERS) {
            result = result.replace(marker, " ")
        }
        // Remove common filler words so matching focuses cleanly on the app name.
        val fillers = listOf("ऐप", "एप", "app", "मेरा", "मेरी", "जरा", "प्लीज़", "please", "the", "my", "कर", "दो", "दीजिए", "को")
        val tokens = result
            .split(" ")
            .map { it.trim() }
            .filter { it.isNotEmpty() && !fillers.contains(it) }
        return tokens.joinToString(" ").trim()
    }

    private fun launchInstalledAppByName(
        context: Context,
        rawTargetName: String,
        politePrefix: String
    ): CommandExecutionResult {
        val pm = context.packageManager
        val normalizedTarget = rawTargetName.lowercase(Locale.ROOT).trim()

        // Expand known Hindi/English alias to its canonical English app name when available.
        var canonicalTarget = normalizedTarget
        for ((canonical, aliases) in APP_ALIASES) {
            if (aliases.any { normalizedTarget == it || normalizedTarget.contains(it) }) {
                canonicalTarget = canonical
                break
            }
        }

        // Special safe system Settings intent.
        if (canonicalTarget == "settings") {
            return try {
                val intent = Intent(android.provider.Settings.ACTION_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
                CommandExecutionResult(
                    handled = true,
                    executedAction = true,
                    responseText = "$politePrefix, Settings खोल रही हूँ।"
                )
            } catch (_: Exception) {
                CommandExecutionResult(
                    handled = true,
                    executedAction = false,
                    responseText = "यह ऐप आपके मोबाइल में नहीं मिला।"
                )
            }
        }

        val mainIntent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }

        val activities = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.queryIntentActivities(mainIntent, PackageManager.ResolveInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            pm.queryIntentActivities(mainIntent, 0)
        }

        var matchedPackage: String? = null
        var matchedLabel: String? = null

        // First pass: exact label match.
        for (info in activities) {
            val label = info.loadLabel(pm)?.toString()?.trim() ?: continue
            val lowerLabel = label.lowercase(Locale.ROOT)
            if (lowerLabel == canonicalTarget || lowerLabel == normalizedTarget) {
                matchedPackage = info.activityInfo.packageName
                matchedLabel = label
                break
            }
        }

        // Second pass: clear substring match (minimum 3 chars to avoid false launches).
        if (matchedPackage == null && canonicalTarget.length >= 3) {
            for (info in activities) {
                val label = info.loadLabel(pm)?.toString()?.trim() ?: continue
                val lowerLabel = label.lowercase(Locale.ROOT)
                if (lowerLabel.contains(canonicalTarget)) {
                    matchedPackage = info.activityInfo.packageName
                    matchedLabel = label
                    break
                }
            }
        }

        if (matchedPackage != null) {
            val launchIntent = pm.getLaunchIntentForPackage(matchedPackage)
            if (launchIntent != null) {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                return try {
                    context.startActivity(launchIntent)
                    CommandExecutionResult(
                        handled = true,
                        executedAction = true,
                        responseText = "$politePrefix, ${matchedLabel ?: canonicalTarget} खोल रही हूँ।"
                    )
                } catch (_: Exception) {
                    CommandExecutionResult(
                        handled = true,
                        executedAction = false,
                        responseText = "यह ऐप खुल नहीं सका। कृपया फिर से कोशिश करें।"
                    )
                }
            }
        }

        return CommandExecutionResult(
            handled = true,
            executedAction = false,
            responseText = "यह ऐप आपके मोबाइल में नहीं मिला।"
        )
    }
}
