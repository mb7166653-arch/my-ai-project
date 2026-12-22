package com.pyari.ai

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

/**
 * Official Android Device Administration receiver for Pyari AI (com.pyari.ai).
 * Used strictly for the explicit user-triggered "मोबाइल लॉक कर दो" voice command.
 * Does NOT use Accessibility Service or any hidden background control.
 */
class PyariDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
    }

    override fun onDisabled(context: Context, intent: Intent) {
        super.onDisabled(context, intent)
    }
}
