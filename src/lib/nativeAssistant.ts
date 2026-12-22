export interface NativeAssistantStatus {
  supported: boolean;
  enabled: boolean;
  running: boolean;
  hasMicPermission: boolean;
  hasNotificationPermission: boolean;
  isDeviceAdminActive: boolean;
}

interface PyariAndroidAssistantBridge {
  isSupported?: () => boolean;
  getStatusJson?: () => string;
  setBackgroundVoiceEnabled?: (enabled: boolean, userName: string) => void;
  requestDeviceAdmin?: () => void;
  openAppSettings?: () => void;
}

declare global {
  interface Window {
    PyariAndroidAssistant?: PyariAndroidAssistantBridge;
    __onPyariAssistantStatus?: (statusJson: string) => void;
  }
}

const DEFAULT_STATUS: NativeAssistantStatus = {
  supported: false,
  enabled: false,
  running: false,
  hasMicPermission: false,
  hasNotificationPermission: false,
  isDeviceAdminActive: false,
};

export function isNativeAssistantSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = window.PyariAndroidAssistant;
  return Boolean(bridge && typeof bridge.setBackgroundVoiceEnabled === 'function');
}

function parseStatusJson(raw: string): NativeAssistantStatus {
  try {
    const parsed = JSON.parse(raw) as Partial<NativeAssistantStatus>;
    return {
      supported: true,
      enabled: Boolean(parsed.enabled),
      running: Boolean(parsed.running),
      hasMicPermission: Boolean(parsed.hasMicPermission),
      hasNotificationPermission: Boolean(parsed.hasNotificationPermission),
      isDeviceAdminActive: Boolean(parsed.isDeviceAdminActive),
    };
  } catch {
    return { ...DEFAULT_STATUS, supported: true };
  }
}

export function getNativeAssistantStatus(): NativeAssistantStatus {
  if (!isNativeAssistantSupported()) {
    return DEFAULT_STATUS;
  }
  try {
    const raw = window.PyariAndroidAssistant?.getStatusJson?.() ?? '';
    return parseStatusJson(raw);
  } catch {
    return { ...DEFAULT_STATUS, supported: true };
  }
}

export function subscribeNativeAssistantStatus(
  onUpdate: (status: NativeAssistantStatus) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  window.__onPyariAssistantStatus = (json: string) => {
    onUpdate(parseStatusJson(json));
  };
  return () => {
    delete window.__onPyariAssistantStatus;
  };
}

export function setNativeBackgroundVoiceEnabled(enabled: boolean, userName: string): void {
  if (!isNativeAssistantSupported()) return;
  window.PyariAndroidAssistant?.setBackgroundVoiceEnabled?.(enabled, userName);
}

export function requestNativeDeviceAdmin(): void {
  if (!isNativeAssistantSupported()) return;
  window.PyariAndroidAssistant?.requestDeviceAdmin?.();
}

export function openNativeAppSettings(): void {
  if (!isNativeAssistantSupported()) return;
  window.PyariAndroidAssistant?.openAppSettings?.();
}
