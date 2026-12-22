import { useState } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';
import { BrandMark } from './BrandMark';

interface WelcomeScreenProps {
  onSignIn: () => Promise<void>;
  error: string | null;
}

export function WelcomeScreen({ onSignIn, error }: WelcomeScreenProps) {
  const [signingIn, setSigningIn] = useState(false);

  const handleClick = async () => {
    setSigningIn(true);
    try {
      await onSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#0d0d0d] flex flex-col justify-between px-6 py-10 pt-safe pb-safe">
      <div className="flex-1 flex flex-col items-center justify-center max-w-sm mx-auto w-full text-center">
        <div className="mb-5 flex items-center justify-center">
          <BrandMark size={84} />
        </div>

        <h1 className="text-[32px] font-semibold tracking-tight text-[#0d0d0d] leading-tight">
          Pyari AI
        </h1>
        <p className="mt-2.5 text-[15px] leading-relaxed text-[#666666] max-w-[30ch]">
          Friendly multilingual conversations, study help, shayari, and YouTube scripts.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-6 w-full flex items-start gap-2.5 text-left rounded-2xl border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-sm text-[#3d3d3d]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#b91c1c]" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleClick}
          disabled={signingIn}
          className="mt-8 w-full min-h-[52px] rounded-full border border-[#d9d9d9] bg-white px-6 flex items-center justify-center gap-3 text-[15px] font-medium text-[#0d0d0d] hover:bg-[#f7f7f8] active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d0d0d] focus-visible:ring-offset-2"
        >
          {signingIn ? (
            <Loader2 className="w-5 h-5 animate-spin text-[#0d0d0d]" />
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09a6.97 6.97 0 0 1 0-4.17V7.08H2.18a11 11 0 0 0 0 9.84l3.66-2.83z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.08l3.66 2.84c.87-2.6 3.3-4.54 6.16-4.54z"
              />
            </svg>
          )}
          <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
        </button>

        <p className="mt-4 text-xs text-[#767676] leading-relaxed">
          Secure sign-in powered by Google. We never ask for your password.
        </p>
      </div>

      <footer className="text-center text-xs text-[#767676]">
        Powered by Google Gemini
      </footer>
    </div>
  );
}
