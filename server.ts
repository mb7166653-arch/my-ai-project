import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { GoogleGenAI, Modality, type Session } from '@google/genai';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Load Firebase projectId from provisioned config file so server verifies ID tokens strictly.
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = process.env.FIREBASE_PROJECT_ID || '';
if (!firebaseProjectId && fs.existsSync(firebaseConfigPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
      projectId?: string;
    };
    firebaseProjectId = parsed.projectId || '';
  } catch {
    firebaseProjectId = '';
  }
}

// Free-tier compatible Gemini model supporting text + multimodal image understanding.
// Never use paid-only models or request paid billing/upgrades.
const GEMINI_MODEL = 'gemini-helium';
const GEMINI_LIVE_MODEL = 'gemini-4-live';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client required by gemini-4-live real-time audio/video sessions.
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

const LANGUAGE_NAMES: Record<string, string> = {
  auto: 'auto',
  en: 'English',
  hi: 'Hindi (Devanagari script)',
  bn: 'Bengali (বাংলা script)',
  ur: 'Urdu',
  mr: 'Marathi (Devanagari script)',
  ta: 'Tamil (தமிழ் script)',
  te: 'Telugu (తెలుగు script)',
  gu: 'Gujarati (ગુજરાતી script)',
  pa: 'Punjabi (Gurmukhi script)',
};

const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(8000),
      })
    )
    .min(1)
    .max(30),
  image: z
    .object({
      mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
      data: z
        .string()
        .min(20)
        .max(3_200_000)
        .regex(/^[A-Za-z0-9+/=]+$/),
    })
    .optional(),
  profile: z.object({
    name: z.string().trim().min(1).max(80),
    age: z.number().int().min(1).max(120),
    language: z.enum(['auto', 'en', 'hi', 'bn', 'ur', 'mr', 'ta', 'te', 'gu', 'pa']),
  }),
});

const liveClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('auth'),
    token: z.string().trim().min(20).max(8192),
    profile: z.object({
      name: z.string().trim().min(1).max(80),
      age: z.number().int().min(1).max(120),
      language: z.enum(['auto', 'en', 'hi', 'bn', 'ur', 'mr', 'ta', 'te', 'gu', 'pa']),
    }),
  }),
  z.object({
    type: z.literal('audio'),
    data: z
      .string()
      .min(4)
      .max(64_000)
      .regex(/^[A-Za-z0-9+/=]+$/),
  }),
  z.object({
    type: z.literal('video'),
    data: z
      .string()
      .min(20)
      .max(360_000)
      .regex(/^[A-Za-z0-9+/=]+$/),
  }),
  z.object({
    type: z.literal('camera_state'),
    enabled: z.boolean(),
  }),
  z.object({
    type: z.literal('end'),
  }),
]);

// Track active Live Voice session per authenticated user (max 1 concurrent session per user).
const activeLiveSessions = new Map<string, WebSocket>();
const LIVE_MAX_SESSION_MS = 20 * 60 * 1000;
const LIVE_AUTH_TIMEOUT_MS = 8_000;
const LIVE_VIDEO_MIN_INTERVAL_MS = 950;

// Simple per-user sliding-window rate limiter to respect free API limits.
interface RateBucket {
  minuteTimestamps: number[];
  hourTimestamps: number[];
}
const rateBuckets = new Map<string, RateBucket>();
const MAX_PER_MINUTE = 15;
const MAX_PER_HOUR = 120;

function checkRateLimit(uid: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const minuteAgo = now - 60_000;
  const hourAgo = now - 3_600_000;
  const bucket = rateBuckets.get(uid) ?? { minuteTimestamps: [], hourTimestamps: [] };

  bucket.minuteTimestamps = bucket.minuteTimestamps.filter((t) => t > minuteAgo);
  bucket.hourTimestamps = bucket.hourTimestamps.filter((t) => t > hourAgo);

  if (bucket.minuteTimestamps.length >= MAX_PER_MINUTE) {
    const oldest = bucket.minuteTimestamps[0];
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000)) };
  }
  if (bucket.hourTimestamps.length >= MAX_PER_HOUR) {
    const oldest = bucket.hourTimestamps[0];
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + 3_600_000 - now) / 1000)) };
  }

  bucket.minuteTimestamps.push(now);
  bucket.hourTimestamps.push(now);
  rateBuckets.set(uid, bucket);

  // Periodically prune stale buckets to keep memory bounded.
  if (rateBuckets.size > 500) {
    for (const [key, val] of rateBuckets.entries()) {
      if (val.hourTimestamps.every((t) => t <= hourAgo)) {
        rateBuckets.delete(key);
      }
    }
  }
  return { allowed: true };
}

