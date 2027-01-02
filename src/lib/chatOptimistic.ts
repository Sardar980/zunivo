import type { Message } from '../types/database';

export function makeClientMessageKey(): string {
  return `client-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Stable React key for message bubbles:
 * Once a message is created optimistically with `_clientKey`, keeping `_clientKey`
 * after server reconciliation ensures React NEVER unmounts/remounts the bubble DOM node.
 */
export function getStableMessageKey(msg: Message): string {
  return msg._clientKey || msg.id;
}

/**
 * Reconcile a freshly fetched/realtime server list with any in-flight or failed
 * optimistic messages, preserving `_clientKey` for already-matched bubbles so
 * there is zero flicker, zero duplication, and zero scroll jump.
 */
export function reconcileMessagesWithServer(
  prev: Message[],
  serverList: Message[],
): Message[] {
  const prevKeyById = new Map<string, string>();
  for (const m of prev) {
    if (m._clientKey) {
      prevKeyById.set(m.id, m._clientKey);
    }
  }

  const serverIds = new Set(serverList.map((m) => m.id));

  const mergedServer = serverList.map((sm) => {
    const existingKey = prevKeyById.get(sm.id);
    return existingKey ? { ...sm, _clientKey: existingKey } : sm;
  });

  // Keep local-only optimistic messages (sending or failed) that haven't landed in serverList yet
  const pendingLocal = prev.filter(
    (m) =>
      (m._optimisticStatus === 'sending' || m._optimisticStatus === 'failed') &&
      !serverIds.has(m.id),
  );

  if (pendingLocal.length === 0) {
    return mergedServer;
  }

  return [...mergedServer, ...pendingLocal].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
}

/**
 * Replace an optimistic placeholder (matched by clientKey) with the confirmed
 * server message while keeping `_clientKey` stable for React reconciliation.
 */
export function confirmOptimisticMessage(
  prev: Message[],
  clientKey: string,
  confirmed: Message,
): Message[] {
  const alreadyHasServerRow = prev.some((m) => m.id === confirmed.id && m._clientKey !== clientKey);
  if (alreadyHasServerRow) {
    // Realtime already inserted the server row — drop the optimistic placeholder cleanly
    return prev.filter((m) => m._clientKey !== clientKey);
  }
  let replaced = false;
  const next = prev.map((m) => {
    if (m._clientKey === clientKey) {
      replaced = true;
      return {
        ...confirmed,
        _clientKey: clientKey,
        _optimisticStatus: undefined,
      };
    }
    return m;
  });
  return replaced ? next : [...next, { ...confirmed, _clientKey: clientKey }];
}

/**
 * Mark an optimistic message as failed so the user can retry or dismiss it
 * without losing their typed text or flickering the rest of the thread.
 */
export function markOptimisticFailed(prev: Message[], clientKey: string): Message[] {
  return prev.map((m) =>
    m._clientKey === clientKey ? { ...m, _optimisticStatus: 'failed' } : m,
  );
}

/**
 * Upsert a single realtime message row into the current list without triggering
 * any full reload or skeleton state.
 */
export function upsertRealtimeMessage(prev: Message[], incoming: Message): Message[] {
  const idx = prev.findIndex((m) => m.id === incoming.id);
  if (idx >= 0) {
    const existing = prev[idx];
    const next = [...prev];
    next[idx] = {
      ...existing,
      ...incoming,
      _clientKey: existing._clientKey,
      sender: incoming.sender ?? existing.sender,
      reactions: incoming.reactions ?? existing.reactions,
      receipts: incoming.receipts ?? existing.receipts,
    };
    return next;
  }
  return [...prev, incoming].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
}

/**
 * Format compact WhatsApp-style inbox preview text for any message type.
 */
export function formatMessagePreview(
  msg: Pick<
    Message,
    'message_type' | 'body' | 'is_e2ee' | 'deleted_for_everyone_at' | 'media_filename' | 'is_view_once' | 'view_once_opened_at'
  >,
  decryptedText?: string,
): string {
  if (msg.deleted_for_everyone_at) return 'This message was deleted';
  if (msg.is_view_once) {
    if (msg.view_once_opened_at) return 'Opened';
    if (msg.message_type === 'video') return '① View Once Video';
    if (msg.message_type === 'voice') return '① View Once Voice';
    return '① View Once Photo';
  }
  switch (msg.message_type) {
    case 'image':
      return '📷 Photo';
    case 'video':
      return '🎬 Video';
    case 'voice':
      return '🎤 Voice message';
    case 'document':
      return `📄 ${msg.media_filename || 'Document'}`;
    case 'contact':
      return `👤 ${msg.body || 'Shared Contact'}`;
    case 'location':
      return '📍 Shared Location';
    case 'live_location':
      return '📡 Live Location';
    case 'poll':
      return `📊 Poll: ${msg.body || 'Vote now'}`;
    case 'call_log':
      return `📞 ${msg.body || 'Call'}`;
    default:
      if (msg.is_e2ee) return decryptedText || '🔒 Encrypted message';
      return msg.body || '';
  }
}

export function formatRelativeChatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
