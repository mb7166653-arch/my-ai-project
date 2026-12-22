import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ArrowUp,
  AudioLines,
  Camera,
  Menu,
  Mic,
  MicOff,
  Square,
  SquarePen,
  WifiOff,
  X,
} from 'lucide-react';
import { auth, getReadableFirestoreError, googleProvider } from './lib/firebase';
import {
  createChatThread,
  createUserProfile,
  deleteChatThread,
  fetchChatMessages,
  fetchUserChats,
  fetchUserProfile,
  replaceAssistantMessageContent,
  saveChatMessage,
  updateChatThreadMeta,
  updateMessageFeedback,
  updateUserProfile,
  type ChatThread,
  type UserProfile,
} from './lib/firestore';
import { streamPyariReply, type AttachedPhotoPayload } from './lib/chatApi';
import {
  clearNativeGoogleSignIn,
  isNativeAndroidWebView,
  requestNativeGoogleSignIn,
} from './lib/nativeAuth';
import { copyTextToClipboard, shareTextNativeOrWeb } from './lib/clipboard';
import {
  createDocumentId,
  LIMITS,
  makeChatTitle,
  type LanguageCode,
  type MessageFeedback,
} from './lib/validation';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useVoiceInput } from './hooks/useVoiceInput';
import { BrandMark } from './components/BrandMark';
import { WelcomeScreen } from './components/WelcomeScreen';
import { ProfileSetupScreen } from './components/ProfileSetupScreen';
import { ChatDrawer } from './components/ChatDrawer';
import { MessageBubble, type DisplayMessage } from './components/MessageBubble';
import { SettingsModal } from './components/SettingsModal';
import { CameraModal, type CapturedPhoto } from './components/CameraModal';
import { LiveVoiceModal } from './components/LiveVoiceModal';

const STARTER_PROMPTS = [
  'Write a heartfelt two-line Hindi shayari',
  'Help me plan a 5-minute YouTube video script',
  'Explain photosynthesis simply for revision',
  'How can I grow a new YouTube channel consistently?',
];