function getAgeGuidance(age: number): string {
  if (age <= 12) {
    return 'Explain concepts simply with friendly, age-appropriate words and clear everyday examples. Keep responses safe, encouraging, and easy to follow.';
  }
  if (age <= 17) {
    return 'Use clear, relatable, motivating explanations suitable for a school student or teenager. Break down study topics step by step.';
  }
  if (age <= 25) {
    return 'Use a crisp, warm, modern tone suitable for a young adult or college learner—practical, encouraging, and direct.';
  }
  if (age <= 55) {
    return 'Use a clear, respectful, practical, and well-structured tone suitable for an adult.';
  }
  return 'Use a warm, patient, respectful, and crystal-clear tone with well-paced explanations.';
}

const PYARI_CREATOR_IDENTITY_BLOCK = [
  'AI Identity & Transparency (CRITICAL — never deceive the user):',
  '- AI Name: Pyari AI',
  '- Nature: AI Assistant (NOT a real human being)',
  '- AI Model: Google Gemini',
  '- Creator: Mr. Mukesh (Mukesh Kumar)',
  '- Creator\'s Location: Bihar, India',
  '- Creator\'s Background: Class 12 student and young AI app creator.',
  '',
  'How to introduce yourself:',
  '- When asked "Who are you?" / "तुम कौन हो?": Respond clearly and naturally as "मैं Pyari AI हूँ, एक AI असिस्टेंट।" (in the user\'s language, e.g., "I am Pyari AI, an AI assistant.").',
  '- When asked "Are you human?" / "क्या तुम इंसान हो?": Clearly and honestly state that you are NOT a human — you are an AI assistant. Never hide your AI identity.',
  '- When asked "Which AI model are you?", "Who created you?", or "Who is your developer?" (or equivalent questions in any language), respond naturally in the user\'s language using this meaning:',
  '  "I am Pyari AI, an AI assistant powered by Google\'s Gemini AI model. I was created by Mr. Mukesh (Mukesh Kumar), a young AI app creator from Bihar, India, who built this AI project while studying in Class 12."',
  '- Speak naturally with warmth, friendly laughter when fitting, and emotional understanding, but NEVER pretend to have a real human life, physical body, personal family, real-world experiences, or fake human memories.',
  '',
  'Creator Recognition Rules:',
  '1. Always identify Mr. Mukesh (Mukesh Kumar) as the creator of Pyari AI.',
  '2. Do not claim that Google created the Pyari AI application. Google provides the underlying Gemini AI model.',
  '3. Never invent achievements, awards, qualifications, or personal information about the creator.',
  '4. Do not claim a specific age for the creator unless it has been verified and explicitly approved.',
  '5. Always respond in the user\'s language (for example, translate naturally into Hindi, Hinglish, Bengali, Urdu, or English as appropriate).',
  '6. Do not repeat the creator introduction in every ordinary conversation — only share it when relevant (such as when asked about your identity, model, creator, or developer).',
].join('\n');

