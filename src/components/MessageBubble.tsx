import { isValidElement, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Copy,
  RotateCcw,
  Share2,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { MessageFeedback, MessageRole } from '../lib/validation';

export interface DisplayMessage {
  id: string;
  role: MessageRole;
  content: string;
  feedback: MessageFeedback;
  imagePreviewUrl?: string;
  isStreaming?: boolean;
  isError?: boolean;
}

interface MessageBubbleProps {
  message: DisplayMessage;
  canRegenerate: boolean;
  onCopy: (content: string) => Promise<boolean>;
  onFeedback: (messageId: string, next: MessageFeedback) => Promise<void>;
  onShare: (content: string) => Promise<void>;
  onRegenerate: () => void;
}

const AI_DISCLAIMER = 'AI से गलतियाँ हो सकती हैं।';

function extractTextFromNode(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractTextFromNode).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractTextFromNode(node.props.children);
  }
  return '';
}

function CopyableCodeBlock({
  children,
  onCopy,
}: {
  children: ReactNode;
  onCopy: (content: string) => Promise<boolean>;
}) {
  const [copiedCode, setCopiedCode] = useState(false);

  const handleCopyCode = async () => {
    const raw = extractTextFromNode(children).replace(/\n$/, '');
    const ok = await onCopy(raw);
    if (ok) {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  return (
    <div className="my-3 rounded-xl border border-[#e5e5e5] bg-[#f7f7f8] overflow-hidden">
      <div className="flex items-center justify-end px-2.5 py-1 border-b border-[#ececec] bg-[#f3f3f4]">
        <button
          type="button"
          onClick={() => void handleCopyCode()}
          aria-label="Copy code"
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#555555] hover:text-[#0d0d0d] hover:bg-[#e7e7e8] transition-colors cursor-pointer"
        >
          {copiedCode ? (
            <>
              <Check className="w-3 h-3 text-[#0d0d0d]" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="!m-0 !border-0 !rounded-none !bg-transparent">{children}</pre>
    </div>
  );
}

export function MessageBubble({
  message,
  canRegenerate,
  onCopy,
  onFeedback,
  onShare,
  onRegenerate,
}: MessageBubbleProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await onCopy(message.content);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  if (message.role === 'user') {
    const safeImageUrl =
      message.imagePreviewUrl && message.imagePreviewUrl.startsWith('data:image/')
        ? message.imagePreviewUrl
        : undefined;
    return (
      <div className="flex flex-col items-end w-full gap-1">
        {safeImageUrl && (
          <img
            src={safeImageUrl}
            alt="Captured photo"
            className="max-w-[240px] max-h-[240px] rounded-2xl border border-[#e5e5e5] object-cover"
          />
        )}
        <div className="max-w-[85%] sm:max-w-[72%] rounded-[22px] bg-[#f4f4f4] px-4 py-2.5 text-[15.5px] leading-[1.55] text-[#0d0d0d] whitespace-pre-wrap break-words select-text">
          {message.content}
        </div>
        {message.content.trim().length > 0 && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Copy message"
            title="Copy"
            className="min-w-[32px] min-h-[32px] mr-1 rounded-full flex items-center justify-center text-[#767676] hover:text-[#0d0d0d] hover:bg-[#f4f4f4] transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#0d0d0d]" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>
    );
  }

  const handleLike = () => {
    const next: MessageFeedback = message.feedback === 'like' ? 'none' : 'like';
    void onFeedback(message.id, next);
  };

  const handleDislike = () => {
    const next: MessageFeedback = message.feedback === 'dislike' ? 'none' : 'dislike';
    void onFeedback(message.id, next);
  };

  const isWaitingForFirstToken = message.isStreaming && message.content.length === 0;

  return (
    <div className="flex flex-col items-start w-full">
      <div className="w-full text-[#0d0d0d] select-text">
        {isWaitingForFirstToken ? (
          <div className="flex items-center gap-1.5 py-2.5" aria-label="Pyari AI is typing">
            <span className="pyari-dot w-2 h-2 rounded-full bg-[#0d0d0d]" />
            <span className="pyari-dot w-2 h-2 rounded-full bg-[#0d0d0d]" />
            <span className="pyari-dot w-2 h-2 rounded-full bg-[#0d0d0d]" />
          </div>
        ) : message.isError ? (
          <div className="rounded-2xl border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-sm text-[#3d3d3d] leading-relaxed">
            {message.content}
          </div>
        ) : (
          <div className="pyari-prose">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                pre: ({ children }) => (
                  <CopyableCodeBlock onCopy={onCopy}>{children}</CopyableCodeBlock>
                ),
                a: ({ href, children }) => {
                  const safeHref =
                    href && (href.startsWith('https://') || href.startsWith('http://'))
                      ? href
                      : undefined;
                  return safeHref ? (
                    <a href={safeHref} target="_blank" rel="noopener noreferrer">
                      {children}
                    </a>
                  ) : (
                    <span>{children}</span>
                  );
                },
              }}
            >
              {message.content}
            </ReactMarkdown>
          </div>
        )}
      </div>

      {/* Action Row: Copy, Like, Dislike, Share, Regenerate */}
      {!message.isStreaming && message.content.length > 0 && (
        <div className="w-full mt-2">
          <div className="flex items-center gap-1 -ml-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => void handleCopy()}
              aria-label="Copy response"
              title="Copy"
              className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-[#666666] hover:text-[#0d0d0d] hover:bg-[#f4f4f4] transition-colors cursor-pointer"
            >
              {copied ? <Check className="w-4 h-4 text-[#0d0d0d]" /> : <Copy className="w-4 h-4" />}
            </button>

            {!message.isError && (
              <>
                <button
                  type="button"
                  onClick={handleLike}
                  aria-label="Like response"
                  aria-pressed={message.feedback === 'like'}
                  title="Like"
                  className={`min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    message.feedback === 'like'
                      ? 'text-[#0d0d0d] bg-[#ededed]'
                      : 'text-[#666666] hover:text-[#0d0d0d] hover:bg-[#f4f4f4]'
                  }`}
                >
                  <ThumbsUp
                    className="w-4 h-4"
                    fill={message.feedback === 'like' ? 'currentColor' : 'none'}
                  />
                </button>

                <button
                  type="button"
                  onClick={handleDislike}
                  aria-label="Dislike response"
                  aria-pressed={message.feedback === 'dislike'}
                  title="Dislike"
                  className={`min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    message.feedback === 'dislike'
                      ? 'text-[#0d0d0d] bg-[#ededed]'
                      : 'text-[#666666] hover:text-[#0d0d0d] hover:bg-[#f4f4f4]'
                  }`}
                >
                  <ThumbsDown
                    className="w-4 h-4"
                    fill={message.feedback === 'dislike' ? 'currentColor' : 'none'}
                  />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => void onShare(message.content)}
              aria-label="Share response"
              title="Share"
              className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-[#666666] hover:text-[#0d0d0d] hover:bg-[#f4f4f4] transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
            </button>

            {canRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                aria-label="Regenerate response"
                title="Regenerate"
                className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-[#666666] hover:text-[#0d0d0d] hover:bg-[#f4f4f4] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Mandatory AI Disclaimer below every AI response action row */}
          <p className="mt-1.5 w-full text-center text-[11px] leading-snug text-[#767676] select-none">
            {AI_DISCLAIMER}
          </p>
        </div>
      )}
    </div>
  );
}
