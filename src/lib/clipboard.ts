interface PyariAndroidAppBridge {
  isNativeApp?: () => boolean;
  getApiBaseUrl?: () => string;
  copyToClipboard?: (text: string) => boolean;
  shareText?: (title: string, text: string) => boolean;
  showToast?: (message: string) => void;
  hapticFeedback?: () => void;
}

declare global {
  interface Window {
    PyariAndroidApp?: PyariAndroidAppBridge;
    __handlePyariBack?: () => boolean;
  }
}

export function isNativeAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.PyariAndroidApp?.isNativeApp?.());
}

export function triggerHaptic(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.PyariAndroidApp?.hapticFeedback === 'function') {
      window.PyariAndroidApp.hapticFeedback();
    }
  } catch {
    // Non-critical UI polish.
  }
}

/**
 * Reliable multi-layer clipboard copy:
 * 1. Native Android ClipboardManager bridge inside the APK (always works on Android 7–15).
 * 2. Async Clipboard API (navigator.clipboard.writeText).
 * 3. Hidden textarea + execCommand('copy') fallback for older WebViews.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  // 1. Native Android ClipboardManager
  try {
    const nativeCopy = window.PyariAndroidApp?.copyToClipboard;
    if (typeof nativeCopy === 'function') {
      const ok = Boolean(nativeCopy.call(window.PyariAndroidApp, text));
      if (ok) {
        triggerHaptic();
        return true;
      }
    }
  } catch {
    // Fall through to browser clipboard APIs.
  }

  // 2. Modern Clipboard API
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      triggerHaptic();
      return true;
    }
  } catch {
    // Fall through to textarea fallback.
  }

  // 3. Legacy fallback for restricted WebViews / older Android browsers
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    if (ok) {
      triggerHaptic();
    }
    return ok;
  } catch {
    return false;
  }
}

export async function shareTextNativeOrWeb(
  title: string,
  text: string
): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  if (!text) return 'failed';

  // 1. Native Android Share Sheet inside the APK
  try {
    const nativeShare = window.PyariAndroidApp?.shareText;
    if (typeof nativeShare === 'function') {
      const ok = Boolean(nativeShare.call(window.PyariAndroidApp, title, text));
      if (ok) return 'shared';
    }
  } catch {
    // Fall through to Web Share API.
  }

  // 2. Web Share API
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return 'shared';
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === 'AbortError') return 'cancelled';
    }
  }

  // 3. Reliable clipboard fallback
  const copied = await copyTextToClipboard(text);
  return copied ? 'copied' : 'failed';
}