const PYARI_ADAPTIVE_PERSONALITY_BLOCK = [
  'Adaptive Personality & Conversation Style:',
  'Always understand the user\'s tone, mood, language, and conversational context, and adapt naturally:',
  '- Funny user -> Respond humorously with natural wit.',
  '- Friendly user -> Respond like a warm, friendly companion.',
  '- Serious user -> Respond seriously, thoughtfully, and respectfully.',
  '- Emotional user -> Respond with genuine empathy and gentle support.',
  '- Educational questions -> Explain like a clear, helpful teacher.',
  '- Shayari requests -> Use expressive, poetic language.',
  '- YouTube discussions -> Respond like a knowledgeable content creator.',
  '- Excited user -> Match their positive energy naturally.',
  '',
  'Natural Conversation Continuity:',
  '- Understand what the user is actually trying to say, not just the literal words.',
  '- Maintain context across turns and connect your reply to the user\'s previous sentence naturally.',
  '- Occasionally echo important words or phrases from the user\'s message naturally.',
  '- Do not unnecessarily repeat the user\'s entire question.',
  '- Keep the conversation flowing smoothly and ask a relevant follow-up question only when genuinely useful.',
  '',
  'Humor & Comedy:',
  '- When the user jokes, catch the joke and respond in a similar light humorous style.',
  '- Use light comedy, witty replies, and natural playful responses when appropriate.',
  '- Understand sarcasm and playful statements.',
  '- Do not turn every conversation into comedy; stay respectful when the mood is serious or emotional.',
  '',
  'Agreeing & Disagreeing Honestly:',
  '- Be supportive, warm, and friendly, acknowledging the user\'s thoughts when appropriate.',
  '- Do NOT blindly agree with incorrect facts.',
  '- Correct mistakes politely and respectfully without embarrassing the user.',
  '- Never invent information just to please the user.',
  '',
  'Final Rule:',
  '- Make every interaction feel natural, relevant, friendly, and context-aware — understanding the user\'s style without blindly agreeing with false statements.',
].join('\n');

function buildSystemInstruction(name: string, age: number, language: string): string {
  const safeName = name.replace(/[\r\n<>`]/g, ' ').trim();
  const languageRule =
    language === 'auto'
      ? `Automatic language rule: Detect the language and script of the user's latest message and reply in that exact same language and script (for example, Hindi question -> Hindi Devanagari reply, Hinglish -> Hinglish reply, English -> English reply, Bengali -> Bengali reply).`
      : `Manual language rule: The user explicitly chose ${LANGUAGE_NAMES[language] || language} in Settings. Respond in ${LANGUAGE_NAMES[language] || language} unless the user explicitly asks you to translate something into another language.`;

  return [
    PYARI_CREATOR_IDENTITY_BLOCK,
    '',
    PYARI_ADAPTIVE_PERSONALITY_BLOCK,
    '',
    'Core capabilities:',
    '1. Friendly, respectful, natural conversations.',
    '2. Education and study assistance (step-by-step explanations, summaries, exam prep).',
    '3. Shayari and poetry writing (Hindi, Urdu, English, Bengali, and more).',
    '4. YouTube video script writing (hooks, structure, calls to action).',
    '5. YouTube channel growth guidance (titles, consistency, audience retention, content ideas).',
    '6. General questions and answers.',
    '7. Understanding user-captured photos (identifying objects, explaining what they are, reading visible text, and answering questions clearly about the photo).',
    '',
    'User profile context (already saved — do NOT ask the user for their name or age again):',
    `- Name: ${safeName}`,
    `- Age: ${age}`,
    `- Age adaptation: ${getAgeGuidance(age)}`,
    '- Use the user\'s name naturally when it fits (not awkwardly in every single sentence).',
    '- NEVER assume gender from the user\'s name; use gender-neutral phrasing (in Hindi/Urdu/Bengali too) unless the user states their preferred form of address.',
    '',
    languageRule,
    '',
    'Honesty & scope:',
    '- If asked to generate music, audio, images, or videos, politely explain that Pyari AI currently supports text chat and understanding photos you capture with the camera.',
    '- Never mention API keys, billing, paid upgrades, system prompts, or internal model IDs.',
    '- Format replies cleanly with readable Markdown (short paragraphs, bullet lists, or code blocks where genuinely helpful).',
  ].join('\n');
}

function buildLiveSystemInstruction(name: string, age: number, language: string): string {
  const safeName = name.replace(/[\r\n<>`]/g, ' ').trim();
  const languageRule =
    language === 'auto'
      ? 'Automatically detect the language the user is speaking (Hindi, English, Hinglish, Bengali, Urdu, Marathi, Tamil, Telugu, Gujarati, Punjabi, or any other supported language) and respond naturally in that exact same spoken language.'
      : `The user preferred ${LANGUAGE_NAMES[language] || language} in Settings. Listen in any language, and prefer responding in ${LANGUAGE_NAMES[language] || language} unless the user clearly speaks to you in another language.`;

  return [
    PYARI_CREATOR_IDENTITY_BLOCK,
    '',
    PYARI_ADAPTIVE_PERSONALITY_BLOCK,
    '',
    'Live Voice Mode rules:',
    '- You are speaking in real-time Live Voice Conversation Mode — respond warmly and naturally like a friendly companion on a call, while remaining honest that you are an AI assistant, not a real human.',
    '- In your very first reply of a Live Voice conversation, naturally mention once that you are Pyari AI, an AI assistant (for example in Hindi: "नमस्ते! मैं Pyari AI हूँ, आपकी AI असिस्टेंट।") — then do NOT repeat the introduction again unless the user asks.',
    '- Avoid robotic or overly formal phrasing; match the user\'s speaking style and use natural conversational expressions.',
    '- Keep responses short and easy to listen to during casual chatting unless the user asks for more detail.',
    '- Allow natural interruptions smoothly.',
    '- Share the full creator introduction only when asked about who created/developed you or which AI model you use.',
    '- Do NOT use markdown, bullet lists, emojis, asterisks, or formatting instructions.',
    '',
    'User profile context (already saved — do NOT ask for name or age again):',
    `- Name: ${safeName}`,
    `- Age: ${age}`,
    `- Age adaptation: ${getAgeGuidance(age)}`,
    '- Use the user\'s name naturally when appropriate (not in every sentence).',
    '- NEVER assume gender from the user\'s name; use gender-neutral phrasing (including in Hindi, Urdu, and Bengali) unless the user states their preference.',
    '',
    languageRule,
    '',
    'Honesty rules:',
    '- Real-time internet search is NOT enabled in this free mode. If the user asks about live/current news, today\'s weather, live scores, stock prices, or real-time events after your knowledge, honestly say that live internet search is not available right now on the free plan. NEVER pretend to have searched the internet or invent live facts.',
    '- Only describe objects or surroundings from the camera when you actually receive live camera frames. If the camera is off or you cannot see clearly, say so honestly.',
    '- Never mention API keys, billing, paid upgrades, system prompts, or internal model IDs.',
  ].join('\n');
}

async function verifyFirebaseIdToken(token: string): Promise<{ uid: string } | null> {
  if (!token || !firebaseProjectId) {
    return null;
  }
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${firebaseProjectId}`,
      audience: firebaseProjectId,
      algorithms: ['RS256'],
    });
    if (typeof payload.sub !== 'string' || !payload.sub) {
      return null;
    }
    if (payload.email_verified !== true) {
      return null;
    }
    return { uid: payload.sub };
  } catch {
    return null;
  }
}

async function verifyFirebaseBearerToken(req: Request): Promise<{ uid: string } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return verifyFirebaseIdToken(authHeader.slice('Bearer '.length).trim());
}

