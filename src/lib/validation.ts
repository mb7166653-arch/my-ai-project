export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export const LIMITS = {
  idMax: 128,
  nameMin: 1,
  nameMax: 80,
  ageMin: 1,
  ageMax: 120,
  chatTitleMin: 1,
  chatTitleMax: 120,
  previewMax: 160,
  messageMax: 32000,
  promptMax: 8000,
  maxMessagesPerChat: 2000,
} as const;

export const SUPPORTED_LANGUAGES = [
  { code: 'auto', label: 'Auto-detect', nativeLabel: 'Automatic' },
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी' },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা' },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو' },
  { code: 'mr', label: 'Marathi', nativeLabel: 'मराठी' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు' },
  { code: 'gu', label: 'Gujarati', nativeLabel: 'ગુજરાતી' },
  { code: 'pa', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ' },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]['code'];
export type MessageRole = 'user' | 'assistant';
export type MessageFeedback = 'none' | 'like' | 'dislike';

const LANGUAGE_CODES = new Set<string>(SUPPORTED_LANGUAGES.map((l) => l.code));

export function isValidLanguageCode(value: string): value is LanguageCode {
  return LANGUAGE_CODES.has(value);
}

export function getLanguageLabel(code: LanguageCode): string {
  const found = SUPPORTED_LANGUAGES.find((item) => item.code === code);
  return found ? found.label : 'Auto-detect';
}

export function sanitizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, LIMITS.nameMax);
}

export function validateProfileInput(name: string, ageInput: string | number): {
  valid: boolean;
  name?: string;
  age?: number;
  error?: string;
} {
  const cleanedName = sanitizeName(name);
  if (cleanedName.length < LIMITS.nameMin) {
    return { valid: false, error: 'Please enter your name.' };
  }
  if (cleanedName.length > LIMITS.nameMax) {
    return { valid: false, error: `Name must be ${LIMITS.nameMax} characters or fewer.` };
  }
  const parsedAge = typeof ageInput === 'number' ? ageInput : Number(String(ageInput).trim());
  if (!Number.isInteger(parsedAge) || parsedAge < LIMITS.ageMin || parsedAge > LIMITS.ageMax) {
    return { valid: false, error: `Please enter a valid age between ${LIMITS.ageMin} and ${LIMITS.ageMax}.` };
  }
  return { valid: true, name: cleanedName, age: parsedAge };
}

export function makeChatTitle(firstPrompt: string): string {
  const cleaned = firstPrompt.trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'New chat';
  return cleaned.length <= 48 ? cleaned : `${cleaned.slice(0, 45).trimEnd()}...`;
}

export function makePreview(text: string): string {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  return cleaned.slice(0, LIMITS.previewMax);
}

export function createDocumentId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${randomPart}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, LIMITS.idMax);
}
