const BUNDLED_ANDROID_HOST = 'appassets.androidplatform.net';

export function isBundledAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.toLowerCase() === BUNDLED_ANDROID_HOST;
}

function sanitizeBaseUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

/**
 * Returns the HTTPS backend origin for Gemini AI API calls.
 * - On normal web hosting, returns '' so requests stay same-origin (/api/chat, /api/live).
 * - Inside the locally bundled Android APK (appassets.androidplatform.net), reads the
 *   configured Production Backend URL from BuildConfig (PYARI_API_BASE_URL) or env var.
 */
export function getApiBaseUrl(): string {
  if (!isBundledAndroidApp()) {
    const envUrl = sanitizeBaseUrl(import.meta.env.VITE_PYARI_API_BASE_URL as string | undefined);
    return envUrl;
  }

  try {
    const nativeUrl = window.PyariAndroidApp?.getApiBaseUrl?.();
    const cleanedNative = sanitizeBaseUrl(nativeUrl);
    if (cleanedNative) return cleanedNative;
  } catch {
    // Fall through to build-time env URL.
  }

  return sanitizeBaseUrl(import.meta.env.VITE_PYARI_API_BASE_URL as string | undefined);
}

export function buildChatApiUrl(): string {
  const base = getApiBaseUrl();
  if (isBundledAndroidApp() && !base) {
    throw new Error(
      'AI सर्वर का Production URL अभी सेट नहीं है। कृपया पब्लिश किया गया सर्वर URL GitHub Secrets (PYARI_API_BASE_URL) में जोड़कर नया APK बनाएँ।'
    );
  }
  return base ? `${base}/api/chat` : '/api/chat';
}

export function buildLiveWsUrl(): string {
  if (!isBundledAndroidApp()) {
    const envBase = getApiBaseUrl();
    if (envBase) {
      const u = new URL(envBase);
      return `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}/api/live`;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/api/live`;
  }

  const base = getApiBaseUrl();
  if (!base) {
    throw new Error(
      'Live Voice के लिए Production सर्वर URL अभी सेट नहीं है। कृपया GitHub Secrets में PYARI_API_BASE_URL जोड़कर नया APK बनाएँ।'
    );
  }
  const u = new URL(base);
  return `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}/api/live`;
}