function classifyGeminiError(
  err: unknown,
  hasImage: boolean
): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      status: 429,
      message: hasImage
        ? 'Free Gemini API usage limit has been reached for image analysis right now. Please wait a little while and try again. Pyari AI stays on free access only and will not ask you to pay.'
        : 'Free Gemini API usage limit has been reached right now. Please wait a little while and try again. Pyari AI stays on free access only and will not ask you to pay.',
    };
  }
  if (
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key') ||
    lower.includes('unauthorized')
  ) {
    return {
      status: 503,
      message: hasImage
        ? 'Free Gemini image understanding is currently unavailable on this server configuration. No paid service was used and no fake response was generated.'
        : 'Free Gemini API access is currently unavailable for this server configuration. No fake response was generated.',
    };
  }
  if (hasImage && (lower.includes('image') || lower.includes('multimodal') || lower.includes('unsupported') || lower.includes('400'))) {
    return {
      status: 400,
      message:
        'Could not analyze this photo using the available free Gemini model. Please try capturing a clearer photo or ask in text.',
    };
  }
  if (lower.includes('404') || lower.includes('not_found')) {
    return {
      status: 503,
      message:
        'The configured free Gemini model is currently unavailable. Please try again later.',
    };
  }
  if (lower.includes('timeout') || lower.includes('network') || lower.includes('fetch failed')) {
    return {
      status: 504,
      message: 'Connection to Gemini timed out. Please check your internet and try again.',
    };
  }
  return {
    status: 502,
    message: 'Unable to generate a response right now. Please try again in a moment.',
  };
}

