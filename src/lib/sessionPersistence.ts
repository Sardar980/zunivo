import type { Message } from '../types/database';

const LAST_ROUTE_KEY = 'zunivo_v3_last_route';
const DRAFTS_KEY = 'zunivo_v3_chat_drafts';
const SCROLL_KEY = 'zunivo_v3_chat_scroll';

// In-memory message cache keyed by conversationId (prevents skeleton flashes when switching chats or resuming)
const messageMemoryCache = new Map<string, Message[]>();
const decryptedMemoryCache = new Map<string, Record<string, string>>();

const NON_RESTORABLE_PREFIXES = ['/auth', '/onboarding'];

export function saveLastRoute(fullPath: string): void {
  if (typeof window === 'undefined' || !fullPath.startsWith('/')) return;
  if (NON_RESTORABLE_PREFIXES.some((p) => fullPath.startsWith(p))) return;
  try {
    localStorage.setItem(LAST_ROUTE_KEY, fullPath);
  } catch {
    // ignore quota errors
  }
}

export function getSavedLastRoute(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = localStorage.getItem(LAST_ROUTE_KEY);
    if (!val || !val.startsWith('/')) return null;
    if (NON_RESTORABLE_PREFIXES.some((p) => val.startsWith(p))) return null;
    return val;
  } catch {
    return null;
  }
}

export function clearSavedSessionUiState(): void {
  messageMemoryCache.clear();
  decryptedMemoryCache.clear();
  try {
    localStorage.removeItem(LAST_ROUTE_KEY);
    localStorage.removeItem(DRAFTS_KEY);
    sessionStorage.removeItem(SCROLL_KEY);
  } catch {
    // ignore
  }
}

export function getCachedConversationMessages(convId: string): Message[] | null {
  return messageMemoryCache.get(convId) ?? null;
}

export function setCachedConversationMessages(convId: string, list: Message[]): void {
  if (!convId) return;
  messageMemoryCache.set(convId, list);
}

export function getCachedDecryptedMap(convId: string): Record<string, string> {
  return decryptedMemoryCache.get(convId) ?? {};
}

export function setCachedDecryptedMap(convId: string, map: Record<string, string>): void {
  if (!convId) return;
  decryptedMemoryCache.set(convId, map);
}

export function loadAllChatDrafts(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveChatDraft(convId: string, text: string): void {
  if (typeof window === 'undefined' || !convId) return;
  try {
    const all = loadAllChatDrafts();
    if (text.trim()) all[convId] = text;
    else delete all[convId];
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}

export function loadChatDraft(convId: string): string {
  return loadAllChatDrafts()[convId] ?? '';
}

export function saveConversationScrollTop(convId: string, scrollTop: number): void {
  if (typeof window === 'undefined' || !convId) return;
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[convId] = Math.max(0, Math.round(scrollTop));
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function loadConversationScrollTop(convId: string): number | null {
  if (typeof window === 'undefined' || !convId) return null;
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, number>;
    return typeof map[convId] === 'number' ? map[convId] : null;
  } catch {
    return null;
  }
}