export default function App() {
  const isOnline = useOnlineStatus();
  const { isInstallable, install } = usePWAInstall();

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  const [chats, setChats] = useState<ChatThread[]>([]);
  const [loadingChats, setLoadingChats] = useState(false);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [composerText, setComposerText] = useState('');
  const [attachedPhoto, setAttachedPhoto] = useState<CapturedPhoto | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composerTextRef = useRef('');
  const toastTimerRef = useRef<number | null>(null);
  const settingsBackRef = useRef<(() => boolean) | null>(null);

  const registerSettingsBackHandler = useCallback((handler: (() => boolean) | null) => {
    settingsBackRef.current = handler;
  }, []);

  composerTextRef.current = composerText;

  const {
    isListening,
    voiceError,
    startListening,
    stopListening,
    clearVoiceError,
  } = useVoiceInput({
    language: profile?.language ?? 'auto',
    getBaseText: useCallback(() => composerTextRef.current, []),
    onTranscript: useCallback((nextText: string) => {
      setComposerText(nextText.slice(0, LIMITS.promptMax));
    }, []),
  });

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  // Scroll smoothly to bottom as messages arrive.
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
  }, [messages, isStreaming]);

  // Auto-resize composer textarea cleanly.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [composerText]);

  // Watch Firebase Auth state.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setProfile(null);
        setChats([]);
        setActiveChatId(null);
        setMessages([]);
      }
    });
    return unsubscribe;
  }, []);

  // Load user profile and recent chats once authenticated.
  const uid = user?.uid ?? null;
  useEffect(() => {
    if (!authReady || !uid) return;
    let cancelled = false;

    const loadInitialData = async () => {
      setLoadingProfile(true);
      setLoadingChats(true);
      try {
        const fetchedProfile = await fetchUserProfile(uid);
        if (cancelled) return;
        setProfile(fetchedProfile);
        if (fetchedProfile) {
          const fetchedChats = await fetchUserChats(uid);
          if (!cancelled) {
            setChats(fetchedChats);
          }
        }
      } catch (err) {
        if (!cancelled) {
          showToast(getReadableFirestoreError(err));
        }
      } finally {
        if (!cancelled) {
          setLoadingProfile(false);
          setLoadingChats(false);
        }
      }
    };

    void loadInitialData();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid, showToast]);

  // Clean up any in-flight stream on unmount.
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Coordinate Android hardware/gesture Back button & desktop Escape key across all SPA overlays.
  useEffect(() => {
    const handleBack = (): boolean => {
      if (liveVoiceOpen) {
        setLiveVoiceOpen(false);
        return true;
      }
      if (cameraOpen) {
        setCameraOpen(false);
        return true;
      }
      if (settingsOpen) {
        if (settingsBackRef.current?.()) {
          return true;
        }
        setSettingsOpen(false);
        return true;
      }
      if (drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      return false;
    };

    window.__handlePyariBack = handleBack;

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && (settingsOpen || drawerOpen)) {
        handleBack();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      delete window.__handlePyariBack;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [liveVoiceOpen, cameraOpen, settingsOpen, drawerOpen]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      if (isNativeAndroidWebView()) {
        const idToken = await requestNativeGoogleSignIn();
        const credential = GoogleAuthProvider.credential(idToken);
        await signInWithCredential(auth, credential);
        return;
      }
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      if (isNativeAndroidWebView()) {
        const msg = err instanceof Error ? err.message : '';
        setAuthError(msg || 'Google Sign-In could not be completed. Please try again.');
        return;
      }
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('Sign-in was cancelled. Please try again.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Pop-up was blocked by your browser. Please allow pop-ups and try again.');
      } else if (code === 'auth/network-request-failed') {
        setAuthError('Network error. Please check your internet connection and try again.');
      } else {
        setAuthError('Google Sign-In could not be completed. Please try again.');
      }
    }
  };

  const handleSaveInitialProfile = async (name: string, age: number) => {
    if (!user) return;
    await createUserProfile(user.uid, name, age, 'auto');
    const created = await fetchUserProfile(user.uid);
    if (created) {
      setProfile(created);
    } else {
      setProfile({
        uid: user.uid,
        name,
        age,
        language: 'auto',
        createdAt: null,
        updatedAt: null,
      });
    }
    const existingChats = await fetchUserChats(user.uid);
    setChats(existingChats);
  };

  const handleLogout = async () => {
    abortControllerRef.current?.abort();
    stopListening();
    setAttachedPhoto(null);
    setCameraOpen(false);
    setLiveVoiceOpen(false);
    setSettingsOpen(false);
    setDrawerOpen(false);
    await signOut(auth);
    clearNativeGoogleSignIn();
  };

  const handleOpenLiveVoice = () => {
    if (!isOnline) {
      showToast('Live Voice needs an internet connection.');
      return;
    }
    if (isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    if (isListening) {
      stopListening();
    }
    clearVoiceError();
    setCameraOpen(false);
    setDrawerOpen(false);
    setLiveVoiceOpen(true);
  };

  const handleNewChat = () => {
    if (isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    if (isListening) {
      stopListening();
    }
    clearVoiceError();
    setAttachedPhoto(null);
    setCameraOpen(false);
    setLiveVoiceOpen(false);
    setActiveChatId(null);
    setMessages([]);
    setComposerText('');
    textareaRef.current?.focus();
  };

  const handleSelectChat = async (chatId: string) => {
    if (!user) return;
    if (isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    setActiveChatId(chatId);
    setLoadingMessages(true);
    try {
      const loaded = await fetchChatMessages(user.uid, chatId);
      setMessages(
        loaded.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          feedback: m.feedback,
        }))
      );
    } catch (err) {
      showToast(getReadableFirestoreError(err));
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  };

  const handleDeleteChat = async (chatId: string) => {
    if (!user) return;
    try {
      await deleteChatThread(user.uid, chatId);
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      if (activeChatId === chatId) {
        setActiveChatId(null);
        setMessages([]);
      }
      showToast('Chat deleted.');
    } catch (err) {
      showToast(getReadableFirestoreError(err));
    }
  };

  const handleChangeLanguage = async (nextLang: LanguageCode) => {
    if (!user || !profile || nextLang === profile.language) return;
    setProfile({ ...profile, language: nextLang });
    try {
      await updateUserProfile(user.uid, { language: nextLang });
      showToast(nextLang === 'auto' ? 'Language set to Auto-detect.' : 'Language updated.');
    } catch (err) {
      setProfile(profile);
      showToast(getReadableFirestoreError(err));
    }
  };

  const handleUpdateSettings = async (updates: {
    name: string;
    age: number;
    language: LanguageCode;
  }) => {
    if (!user || !profile) return;
    await updateUserProfile(user.uid, updates);
    setProfile({
      ...profile,
      name: updates.name,
      age: updates.age,
      language: updates.language,
    });
    showToast('Settings saved.');
  };

  const handleCopy = async (content: string): Promise<boolean> => {
    const ok = await copyTextToClipboard(content);
    showToast(ok ? 'Copied to clipboard.' : 'Could not copy text.');
    return ok;
  };

  const handleShare = async (content: string) => {
    const result = await shareTextNativeOrWeb('Pyari AI', content);
    if (result === 'copied') {
      showToast('Copied to clipboard.');
    } else if (result === 'failed') {
      showToast('Could not share text.');
    }
  };

  const handleFeedback = async (messageId: string, next: MessageFeedback) => {
    if (!user || !activeChatId) return;
    const prevMessages = messages;
    setMessages((curr) =>
      curr.map((m) => (m.id === messageId ? { ...m, feedback: next } : m))
    );
    try {
      await updateMessageFeedback(user.uid, activeChatId, messageId, next);
    } catch (err) {
      setMessages(prevMessages);
      showToast(getReadableFirestoreError(err));
    }
  };

  const runAssistantStream = async (
    targetChatId: string,
    targetAssistantId: string,
    historyForApi: { role: 'user' | 'assistant'; content: string }[],
    isRegenerate: boolean,
    nextMessageCount: number,
    image?: AttachedPhotoPayload
  ) => {
    if (!user || !profile) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsStreaming(true);

    let accumulated = '';
    try {
      accumulated = await streamPyariReply({
        messages: historyForApi,
        image,
        profile: {
          name: profile.name,
          age: profile.age,
          language: profile.language,
        },
        signal: controller.signal,
        onDelta: (chunk) => {
          setMessages((curr) =>
            curr.map((m) =>
              m.id === targetAssistantId
                ? { ...m, content: m.content + chunk, isError: false }
                : m
            )
          );
        },
      });

      const finalContent = accumulated.trim();
      if (finalContent) {
        setMessages((curr) =>
          curr.map((m) =>
            m.id === targetAssistantId
              ? { ...m, content: finalContent, isStreaming: false, isError: false }
              : m
          )
        );

        try {
          if (isRegenerate) {
            await replaceAssistantMessageContent(
              user.uid,
              targetChatId,
              targetAssistantId,
              finalContent
            );
          } else {
            await saveChatMessage(
              user.uid,
              targetChatId,
              targetAssistantId,
              'assistant',
              finalContent
            );
          }
          await updateChatThreadMeta(user.uid, targetChatId, {
            lastMessagePreview: finalContent,
            messageCount: nextMessageCount,
          });
          setChats((curr) => {
            const exists = curr.find((c) => c.id === targetChatId);
            if (!exists) return curr;
            const updated: ChatThread = {
              ...exists,
              lastMessagePreview: finalContent.slice(0, LIMITS.previewMax),
              messageCount: nextMessageCount,
            };
            return [updated, ...curr.filter((c) => c.id !== targetChatId)];
          });
        } catch (dbErr) {
          showToast(getReadableFirestoreError(dbErr));
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        const partial = accumulated.trim();
        if (partial) {
          setMessages((curr) =>
            curr.map((m) =>
              m.id === targetAssistantId ? { ...m, content: partial, isStreaming: false } : m
            )
          );
          try {
            if (isRegenerate) {
              await replaceAssistantMessageContent(
                user.uid,
                targetChatId,
                targetAssistantId,
                partial
              );
            } else {
              await saveChatMessage(
                user.uid,
                targetChatId,
                targetAssistantId,
                'assistant',
                partial
              );
              await updateChatThreadMeta(user.uid, targetChatId, {
                lastMessagePreview: partial,
                messageCount: nextMessageCount,
              });
            }
          } catch {
            // ignore save error on aborted turn
          }
        } else {
          setMessages((curr) => curr.filter((m) => m.id !== targetAssistantId));
        }
      } else {
        const errMsg =
          err instanceof Error
            ? err.message
            : 'Unable to reach Pyari AI right now. Please try again.';
        setMessages((curr) =>
          curr.map((m) =>
            m.id === targetAssistantId
              ? { ...m, content: errMsg, isStreaming: false, isError: true }
              : m
          )
        );
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsStreaming(false);
    }
  };

  const handleSendMessage = async (rawPrompt?: string) => {
    if (!user || !profile || isStreaming) return;
    if (isListening) {
      stopListening();
    }
    clearVoiceError();

    const photoToSend = rawPrompt === undefined ? attachedPhoto : null;
    const typedText = (rawPrompt ?? composerText).trim().slice(0, LIMITS.promptMax);
    if (!typedText && !photoToSend) return;

    const defaultPhotoPrompt =
      profile.language === 'hi'
        ? 'इस फ़ोटो में क्या है? कृपया साफ़ और सरल भाषा में समझाएँ।'
        : profile.language === 'bn'
          ? 'এই ছবিতে কী আছে? অনুগ্রহ করে সহজ ভাষায় ব্যাখ্যা করুন।'
          : 'Identify what is in this photo and explain it clearly.';

    const text = typedText || defaultPhotoPrompt;
    const storedUserText = photoToSend
      ? typedText
        ? `[Photo] ${typedText}`
        : `[Photo] ${defaultPhotoPrompt}`
      : text;

    if (!isOnline) {
      showToast('You are offline. Check your internet connection.');
      return;
    }

    setComposerText('');
    setAttachedPhoto(null);

    const isNewChat = !activeChatId;
    const targetChatId = activeChatId ?? createDocumentId('chat');
    const userMessageId = createDocumentId('msg');
    const assistantMessageId = createDocumentId('msg');

    const priorValidMessages = messages
      .filter((m) => !m.isError && m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));

    const nextHistory = [...priorValidMessages, { role: 'user' as const, content: text }];

    const userMsg: DisplayMessage = {
      id: userMessageId,
      role: 'user',
      content: text,
      feedback: 'none',
      imagePreviewUrl: photoToSend?.previewUrl,
    };
    const placeholderAssistant: DisplayMessage = {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
      feedback: 'none',
      isStreaming: true,
    };

    if (isNewChat) {
      setActiveChatId(targetChatId);
    }
    setMessages((curr) => [...curr, userMsg, placeholderAssistant]);

    try {
      if (isNewChat) {
        await createChatThread(user.uid, targetChatId, storedUserText);
        setChats((curr) => [
          {
            id: targetChatId,
            ownerId: user.uid,
            title: makeChatTitle(storedUserText),
            lastMessagePreview: storedUserText.slice(0, LIMITS.previewMax),
            messageCount: 1,
            createdAt: null,
            updatedAt: null,
          },
          ...curr,
        ]);
      }
      await saveChatMessage(user.uid, targetChatId, userMessageId, 'user', storedUserText);
      await updateChatThreadMeta(user.uid, targetChatId, {
        lastMessagePreview: storedUserText,
        messageCount: priorValidMessages.length + 1,
      });
    } catch (err) {
      showToast(getReadableFirestoreError(err));
    }

    await runAssistantStream(
      targetChatId,
      assistantMessageId,
      nextHistory,
      false,
      priorValidMessages.length + 2,
      photoToSend ? { mimeType: photoToSend.mimeType, data: photoToSend.data } : undefined
    );
  };

  const handleRegenerate = async (assistantMessageIndex: number) => {
    if (!user || !profile || !activeChatId || isStreaming) return;
    if (!isOnline) {
      showToast('You are offline. Check your internet connection.');
      return;
    }

    const assistantMsg = messages[assistantMessageIndex];
    if (!assistantMsg || assistantMsg.role !== 'assistant') return;

    const contextUpToUser = messages
      .slice(0, assistantMessageIndex)
      .filter((m) => !m.isError && m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));

    if (
      contextUpToUser.length === 0 ||
      contextUpToUser[contextUpToUser.length - 1].role !== 'user'
    ) {
      return;
    }

    const wasSaved = !assistantMsg.isError;
    setMessages((curr) =>
      curr.map((m, idx) =>
        idx === assistantMessageIndex
          ? { ...m, content: '', feedback: 'none', isStreaming: true, isError: false }
          : m
      )
    );

    await runAssistantStream(
      activeChatId,
      assistantMsg.id,
      contextUpToUser,
      wasSaved,
      contextUpToUser.length + 1
    );
  };

  const handleStopGeneration = () => {
    abortControllerRef.current?.abort();
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleSendMessage();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      const isTouch =
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(pointer: coarse)').matches;
      if (!isTouch) {
        e.preventDefault();
        void handleSendMessage();
      }
    }
  };

  // Loading auth state
  if (!authReady || (user && loadingProfile)) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center gap-3">
        <BrandMark size={48} className="animate-pulse" />
        <p className="text-sm text-[#767676]">Loading Pyari AI...</p>
      </div>
    );
  }

  // First-time Login Screen
  if (!user) {
    return <WelcomeScreen onSignIn={handleGoogleSignIn} error={authError} />;
  }

  // Profile Setup Screen (Name + Age only)
  if (!profile) {
    return (
      <ProfileSetupScreen
        initialName={user.displayName ?? ''}
        onSave={handleSaveInitialProfile}
        onSignOut={handleLogout}
      />
    );
  }

  return (
    <div className="h-[100dvh] w-full bg-white text-[#0d0d0d] flex overflow-hidden">
      {/* Navigation Drawer */}
      <ChatDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        chats={chats}
        activeChatId={activeChatId}
        profile={profile}
        loadingChats={loadingChats}
        isInstallable={isInstallable}
        onInstallApp={install}
        onNewChat={handleNewChat}
        onSelectChat={(id) => void handleSelectChat(id)}
        onDeleteChat={handleDeleteChat}
        onChangeLanguage={handleChangeLanguage}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col h-full bg-white">
        {/* Minimal 3-Zone Top Bar */}
        <header className="h-14 shrink-0 px-3 sm:px-4 flex items-center justify-between border-b border-[#efefef] bg-white pt-safe">
          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            aria-label="Open menu"
            className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-[#0d0d0d] hover:bg-[#f4f4f4] transition-colors cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={handleNewChat}
            className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-[#0d0d0d] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BrandMark size={24} />
            <span>Pyari AI</span>
          </button>

          <button
            type="button"
            onClick={handleNewChat}
            aria-label="New chat"
            title="New chat"
            className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-[#0d0d0d] hover:bg-[#f4f4f4] transition-colors cursor-pointer shrink-0"
          >
            <SquarePen className="w-5 h-5" />
          </button>
        </header>

        {/* Offline Banner */}
        {!isOnline && (
          <div
            role="status"
            className="shrink-0 bg-[#f4f4f4] border-b border-[#e5e5e5] px-4 py-2 flex items-center justify-center gap-2 text-xs text-[#3d3d3d]"
          >
            <WifiOff className="w-3.5 h-3.5" />
            <span>You are offline. Saved chats remain visible.</span>
          </div>
        )}

        {/* Chat Area */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 pyari-scroll">
          <div className="max-w-3xl mx-auto w-full min-h-full flex flex-col">
            {loadingMessages ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 gap-2.5 text-sm text-[#767676]">
                <div className="flex items-center gap-1.5">
                  <span className="pyari-dot w-2 h-2 rounded-full bg-[#0d0d0d]" />
                  <span className="pyari-dot w-2 h-2 rounded-full bg-[#0d0d0d]" />
                  <span className="pyari-dot w-2 h-2 rounded-full bg-[#0d0d0d]" />
                </div>
                <span>Loading conversation...</span>
              </div>
            ) : messages.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-10 text-center">
                <BrandMark size={52} className="mb-4" />
                <h1 className="text-[24px] sm:text-[28px] font-semibold tracking-tight text-[#0d0d0d]">
                  Hi {profile.name}, how can I help?
                </h1>
                <p className="mt-2 text-sm text-[#767676] max-w-md">
                  Ask anything in Hindi, English, Bengali, or your preferred language.
                </p>

                <div className="mt-8 w-full max-w-xl grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleSendMessage(prompt)}
                      className="min-h-[52px] px-4 py-3 rounded-2xl border border-[#e5e5e5] bg-white text-[13.5px] leading-snug text-[#262626] hover:bg-[#f7f7f8] hover:border-[#d4d4d4] active:scale-[0.99] transition-all cursor-pointer text-left"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="py-6 space-y-6">
                {messages.map((msg, index) => {
                  const isLastAssistant =
                    msg.role === 'assistant' && index === messages.length - 1;
                  return (
                    <MessageBubble
                      key={msg.id}
                      message={msg}
                      canRegenerate={isLastAssistant && !isStreaming}
                      onCopy={handleCopy}
                      onFeedback={handleFeedback}
                      onShare={handleShare}
                      onRegenerate={() => void handleRegenerate(index)}
                    />
                  );
                })}
                <div ref={messagesEndRef} className="h-2" />
              </div>
            )}
          </div>
        </main>

        {/* Large Rounded ChatGPT-style Message Composer with Camera & Voice Input */}
        <footer className="shrink-0 px-3 sm:px-6 pt-2 pb-safe bg-white">
          <div className="max-w-3xl mx-auto w-full">
            {/* Voice status / error feedback */}
            {voiceError && (
              <div
                role="alert"
                className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-[#e5e5e5] bg-[#fafafa] px-3.5 py-2 text-xs text-[#3d3d3d]"
              >
                <span>{voiceError}</span>
                <button
                  type="button"
                  onClick={clearVoiceError}
                  aria-label="Dismiss voice message"
                  className="p-1 text-[#767676] hover:text-[#0d0d0d] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {isListening && (
              <p
                role="status"
                aria-live="polite"
                className="mb-1.5 px-2 text-xs text-[#555555] flex items-center gap-1.5"
              >
                <span className="w-2 h-2 rounded-full bg-[#b91c1c] animate-pulse" />
                <span>Listening... speak now, then edit or tap send.</span>
              </p>
            )}

            {/* Captured photo preview before sending */}
            {attachedPhoto && (
              <div className="mb-2 px-1 flex items-center gap-3">
                <div className="relative inline-block">
                  <img
                    src={attachedPhoto.previewUrl}
                    alt="Photo preview"
                    className="w-20 h-20 rounded-2xl border border-[#dcdcdc] object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setAttachedPhoto(null)}
                    aria-label="Remove photo"
                    title="Remove photo"
                    className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#0d0d0d] text-white flex items-center justify-center hover:bg-[#262626] transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-[#666666]">
                  Ask a question about this photo or tap send.
                </p>
              </div>
            )}

            <form
              onSubmit={handleFormSubmit}
              className="w-full flex items-end gap-1.5 rounded-[28px] border border-[#dcdcdc] bg-[#f7f7f8] pl-2 pr-2 py-1.5 focus-within:border-[#b5b5b5] focus-within:bg-white transition-colors"
            >
              {/* Camera AI Button */}
              <button
                type="button"
                onClick={() => {
                  if (isListening) stopListening();
                  setCameraOpen(true);
                }}
                disabled={isStreaming}
                aria-label="Open camera"
                title="Take photo"
                className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-[#4a4a4a] hover:text-[#0d0d0d] hover:bg-[#e9e9e9] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Camera className="w-5 h-5" />
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                maxLength={LIMITS.promptMax}
                placeholder={attachedPhoto ? 'Ask about this photo...' : 'Message Pyari AI'}
                aria-label="Message Pyari AI"
                className="flex-1 min-w-0 max-h-[160px] resize-none bg-transparent py-2 px-1 text-[15.5px] leading-[1.45] text-[#0d0d0d] placeholder:text-[#767676] focus:outline-none pyari-scroll"
              />

              {/* Voice Input Microphone Button */}
              <button
                type="button"
                onClick={() => (isListening ? stopListening() : startListening())}
                disabled={isStreaming}
                aria-label={isListening ? 'Stop voice recording' : 'Start voice input'}
                aria-pressed={isListening}
                title={isListening ? 'Stop recording' : 'Voice input'}
                className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  isListening
                    ? 'bg-[#b91c1c] text-white hover:bg-[#991b1b]'
                    : 'text-[#4a4a4a] hover:text-[#0d0d0d] hover:bg-[#e9e9e9]'
                }`}
              >
                {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStopGeneration}
                  aria-label="Stop generation"
                  title="Stop"
                  className="w-10 h-10 shrink-0 rounded-full bg-[#0d0d0d] text-white flex items-center justify-center hover:bg-[#262626] transition-colors cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : composerText.trim() || attachedPhoto ? (
                <button
                  type="submit"
                  aria-label="Send message"
                  title="Send"
                  className="w-10 h-10 shrink-0 rounded-full bg-[#0d0d0d] text-white flex items-center justify-center hover:bg-[#262626] transition-colors cursor-pointer"
                >
                  <ArrowUp className="w-5 h-5" strokeWidth={2.2} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleOpenLiveVoice}
                  aria-label="Start live voice conversation"
                  title="Live voice"
                  className="w-10 h-10 shrink-0 rounded-full bg-[#0d0d0d] text-white flex items-center justify-center hover:bg-[#262626] transition-colors cursor-pointer"
                >
                  <AudioLines className="w-5 h-5" strokeWidth={2} />
                </button>
              )}
            </form>
            <p className="mt-2 mb-1 text-center text-[11px] text-[#767676] select-none">
              AI से गलतियाँ हो सकती हैं।
            </p>
          </div>
        </footer>
      </div>

      {/* Camera Modal (only opens when user taps camera icon) */}
      <CameraModal
        isOpen={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(photo) => {
          setAttachedPhoto(photo);
          setCameraOpen(false);
          textareaRef.current?.focus();
        }}
      />

      {/* Live Voice Conversation Mode (opens only when user taps Live Voice icon) */}
      <LiveVoiceModal
        isOpen={liveVoiceOpen}
        profile={{
          name: profile.name,
          age: profile.age,
          language: profile.language,
        }}
        onClose={() => setLiveVoiceOpen(false)}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        profile={profile}
        onSaveProfile={handleUpdateSettings}
        onLogout={handleLogout}
        onRegisterBackHandler={registerSettingsBackHandler}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#0d0d0d] text-white text-xs font-medium shadow-sm whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
