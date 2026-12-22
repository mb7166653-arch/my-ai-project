import { auth } from './firebase';
import { buildChatApiUrl } from './apiConfig';
import { LIMITS, type LanguageCode, type MessageRole } from './validation';

export interface StreamChatMessage {
  role: MessageRole;
  content: string;
}

export interface AttachedPhotoPayload {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: string; // base64 string without data URL prefix
}

export interface StreamChatOptions {
  messages: StreamChatMessage[];
  image?: AttachedPhotoPayload;
  profile: {
    name: string;
    age: number;
    language: LanguageCode;
  };
  signal: AbortSignal;
  onDelta: (chunk: string) => void;
}

export async function streamPyariReply({
  messages,
  image,
  profile,
  signal,
  onDelta,
}: StreamChatOptions): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to continue.');
  }

  const endpointUrl = buildChatApiUrl();
  const idToken = await user.getIdToken();

  // Keep only the latest 30 messages within the backend character cap.
  const trimmedMessages = messages.slice(-30).map((m) => ({
    role: m.role,
    content: m.content.slice(0, LIMITS.promptMax),
  }));

  const body: Record<string, unknown> = {
    messages: trimmedMessages,
    profile: {
      name: profile.name,
      age: profile.age,
      language: profile.language,
    },
  };
  if (image) {
    body.image = {
      mimeType: image.mimeType,
      data: image.data,
    };
  }

  let response: Response;
  try {
    response = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new Error(
      'Unable to reach the Pyari AI server. Please check your internet connection and verify the server is running.'
    );
  }

  if (!response.ok) {
    let errorMessage =
      response.status === 404
        ? 'Pyari AI server endpoint was not found. Please check the configured Production Server URL.'
        : 'Unable to connect to Pyari AI right now. Please try again.';
    try {
      const data = (await response.json()) as { error?: string };
      if (data.error) errorMessage = data.error;
    } catch {
      // keep default error
    }
    throw new Error(errorMessage);
  }

  if (!response.body) {
    throw new Error('Streaming is not supported on this browser.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const jsonText = line.slice(5).trim();
      if (!jsonText) continue;

      let event: { type?: string; text?: string; error?: string };
      try {
        event = JSON.parse(jsonText) as { type?: string; text?: string; error?: string };
      } catch {
        continue;
      }

      if (event.type === 'delta' && event.text) {
        fullText += event.text;
        onDelta(event.text);
      } else if (event.type === 'error') {
        throw new Error(event.error || 'Gemini could not generate a response.');
      }
    }
  }

  return fullText;
}
