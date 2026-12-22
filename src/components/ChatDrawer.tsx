import { useMemo, useState } from 'react';
import {
  Download,
  Globe,
  MessageSquarePlus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatThread, UserProfile } from '../lib/firestore';
import { SUPPORTED_LANGUAGES, type LanguageCode } from '../lib/validation';
import { BrandMark } from './BrandMark';

interface ChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  chats: ChatThread[];
  activeChatId: string | null;
  profile: UserProfile;
  loadingChats: boolean;
  isInstallable: boolean;
  onInstallApp: () => Promise<boolean>;
  onNewChat: () => void;
  onSelectChat: (chatId: string) => void;
  onDeleteChat: (chatId: string) => Promise<void>;
  onChangeLanguage: (language: LanguageCode) => Promise<void>;
  onOpenSettings: () => void;
}

export function ChatDrawer({
  isOpen,
  onClose,
  chats,
  activeChatId,
  profile,
  loadingChats,
  isInstallable,
  onInstallApp,
  onNewChat,
  onSelectChat,
  onDeleteChat,
  onChangeLanguage,
  onOpenSettings,
}: ChatDrawerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter(
      (chat) =>
        chat.title.toLowerCase().includes(q) ||
        chat.lastMessagePreview.toLowerCase().includes(q)
    );
  }, [chats, searchQuery]);

  const userInitial = profile.name.trim().charAt(0).toUpperCase() || 'U';

  return (
    <>
      {/* Mobile / Overlay Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[1px] lg:hidden transition-opacity"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Chat history navigation"
        className={`fixed inset-y-0 left-0 z-50 w-[288px] max-w-[85vw] bg-[#f9f9f9] border-r border-[#ececec] flex flex-col pt-safe pb-safe transition-transform duration-200 ease-out lg:static lg:z-auto lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full lg:hidden'
        }`}
      >
        {/* Top Row: Brand + Close on mobile */}
        <div className="h-14 px-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark size={26} />
            <span className="text-[15px] font-semibold tracking-tight text-[#0d0d0d] truncate">
              Pyari AI
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-[#555555] hover:bg-[#ededed] hover:text-[#0d0d0d] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* New Chat + Search */}
        <div className="px-3 pb-3 space-y-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onClose();
            }}
            className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-2.5 text-[14px] font-medium text-[#0d0d0d] hover:bg-[#ededed] transition-colors cursor-pointer"
          >
            <MessageSquarePlus className="w-[18px] h-[18px] shrink-0" />
            <span>New chat</span>
          </button>

          <div className="relative">
            <Search className="w-4 h-4 text-[#767676] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats"
              aria-label="Search chats"
              className="w-full min-h-[40px] rounded-xl bg-white border border-[#e5e5e5] pl-9 pr-3 text-[13.5px] text-[#0d0d0d] placeholder:text-[#8e8e8e] focus:outline-none focus:border-[#0d0d0d] transition-colors"
            />
          </div>
        </div>

        {/* Recent Chats List */}
        <div className="flex-1 overflow-y-auto px-3 py-1 pyari-scroll">
          <p className="px-2.5 pt-2 pb-1.5 text-[12px] font-medium text-[#767676]">
            Recent chats
          </p>

          {loadingChats ? (
            <div className="space-y-2 px-2 py-2">
              <div className="h-9 rounded-lg bg-[#ededed] animate-pulse" />
              <div className="h-9 rounded-lg bg-[#ededed] animate-pulse" />
              <div className="h-9 rounded-lg bg-[#ededed] animate-pulse w-4/5" />
            </div>
          ) : filteredChats.length === 0 ? (
            <p className="px-2.5 py-4 text-[13px] text-[#767676]">
              {searchQuery.trim() ? 'No matching chats.' : 'Your conversations will appear here.'}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {filteredChats.map((chat) => {
                const isActive = chat.id === activeChatId;
                const isConfirming = pendingDeleteId === chat.id;
                return (
                  <li key={chat.id} className="group relative flex items-center">
                    {isConfirming ? (
                      <div className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl bg-white border border-[#e5e5e5] flex items-center justify-between gap-2 text-[13px]">
                        <span className="text-[#3d3d3d] truncate">Delete chat?</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setPendingDeleteId(null);
                              void onDeleteChat(chat.id);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#0d0d0d] text-white text-xs font-medium cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(null)}
                            className="px-2 py-1 rounded-lg text-[#555555] hover:bg-[#f0f0f0] text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectChat(chat.id);
                            onClose();
                          }}
                          className={`flex-1 min-w-0 min-h-[42px] pl-2.5 pr-9 rounded-xl text-left text-[13.5px] transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[#e8e8e8] text-[#0d0d0d] font-medium'
                              : 'text-[#262626] hover:bg-[#ededed]'
                          }`}
                        >
                          <span className="block truncate">{chat.title}</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDeleteId(chat.id);
                          }}
                          aria-label={`Delete ${chat.title}`}
                          title="Delete chat"
                          className="absolute right-1 min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-[#767676] opacity-70 hover:opacity-100 hover:text-[#0d0d0d] hover:bg-[#e0e0e0] transition-all cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Bottom Controls: Language + Install + Settings */}
        <div className="shrink-0 border-t border-[#ececec] px-3 pt-2.5 pb-2 space-y-1">
          <div className="flex items-center gap-2 px-2.5 min-h-[40px] rounded-xl text-[13.5px] text-[#3d3d3d]">
            <Globe className="w-4 h-4 text-[#666666] shrink-0" />
            <label htmlFor="drawer-language" className="sr-only">
              Response language
            </label>
            <select
              id="drawer-language"
              value={profile.language}
              onChange={(e) => void onChangeLanguage(e.target.value as LanguageCode)}
              className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[#0d0d0d] focus:outline-none cursor-pointer"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label === 'Auto-detect'
                    ? 'Language: Auto-detect'
                    : `Language: ${lang.label}`}
                </option>
              ))}
            </select>
          </div>

          {isInstallable && (
            <button
              type="button"
              onClick={() => void onInstallApp()}
              className="w-full min-h-[42px] px-2.5 rounded-xl flex items-center gap-2.5 text-[13.5px] text-[#0d0d0d] hover:bg-[#ededed] transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#666666] shrink-0" />
              <span>Install App</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onOpenSettings();
              onClose();
            }}
            className="w-full min-h-[48px] px-2.5 rounded-xl flex items-center justify-between gap-2.5 hover:bg-[#ededed] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#0d0d0d] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                {userInitial}
              </div>
              <div className="text-left min-w-0">
                <p className="text-[13.5px] font-medium text-[#0d0d0d] truncate">{profile.name}</p>
                <p className="text-[12px] text-[#767676] truncate">Settings</p>
              </div>
            </div>
            <Settings className="w-4 h-4 text-[#666666] shrink-0" />
          </button>
        </div>
      </aside>
    </>
  );
}
