import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  LIMITS,
  makeChatTitle,
  makePreview,
  sanitizeName,
  type LanguageCode,
  type MessageFeedback,
  type MessageRole,
} from './validation';

export interface UserProfile {
  uid: string;
  name: string;
  age: number;
  language: LanguageCode;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatThread {
  id: string;
  ownerId: string;
  title: string;
  lastMessagePreview: string;
  messageCount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  ownerId: string;
  role: MessageRole;
  content: string;
  feedback: MessageFeedback;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid ?? uid),
      name: String(data.name ?? ''),
      age: Number(data.age ?? 18),
      language: (data.language ?? 'auto') as LanguageCode,
      createdAt: (data.createdAt ?? null) as Timestamp | null,
      updatedAt: (data.updatedAt ?? null) as Timestamp | null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createUserProfile(
  uid: string,
  name: string,
  age: number,
  language: LanguageCode = 'auto'
): Promise<void> {
  const path = `users/${uid}`;
  const cleanName = sanitizeName(name);
  try {
    await setDoc(doc(db, 'users', uid), {
      uid,
      name: cleanName,
      age,
      language,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: { name?: string; age?: number; language?: LanguageCode }
): Promise<void> {
  const path = `users/${uid}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.name !== undefined) {
    payload.name = sanitizeName(updates.name);
  }
  if (updates.age !== undefined) {
    payload.age = updates.age;
  }
  if (updates.language !== undefined) {
    payload.language = updates.language;
  }
  try {
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchUserChats(uid: string): Promise<ChatThread[]> {
  const path = `users/${uid}/chats`;
  try {
    const q = query(
      collection(db, 'users', uid, 'chats'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        ownerId: String(data.ownerId ?? uid),
        title: String(data.title ?? 'New chat'),
        lastMessagePreview: String(data.lastMessagePreview ?? ''),
        messageCount: Number(data.messageCount ?? 0),
        createdAt: (data.createdAt ?? null) as Timestamp | null,
        updatedAt: (data.updatedAt ?? null) as Timestamp | null,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createChatThread(
  uid: string,
  chatId: string,
  firstPrompt: string
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'chats', chatId), {
      id: chatId,
      ownerId: uid,
      title: makeChatTitle(firstPrompt).slice(0, LIMITS.chatTitleMax),
      lastMessagePreview: makePreview(firstPrompt),
      messageCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateChatThreadMeta(
  uid: string,
  chatId: string,
  meta: { title?: string; lastMessagePreview: string; messageCount: number }
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}`;
  const payload: Record<string, unknown> = {
    lastMessagePreview: makePreview(meta.lastMessagePreview),
    messageCount: Math.min(meta.messageCount, LIMITS.maxMessagesPerChat),
    updatedAt: serverTimestamp(),
  };
  if (meta.title !== undefined) {
    payload.title = meta.title.trim().slice(0, LIMITS.chatTitleMax) || 'New chat';
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'chats', chatId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteChatThread(uid: string, chatId: string): Promise<void> {
  const path = `users/${uid}/chats/${chatId}`;
  try {
    const msgsQuery = query(
      collection(db, 'users', uid, 'chats', chatId, 'messages'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const msgsSnap = await getDocs(msgsQuery);
    if (!msgsSnap.empty) {
      const batch = writeBatch(db);
      for (const mDoc of msgsSnap.docs) {
        batch.delete(mDoc.ref);
      }
      await batch.commit();
    }
    await deleteDoc(doc(db, 'users', uid, 'chats', chatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchChatMessages(uid: string, chatId: string): Promise<ChatMessage[]> {
  const path = `users/${uid}/chats/${chatId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'chats', chatId, 'messages'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'asc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        chatId: String(data.chatId ?? chatId),
        ownerId: String(data.ownerId ?? uid),
        role: (data.role === 'assistant' ? 'assistant' : 'user') as MessageRole,
        content: String(data.content ?? ''),
        feedback: (data.feedback === 'like' || data.feedback === 'dislike'
          ? data.feedback
          : 'none') as MessageFeedback,
        createdAt: (data.createdAt ?? null) as Timestamp | null,
        updatedAt: (data.updatedAt ?? null) as Timestamp | null,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveChatMessage(
  uid: string,
  chatId: string,
  messageId: string,
  role: MessageRole,
  content: string
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}/messages/${messageId}`;
  const safeContent = content.slice(0, LIMITS.messageMax);
  try {
    await setDoc(doc(db, 'users', uid, 'chats', chatId, 'messages', messageId), {
      id: messageId,
      chatId,
      ownerId: uid,
      role,
      content: safeContent,
      feedback: 'none',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMessageFeedback(
  uid: string,
  chatId: string,
  messageId: string,
  feedback: MessageFeedback
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'chats', chatId, 'messages', messageId), {
      feedback,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function replaceAssistantMessageContent(
  uid: string,
  chatId: string,
  messageId: string,
  content: string
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'chats', chatId, 'messages', messageId), {
      content: content.slice(0, LIMITS.messageMax),
      feedback: 'none',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
