interface PyariAndroidAuthBridge {
  isNativeAndroid?: () => boolean;
  startGoogleSignIn?: () => void;
  clearGoogleSignIn?: () => void;
}

declare global {
  interface Window {
    PyariAndroidAuth?: PyariAndroidAuthBridge;
    __onPyariGoogleIdToken?: (idToken: string) => void;
    __onPyariGoogleSignInError?: (message: string) => void;
  }
}

export function isNativeAndroidWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = window.PyariAndroidAuth;
  return Boolean(bridge && typeof bridge.startGoogleSignIn === 'function');
}

export function requestNativeGoogleSignIn(): Promise<string> {
  return new Promise((resolve, reject) => {
    const bridge = window.PyariAndroidAuth;
    if (!bridge || typeof bridge.startGoogleSignIn !== 'function') {
      reject(new Error('Native Android sign-in bridge is unavailable.'));
      return;
    }

    const cleanup = () => {
      delete window.__onPyariGoogleIdToken;
      delete window.__onPyariGoogleSignInError;
    };

    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error('Google Sign-In timed out. Please try again.'));
    }, 90_000);

    window.__onPyariGoogleIdToken = (idToken: string) => {
      window.clearTimeout(timeoutId);
      cleanup();
      if (idToken && typeof idToken === 'string') {
        resolve(idToken);
      } else {
        reject(new Error('Invalid sign-in token received. Please try again.'));
      }
    };

    window.__onPyariGoogleSignInError = (message: string) => {
      window.clearTimeout(timeoutId);
      cleanup();
      reject(new Error(message || 'Google Sign-In could not be completed.'));
    };

    try {
      bridge.startGoogleSignIn();
    } catch {
      window.clearTimeout(timeoutId);
      cleanup();
      reject(new Error('Could not open native Google Sign-In. Please try again.'));
    }
  });
}

export function clearNativeGoogleSignIn(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.PyariAndroidAuth?.clearGoogleSignIn === 'function') {
      window.PyariAndroidAuth.clearGoogleSignIn();
    }
  } catch {
    // Best-effort clear; Firebase web signOut already completes logout.
  }
}