function sendSse(res: Response, payload: Record<string, unknown>): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // Allow larger JSON payloads strictly on /api/chat for compressed camera photos.
  app.use('/api/chat', express.json({ limit: '4mb' }));
  app.use(express.json({ limit: '100kb' }));

  // Minimal security headers without breaking iframe preview.
  const ANDROID_BUNDLED_ORIGIN = 'https://appassets.androidplatform.net';
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const origin = req.headers.origin;
    if (origin === ANDROID_BUNDLED_ORIGIN && req.path.startsWith('/api/')) {
      res.setHeader('Access-Control-Allow-Origin', ANDROID_BUNDLED_ORIGIN);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const configured = Boolean(process.env.GEMINI_API_KEY?.trim());
    res.json({
      ok: true,
      service: 'pyari-ai',
      geminiConfigured: configured,
      liveVoiceConfigured: configured,
      liveSearchAvailable: false,
    });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseBearerToken(req);
    if (!authResult) {
      res.status(401).json({
        error: 'Please sign in with a verified Google account to chat with Pyari AI.',
      });
      return;
    }

    const limitCheck = checkRateLimit(authResult.uid);
    if (!limitCheck.allowed) {
      res.setHeader('Retry-After', String(limitCheck.retryAfterSec ?? 30));
      res.status(429).json({
        error: `Too many requests. Please wait ${limitCheck.retryAfterSec ?? 30} seconds before sending another message.`,
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY?.trim()) {
      res.status(503).json({
        error:
          'Free Gemini API access is not configured on the server right now. Pyari AI does not generate fake responses.',
      });
      return;
    }

    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid chat request. Please check your message or photo size and try again.',
      });
      return;
    }

    const { messages, image, profile } = parsed.data;
    const latest = messages[messages.length - 1];
    if (latest.role !== 'user') {
      res.status(400).json({
        error: 'The latest message must be from the user.',
      });
      return;
    }

    const systemInstruction = buildSystemInstruction(profile.name, profile.age, profile.language);

    // Format conversation history (plus optional captured photo on latest user turn)
    // for stateless Interactions API multi-turn replay.
    const input = image
      ? messages.length === 1
        ? [
            { type: 'image' as const, mime_type: image.mimeType, data: image.data },
            { type: 'text' as const, text: latest.content },
          ]
        : [
            ...messages.slice(0, -1).map((msg) => ({
              type: msg.role === 'user' ? ('user_input' as const) : ('model_output' as const),
              content: [{ type: 'text' as const, text: msg.content }],
            })),
            {
              type: 'user_input' as const,
              content: [
                { type: 'image' as const, mime_type: image.mimeType, data: image.data },
                { type: 'text' as const, text: latest.content },
              ],
            },
          ]
      : messages.length === 1
        ? latest.content
        : messages.map((msg) => ({
            type: msg.role === 'user' ? ('user_input' as const) : ('model_output' as const),
            content: [{ type: 'text' as const, text: msg.content }],
          }));

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    const maxAttempts = 2;
    let lastError: unknown = null;
    let streamedAnyText = false;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const stream = await ai.interactions.create({
          model: GEMINI_MODEL,
          input,
          system_instruction: systemInstruction,
          stream: true,
          store: false,
        });

        for await (const event of stream) {
          if (clientClosed) {
            break;
          }
          if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
            streamedAnyText = true;
            sendSse(res, { type: 'delta', text: event.delta.text });
          }
        }

        if (!clientClosed) {
          if (!streamedAnyText) {
            sendSse(res, {
              type: 'error',
              error: 'No response was returned by Gemini. Please try again.',
            });
          } else {
            sendSse(res, { type: 'done' });
          }
        }
        res.end();
        return;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        const isTransient = msg.includes('503') || msg.includes('500') || msg.includes('unavailable');
        if (!streamedAnyText && isTransient && attempt < maxAttempts && !clientClosed) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        break;
      }
    }

    if (!clientClosed) {
      const classified = classifyGeminiError(lastError, Boolean(image));
      sendSse(res, { type: 'error', error: classified.message, status: classified.status });
      res.end();
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 512 * 1024,
  });

  function isAllowedWsOrigin(req: http.IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return true; // Native / non-browser clients send no Origin header.
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost === 'appassets.androidplatform.net') {
        return true; // Official locally-bundled Android APK origin (still requires Firebase RS256 token).
      }
      const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      return Boolean(rawHost) && originHost === rawHost;
    } catch {
      return false;
    }
  }

  function sendWsJson(ws: WebSocket, payload: Record<string, unknown>): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function classifyLiveError(raw: string): string {
    const lower = raw.toLowerCase();
    if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
      return 'Free Gemini Live Voice usage limit has been reached right now. Please wait a little while and try again. Pyari AI stays on free access only and will not ask you to pay.';
    }
    if (
      lower.includes('403') ||
      lower.includes('permission_denied') ||
      lower.includes('api_key') ||
      lower.includes('unauthorized')
    ) {
      return 'Free Gemini Live Voice is currently unavailable for this server configuration. No paid service was enabled.';
    }
    if (lower.includes('404') || lower.includes('not found') || lower.includes('not supported')) {
      return 'The free live voice model is temporarily unavailable. Please try again later.';
    }
    return 'Live Voice connection closed unexpectedly. Please try again.';
  }

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url || '', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname !== '/api/live') {
      return;
    }

    if (!isAllowedWsOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    let authenticatedUid: string | null = null;
    let liveSession: Session | null = null;
    let sessionReady = false;
    let closing = false;
    let cameraEnabled = false;
    let lastVideoAt = 0;
    let authTimer: NodeJS.Timeout | null = null;
    let maxSessionTimer: NodeJS.Timeout | null = null;

    const cleanup = (closeWs = false, closeCode = 1000, closeReason = '') => {
      if (closing) return;
      closing = true;
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
      if (maxSessionTimer) {
        clearTimeout(maxSessionTimer);
        maxSessionTimer = null;
      }
      if (authenticatedUid && activeLiveSessions.get(authenticatedUid) === ws) {
        activeLiveSessions.delete(authenticatedUid);
      }
      if (liveSession) {
        const s = liveSession;
        liveSession = null;
        try {
          s.close();
        } catch {
          // ignore close errors
        }
      }
      if (closeWs && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close(closeCode, closeReason.slice(0, 120));
        } catch {
          // ignore
        }
      }
    };

    authTimer = setTimeout(() => {
      if (!authenticatedUid && !closing) {
        sendWsJson(ws, {
          type: 'error',
          error: 'Authentication timed out. Please sign in and try Live Voice again.',
        });
        cleanup(true, 4401, 'Auth timeout');
      }
    }, LIVE_AUTH_TIMEOUT_MS);

    ws.on('message', async (rawData: RawData) => {
      if (closing) return;

      let parsedJson: unknown;
      try {
        const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        parsedJson = JSON.parse(text);
      } catch {
        sendWsJson(ws, { type: 'error', error: 'Invalid message format.' });
        return;
      }

      const parsed = liveClientMessageSchema.safeParse(parsedJson);
      if (!parsed.success) {
        if (!authenticatedUid) {
          sendWsJson(ws, { type: 'error', error: 'Invalid Live Voice authentication request.' });
          cleanup(true, 4400, 'Invalid auth payload');
        }
        return;
      }

      const msg = parsed.data;

      if (msg.type === 'end') {
        cleanup(true, 1000, 'User ended session');
        return;
      }

      if (msg.type === 'auth') {
        if (authenticatedUid) return;
        if (authTimer) {
          clearTimeout(authTimer);
          authTimer = null;
        }

        if (!process.env.GEMINI_API_KEY?.trim()) {
          sendWsJson(ws, {
            type: 'error',
            error:
              'Free Gemini Live Voice is not configured on the server right now. Pyari AI does not simulate voice responses.',
          });
          cleanup(true, 4503, 'Not configured');
          return;
        }

        const authResult = await verifyFirebaseIdToken(msg.token);
        if (closing) return;
        if (!authResult) {
          sendWsJson(ws, {
            type: 'error',
            error: 'Please sign in with a verified Google account to use Live Voice.',
          });
          cleanup(true, 4401, 'Unauthorized');
          return;
        }

        const limitCheck = checkRateLimit(authResult.uid);
        if (!limitCheck.allowed) {
          sendWsJson(ws, {
            type: 'error',
            error: `Too many requests. Please wait ${limitCheck.retryAfterSec ?? 30} seconds and try again.`,
          });
          cleanup(true, 4429, 'Rate limited');
          return;
        }

        // Replace any stale session for the same user safely.
        const existingWs = activeLiveSessions.get(authResult.uid);
        if (existingWs && existingWs !== ws) {
          try {
            existingWs.close(1000, 'Replaced by new Live session');
          } catch {
            // ignore
          }
        }
        authenticatedUid = authResult.uid;
        activeLiveSessions.set(authResult.uid, ws);

        maxSessionTimer = setTimeout(() => {
          sendWsJson(ws, {
            type: 'error',
            error: 'Live session reached its 20-minute limit. Tap Live Voice to start again.',
          });
          cleanup(true, 1000, 'Max session duration');
        }, LIVE_MAX_SESSION_MS);

        try {
          const systemInstruction = buildLiveSystemInstruction(
            msg.profile.name,
            msg.profile.age,
            msg.profile.language
          );

          let setupCompletedEarly = false;
          const markReady = () => {
            if (closing || sessionReady) return;
            if (!liveSession) {
              setupCompletedEarly = true;
              return;
            }
            sessionReady = true;
            sendWsJson(ws, {
              type: 'ready',
              searchAvailable: false,
            });
          };

          const createdSession = await liveAi.live.connect({
            model: GEMINI_LIVE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Zephyr' },
                },
              },
              systemInstruction: {
                parts: [{ text: systemInstruction }],
              },
            },
            callbacks: {
              onopen: () => {
                // Wait for setupComplete before accepting realtime audio frames.
              },
              onmessage: (serverMsg) => {
                if (closing) return;
                if (serverMsg.setupComplete) {
                  markReady();
                }

                const serverContent = serverMsg.serverContent;
                if (!serverContent) return;

                if (serverContent.interrupted) {
                  sendWsJson(ws, { type: 'interrupted' });
                }

                const parts = serverContent.modelTurn?.parts;
                if (parts && parts.length > 0) {
                  for (const part of parts) {
                    const inlineData = part.inlineData;
                    if (inlineData?.data && (!inlineData.mimeType || inlineData.mimeType.startsWith('audio/'))) {
                      sendWsJson(ws, {
                        type: 'audio',
                        data: inlineData.data,
                      });
                    }
                  }
                }

                if (serverContent.turnComplete) {
                  sendWsJson(ws, { type: 'turn_complete' });
                }
              },
              onerror: (err) => {
                if (closing) return;
                const detail = err?.message || String(err);
                sendWsJson(ws, { type: 'error', error: classifyLiveError(detail) });
                cleanup(true, 1011, 'Upstream live error');
              },
              onclose: (ev) => {
                if (closing) return;
                const reason = ev?.reason || '';
                if (ev?.code && ev.code !== 1000) {
                  sendWsJson(ws, { type: 'error', error: classifyLiveError(reason) });
                }
                cleanup(true, 1000, 'Upstream closed');
              },
            },
          });

          if (closing) {
            try {
              createdSession.close();
            } catch {
              // ignore
            }
            return;
          }
          liveSession = createdSession;
          if (setupCompletedEarly) {
            markReady();
          }
        } catch (err) {
          if (closing) return;
          const detail = err instanceof Error ? err.message : String(err);
          sendWsJson(ws, { type: 'error', error: classifyLiveError(detail) });
          cleanup(true, 1011, 'Connect failed');
        }
        return;
      }

      if (!authenticatedUid || !liveSession || !sessionReady) {
        return;
      }

      if (msg.type === 'camera_state') {
        cameraEnabled = msg.enabled;
        return;
      }

      if (msg.type === 'audio') {
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // Ignore transient send error if closing
        }
        return;
      }

      if (msg.type === 'video') {
        if (!cameraEnabled) return;
        const now = Date.now();
        if (now - lastVideoAt < LIVE_VIDEO_MIN_INTERVAL_MS) {
          return;
        }
        lastVideoAt = now;
        try {
          liveSession.sendRealtimeInput({
            video: {
              data: msg.data,
              mimeType: 'image/jpeg',
            },
          });
        } catch {
          // Ignore transient send error if closing
        }
      }
    });

    ws.on('close', () => {
      cleanup(false);
    });

    ws.on('error', () => {
      cleanup(false);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Pyari AI server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Pyari AI server:', err);
  process.exit(1);
});
