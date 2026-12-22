import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronRight,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  LogOut,
  Mic,
  Shield,
  X,
} from 'lucide-react';
import type { UserProfile } from '../lib/firestore';
import {
  LIMITS,
  SUPPORTED_LANGUAGES,
  validateProfileInput,
  type LanguageCode,
} from '../lib/validation';
import {
  getNativeAssistantStatus,
  openNativeAppSettings,
  requestNativeDeviceAdmin,
  setNativeBackgroundVoiceEnabled,
  subscribeNativeAssistantStatus,
  type NativeAssistantStatus,
} from '../lib/nativeAssistant';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: UserProfile;
  onSaveProfile: (updates: { name: string; age: number; language: LanguageCode }) => Promise<void>;
  onLogout: () => Promise<void>;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

type SettingsView = 'main' | 'privacy' | 'terms';

export function SettingsModal({
  isOpen,
  onClose,
  profile,
  onSaveProfile,
  onLogout,
  onRegisterBackHandler,
}: SettingsModalProps) {
  const [view, setView] = useState<SettingsView>('main');
  const [name, setName] = useState(profile.name);
  const [age, setAge] = useState(String(profile.age));
  const [language, setLanguage] = useState<LanguageCode>(profile.language);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [assistantStatus, setAssistantStatus] = useState<NativeAssistantStatus>(() =>
    getNativeAssistantStatus()
  );
  const [showConsentPrompt, setShowConsentPrompt] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setView('main');
      setName(profile.name);
      setAge(String(profile.age));
      setLanguage(profile.language);
      setSaved(false);
      setError(null);
      setShowConsentPrompt(false);
      setAssistantStatus(getNativeAssistantStatus());
    }
  }, [isOpen, profile.name, profile.age, profile.language]);

  useEffect(() => {
    if (!isOpen) return;
    return subscribeNativeAssistantStatus((next) => {
      setAssistantStatus(next);
    });
  }, [isOpen]);

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    if (!isOpen) {
      onRegisterBackHandler(null);
      return;
    }
    onRegisterBackHandler(() => {
      if (showConsentPrompt) {
        setShowConsentPrompt(false);
        return true;
      }
      if (view !== 'main') {
        setView('main');
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [isOpen, view, showConsentPrompt, onRegisterBackHandler]);

  const handleToggleBackgroundVoice = () => {
    if (!assistantStatus.supported) return;
    if (assistantStatus.enabled || assistantStatus.running) {
      setShowConsentPrompt(false);
      setNativeBackgroundVoiceEnabled(false, profile.name);
      setAssistantStatus(getNativeAssistantStatus());
    } else {
      setShowConsentPrompt(true);
    }
  };

  const handleConfirmEnableBackgroundVoice = () => {
    setShowConsentPrompt(false);
    setNativeBackgroundVoiceEnabled(true, profile.name);
  };

  if (!isOpen) return null;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const check = validateProfileInput(name, age);
    if (!check.valid || check.name === undefined || check.age === undefined) {
      setError(check.error || 'Please enter valid profile details.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await onSaveProfile({ name: check.name, age: check.age, language });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1800);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white text-[#0d0d0d] rounded-t-[28px] sm:rounded-[28px] border border-[#e5e5e5] max-h-[88vh] flex flex-col overflow-hidden pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 h-14 flex items-center justify-between border-b border-[#efefef] shrink-0">
          <div className="flex items-center gap-2">
            {view !== 'main' && (
              <button
                type="button"
                onClick={() => setView('main')}
                aria-label="Back to settings"
                className="min-w-[36px] min-h-[36px] -ml-1.5 rounded-full flex items-center justify-center text-[#0d0d0d] hover:bg-[#f4f4f4] transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <h2 id="settings-title" className="text-[16px] font-semibold tracking-tight">
              {view === 'main'
                ? 'Settings'
                : view === 'privacy'
                ? 'Privacy Policy'
                : 'Terms and Conditions'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-w-[36px] min-h-[36px] -mr-1.5 rounded-full flex items-center justify-center text-[#555555] hover:bg-[#f4f4f4] hover:text-[#0d0d0d] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 pyari-scroll">
          {view === 'main' && (
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label
                  htmlFor="settings-language"
                  className="block text-[13px] font-medium text-[#3d3d3d] mb-1.5"
                >
                  Language
                </label>
                <select
                  id="settings-language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as LanguageCode)}
                  className="w-full min-h-[46px] rounded-2xl border border-[#d9d9d9] bg-white px-4 text-[14.5px] text-[#0d0d0d] focus:outline-none focus:border-[#0d0d0d] transition-colors cursor-pointer"
                >
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label === 'Auto-detect'
                        ? 'Auto-detect (match my message)'
                        : `${lang.label} (${lang.nativeLabel})`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="settings-name"
                  className="block text-[13px] font-medium text-[#3d3d3d] mb-1.5"
                >
                  User name
                </label>
                <input
                  id="settings-name"
                  type="text"
                  required
                  maxLength={LIMITS.nameMax}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[46px] rounded-2xl border border-[#d9d9d9] bg-white px-4 text-[14.5px] text-[#0d0d0d] focus:outline-none focus:border-[#0d0d0d] transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="settings-age"
                  className="block text-[13px] font-medium text-[#3d3d3d] mb-1.5"
                >
                  User age
                </label>
                <input
                  id="settings-age"
                  type="number"
                  required
                  inputMode="numeric"
                  min={LIMITS.ageMin}
                  max={LIMITS.ageMax}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="w-full min-h-[46px] rounded-2xl border border-[#d9d9d9] bg-white px-4 text-[14.5px] text-[#0d0d0d] focus:outline-none focus:border-[#0d0d0d] transition-colors tabular-nums"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-2xl border border-[#e5e5e5] bg-[#fafafa] px-3.5 py-2.5 text-sm text-[#3d3d3d]"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#b91c1c]" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[48px] rounded-full bg-[#0d0d0d] text-white text-[14.5px] font-medium flex items-center justify-center gap-2 hover:bg-[#262626] transition-colors cursor-pointer disabled:opacity-60"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : saved ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Saved</span>
                  </>
                ) : (
                  <span>Save Changes</span>
                )}
              </button>

              {/* Optional Background Voice Assistant (strictly OFF by default) */}
              <div className="pt-4 border-t border-[#efefef] space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[14px] font-medium text-[#0d0d0d]">
                      <Mic className="w-4 h-4 text-[#4a4a4a] shrink-0" />
                      <span>Background Voice Assistant</span>
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-[#666666]">
                      डिफॉल्ट रूप से बंद रहता है। चालू करने पर आप &ldquo;प्यारी AI&rdquo; बोलकर YouTube, अन्य ऐप खोल सकती हैं या स्क्रीन लॉक कर सकती हैं।
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={assistantStatus.enabled && assistantStatus.running}
                    aria-label="Toggle Background Voice Assistant"
                    disabled={!assistantStatus.supported}
                    onClick={handleToggleBackgroundVoice}
                    className={`relative shrink-0 w-12 h-7 rounded-full border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      assistantStatus.enabled && assistantStatus.running
                        ? 'bg-[#0d0d0d] border-[#0d0d0d]'
                        : 'bg-[#e5e5e5] border-[#d4d4d4]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        assistantStatus.enabled && assistantStatus.running
                          ? 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {!assistantStatus.supported ? (
                  <p className="rounded-2xl border border-[#e5e5e5] bg-[#fafafa] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#555555]">
                    यह फ़ीचर केवल इंस्टॉल किए गए Pyari AI Android ऐप में काम करता है। वेब ब्राउज़र में सिस्टम कमांड नकली रूप से नहीं चलाए जाते।
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {showConsentPrompt && (
                      <div className="rounded-2xl border border-[#d4d4d4] bg-[#fafafa] p-3.5 space-y-2.5 text-[12.5px] leading-relaxed text-[#262626]">
                        <p className="font-semibold text-[#0d0d0d]">अनुमति की पुष्टि करें</p>
                        <ul className="list-disc pl-4 space-y-1 text-[#4a4a4a]">
                          <li>
                            <strong>Microphone अनुमति:</strong> &ldquo;प्यारी AI&rdquo; वेक वर्ड सुनने के लिए। कोई भी ऑडियो रिकॉर्ड या सेव नहीं होगा।
                          </li>
                          <li>
                            <strong>Foreground Notification:</strong> माइक्रोफोन सक्रिय रहने पर हमेशा स्पष्ट Notification दिखेगा, जहाँ से आप तुरंत &ldquo;बंद करें&rdquo; दबा सकती हैं।
                          </li>
                          <li>
                            <strong>Privacy:</strong> यह कभी छिपकर काम नहीं करेगा। Settings से आप इसे कभी भी बंद कर सकती हैं।
                          </li>
                        </ul>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={handleConfirmEnableBackgroundVoice}
                            className="flex-1 min-h-[38px] rounded-full bg-[#0d0d0d] text-white text-[13px] font-medium hover:bg-[#262626] transition-colors cursor-pointer"
                          >
                            समझ गई, चालू करें
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowConsentPrompt(false)}
                            className="px-4 min-h-[38px] rounded-full border border-[#d4d4d4] bg-white text-[13px] text-[#3d3d3d] hover:bg-[#f4f4f4] transition-colors cursor-pointer"
                          >
                            रद्द करें
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Permission status & official Device Admin control */}
                    <div className="rounded-2xl border border-[#efefef] bg-[#fafafa] p-3 space-y-2 text-[12px] text-[#4a4a4a]">
                      <div className="flex items-center justify-between">
                        <span>Microphone permission</span>
                        <span className={assistantStatus.hasMicPermission ? 'font-medium text-[#0d0d0d]' : 'text-[#767676]'}>
                          {assistantStatus.hasMicPermission ? 'Allowed' : 'Not granted'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>Active mic notification</span>
                        <span className={assistantStatus.hasNotificationPermission ? 'font-medium text-[#0d0d0d]' : 'text-[#767676]'}>
                          {assistantStatus.hasNotificationPermission ? 'Allowed' : 'Recommended'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>Screen lock (Device Admin)</span>
                        <span className={assistantStatus.isDeviceAdminActive ? 'font-medium text-[#0d0d0d]' : 'text-[#767676]'}>
                          {assistantStatus.isDeviceAdminActive ? 'Active' : 'Off'}
                        </span>
                      </div>

                      <div className="pt-1.5 flex flex-wrap gap-2">
                        {!assistantStatus.isDeviceAdminActive && (
                          <button
                            type="button"
                            onClick={() => requestNativeDeviceAdmin()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d4d4d4] bg-white text-[12px] font-medium text-[#0d0d0d] hover:bg-[#f4f4f4] transition-colors cursor-pointer"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>Enable Device Admin (Lock)</span>
                          </button>
                        )}
                        {(!assistantStatus.hasMicPermission || !assistantStatus.hasNotificationPermission) && (
                          <button
                            type="button"
                            onClick={() => openNativeAppSettings()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d4d4d4] bg-white text-[12px] text-[#3d3d3d] hover:bg-[#f4f4f4] transition-colors cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>App Permissions</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#efefef] space-y-1">
                <button
                  type="button"
                  onClick={() => setView('privacy')}
                  className="w-full min-h-[46px] px-2 rounded-xl flex items-center justify-between text-[14.5px] text-[#0d0d0d] hover:bg-[#f5f5f5] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <Shield className="w-4 h-4 text-[#666666]" />
                    Privacy Policy
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#8e8e8e]" />
                </button>

                <button
                  type="button"
                  onClick={() => setView('terms')}
                  className="w-full min-h-[46px] px-2 rounded-xl flex items-center justify-between text-[14.5px] text-[#0d0d0d] hover:bg-[#f5f5f5] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <FileText className="w-4 h-4 text-[#666666]" />
                    Terms and Conditions
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#8e8e8e]" />
                </button>
              </div>

              <div className="pt-2 border-t border-[#efefef]">
                <button
                  type="button"
                  onClick={() => void onLogout()}
                  className="w-full min-h-[46px] px-2 rounded-xl flex items-center gap-3 text-[14.5px] font-medium text-[#b91c1c] hover:bg-[#fafafa] transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Logout</span>
                </button>
              </div>
            </form>
          )}

          {view === 'privacy' && (
            <div className="space-y-4 text-[14px] leading-relaxed text-[#3d3d3d]">
              <p>
                Pyari AI respects your privacy and stores only the information needed to provide
                personalized conversations.
              </p>
              <div>
                <h3 className="font-semibold text-[#0d0d0d] mb-1">Data we store</h3>
                <p>
                  We use Google Sign-In via Firebase Authentication. In Cloud Firestore, we store
                  your chosen name, age, language preference, saved chat messages, and message
                  like/dislike feedback isolated strictly to your account.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-[#0d0d0d] mb-1">AI processing</h3>
                <p>
                  When you send a message, only your current conversation context, name, age, and
                  selected language are sent through our backend server to the Google Gemini API to
                  generate a reply. We never send your Google password or email address to the AI.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-[#0d0d0d] mb-1">Optional Background Voice Assistant</h3>
                <p>
                  Background Voice Assistant is strictly OFF by default. If you turn it ON inside
                  the Android app, it runs a visible foreground service with an ongoing notification
                  and one-tap Stop button. It uses on-device Android speech recognition only to detect
                  &ldquo;प्यारी AI&rdquo; commands and never records, saves, or uploads private audio.
                  The screen-lock command uses Android&apos;s official Device Administration API only
                  after your explicit approval.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-[#0d0d0d] mb-1">Your controls</h3>
                <p>
                  You can update your name, age, and language, disable Background Voice Assistant
                  anytime in Settings, delete any saved conversation from the menu, and log out
                  whenever you choose.
                </p>
              </div>
            </div>
          )}

          {view === 'terms' && (
            <div className="space-y-4 text-[14px] leading-relaxed text-[#3d3d3d]">
              <p>
                By using Pyari AI, you agree to use the service respectfully and within applicable
                laws.
              </p>
              <div>
                <h3 className="font-semibold text-[#0d0d0d] mb-1">AI-generated responses</h3>
                <p>
                  Responses are generated by Google Gemini. AI can make mistakes, so please verify
                  important medical, legal, financial, or academic facts independently.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-[#0d0d0d] mb-1">Service scope & limits</h3>
                <p>
                  Pyari AI supports text chat, voice input, camera AI, and live voice conversations
                  powered by free-tier Google Gemini access. Rate limits may apply during periods of
                  high usage.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-[#0d0d0d] mb-1">Acceptable use</h3>
                <p>
                  Please do not use Pyari AI to generate harmful, illegal, abusive, or deceptive
                  content, or attempt to bypass usage limits or access other users&apos; data.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
