import { useState, type FormEvent } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { LIMITS, validateProfileInput } from '../lib/validation';

interface ProfileSetupScreenProps {
  initialName: string;
  onSave: (name: string, age: number) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function ProfileSetupScreen({
  initialName,
  onSave,
  onSignOut,
}: ProfileSetupScreenProps) {
  const [name, setName] = useState(initialName.slice(0, LIMITS.nameMax));
  const [age, setAge] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const check = validateProfileInput(name, age);
    if (!check.valid || check.name === undefined || check.age === undefined) {
      setError(check.error || 'Please check your details.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await onSave(check.name, check.age);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not save your profile. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#0d0d0d] flex flex-col justify-center px-6 py-10 pt-safe pb-safe">
      <div className="max-w-sm mx-auto w-full">
        <div className="flex flex-col items-center text-center mb-8">
          <BrandMark size={64} className="mb-4" />
          <h1 className="text-2xl font-semibold tracking-tight text-[#0d0d0d]">
            Welcome to Pyari AI
          </h1>
          <p className="mt-2 text-sm text-[#666666]">
            Tell us your name and age so replies feel natural and right for you.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="profile-name" className="block text-sm font-medium text-[#0d0d0d] mb-1.5">
              Name
            </label>
            <input
              id="profile-name"
              type="text"
              required
              autoComplete="name"
              maxLength={LIMITS.nameMax}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter your name"
              className="w-full min-h-[48px] rounded-2xl border border-[#d9d9d9] bg-white px-4 text-[15px] text-[#0d0d0d] placeholder:text-[#8e8e8e] focus:outline-none focus:border-[#0d0d0d] transition-colors"
            />
          </div>

          <div>
            <label htmlFor="profile-age" className="block text-sm font-medium text-[#0d0d0d] mb-1.5">
              Age
            </label>
            <input
              id="profile-age"
              type="number"
              required
              inputMode="numeric"
              min={LIMITS.ageMin}
              max={LIMITS.ageMax}
              value={age}
              onChange={(e) => setAge(e.target.value)}
              placeholder="Enter your age"
              className="w-full min-h-[48px] rounded-2xl border border-[#d9d9d9] bg-white px-4 text-[15px] text-[#0d0d0d] placeholder:text-[#8e8e8e] focus:outline-none focus:border-[#0d0d0d] transition-colors tabular-nums"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-sm text-[#3d3d3d]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#b91c1c]" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[50px] mt-2 rounded-full bg-[#0d0d0d] text-white text-[15px] font-medium flex items-center justify-center gap-2 hover:bg-[#262626] active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <span>Start Chatting</span>
            )}
          </button>
        </form>

        <div className="mt-6 text-center">
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="text-sm text-[#666666] hover:text-[#0d0d0d] transition-colors cursor-pointer min-h-[40px] px-3"
          >
            Use a different Google account
          </button>
        </div>
      </div>
    </div>
  );
}
