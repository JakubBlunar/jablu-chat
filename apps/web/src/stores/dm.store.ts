import { addMessageReaction, removeMessageReaction, replaceMessageInList, removeMessageFromList, messageListPatch } from '@/lib/messageCollection'
import type { Message } from '@chat/shared'
import { create } from 'zustand'
import { requireMessageTarget, historyErrorKey } from '@/lib/messageHistory'
import { api, type DmConversation } from '@/lib/api'
import { CACHE_PAGE_SIZE, dmKey, evictContext, getContext, putContext, takeCacheDirty } from '@/lib/cache/messageCache'
import { isForbidden } from '@/lib/cache/isForbidden'
import { mergeNewerPage, mergeOlderPage, mergeNewestPage, toChronological, trimOldest, trimNewest } from '@/lib/message-pagination'
import { compareDmConversations } from '@/lib/dmDisplay'
import { useReadStateStore } from './readState.store'

type DmState = {
  conversations: DmConversation[]
  currentConversationId: string | null
  messages: Message[]
  hasMore: boolean
  hasNewer: boolean
  isLoading: boolean
  isConversationsLoading: boolean
  conversationsError: string | null
  messagesError: string | null
  loadedForConvId: string | null
  scrollToMessageId: string | null
  scrollRequestNonce: number
  fetchConversations: (options?: { ifStale?: boolean }) => Promise<void>
  markConversationsStale: () => void
  setCurrentConversation: (id: string | null) => void
  fetchMessages: (conversationId: string, cursor?: string, signal?: AbortSignal) => Promise<void>
  fetchMessagesAround: (conversationId: string, messageId: string, signal?: AbortSignal) => Promise<void>
  fetchNewerMessages: (conversationId: string) => Promise<void>
  setScrollToMessageId: (id: string | null) => void
  addMessage: (message: Message) => void
  updateMessage: (message: Message) => void
  removeMessage: (messageId: string) => void
  clearMessages: () => void
  cancelPendingFetch: () => void
  stashCurrent: () => void
  hydrateFromCache: (conversationId: string) => boolean
  revalidate: (conversationId: string) => Promise<void>
  addReaction: (messageId: string, emoji: string, userId: string, isCustom?: boolean) => void
  removeReaction: (messageId: string, emoji: string, userId: string) => void
  updateConversationLastMessage: (conversationId: string, msg: NonNullable<DmConversation['lastMessage']>) => void
  addOrUpdateConversation: (conv: DmConversation) => void
  closeConversation: (conversationId: string) => Promise<void>
  removeConversation: (conversationId: string) => void
}

let _dmFetchId = 0
const revalidatingConversations = new Set<string>()
let conversationsInFlight: Promise<void> | null = null
let conversationsStale = true

export const useDmStore = create<DmState>((set, _get) => ({
  conversations: [],
  currentConversationId: null,
  messages: [],
  hasMore: false,
  hasNewer: false,
  isLoading: false,
  isConversationsLoading: false,
  conversationsError: null,
  messagesError: null,
  loadedForConvId: null,
  scrollToMessageId: null,
  scrollRequestNonce: 0,

  markConversationsStale: () => {
    conversationsStale = true
  },

  fetchConversations: (options) => {
    if (conversationsInFlight) return conversationsInFlight
    if (options?.ifStale && !conversationsStale) return Promise.resolve()
    set({ isConversationsLoading: true, conversationsError: null })
    const task = (async () => {
      try {
        const list = await api.getDmConversations()
        conversationsStale = false
        set({ conversations: list.sort(compareDmConversations), isConversationsLoading: false })
      } catch {
        conversationsStale = true
        set({ isConversationsLoading: false, conversationsError: 'Failed to load conversations' })
      }
    })()
    conversationsInFlight = task
    void task.finally(() => {
      if (conversationsInFlight === task) conversationsInFlight = null
    })
    return task
  },

  setCurrentConversation: (id) => set({ currentConversationId: id }),

  fetchMessages: async (conversationId, cursor, signal) => {
    const fetchId = ++_dmFetchId
    const key = dmKey(conversationId)
    if (!cursor) takeCacheDirty(key)
    set({ isLoading: true, messagesError: null })
    try {
      const page = await api.getDmMessages(conversationId, cursor, 50, ...signal ? [signal] as [AbortSignal] : [])
      if (_dmFetchId !== fetchId) return
      const chronological = toChronological(page.messages)

      if (cursor) {
        set((s) => {
          const merged = mergeOlderPage(s.messages, chronological)
          const trimmed = trimNewest(merged)
          return {
            messages: trimmed,
            hasMore: page.hasMore,
            hasNewer: trimmed.length < merged.length ? true : s.hasNewer,
            isLoading: false
          }
        })
      } else {
        set({
          messages: chronological,
          hasMore: page.hasMore,
          hasNewer: false,
          isLoading: false,
          loadedForConvId: conversationId
        })
        putContext(key, {
          messages: chronological,
          hasMore: page.hasMore,
          hasNewer: false,
          stale: takeCacheDirty(key)
        })
      }
    } catch (error) {
      if (_dmFetchId !== fetchId) return
      console.error('Failed to load conversation messages', error)
      set({ isLoading: false, messagesError: 'Failed to load messages' })
    }
  },

  fetchMessagesAround: async (conversationId, messageId, signal) => {
    const fetchId = ++_dmFetchId
    set({ isLoading: true, messagesError: null })
    try {
      const page = await api.getDmMessagesAround(conversationId, messageId, 100, ...signal ? [signal] as [AbortSignal] : [])
      if (_dmFetchId !== fetchId) return
      requireMessageTarget(page.messages, messageId)
      const chronological = toChronological(page.messages)
      set({
        messages: chronological,
        hasMore: page.hasMore,
        hasNewer: page.hasNewer ?? false,
        isLoading: false,
        loadedForConvId: conversationId
      })
    } catch (error) {
      if (_dmFetchId !== fetchId) return
      set({ isLoading: false, messagesError: historyErrorKey(error) })
      throw error
    }
  },

  fetchNewerMessages: async (conversationId) => {
    const { messages } = _get()
    if (!messages.length) return
    const newestId = messages[messages.length - 1].id
    const atRequest = new Set(messages.map(message => message.id))
    const fetchId = ++_dmFetchId
    set({ isLoading: true, messagesError: null })
    try {
      const page = await api.getDmMessagesAfter(conversationId, newestId, 50)
      if (_dmFetchId !== fetchId) return
      if (_get().loadedForConvId !== conversationId) {
        set({ isLoading: false })
        return
      }
      const chronological = toChronological(page.messages)
      set((s) => {
        const merged = mergeNewerPage(s.messages, chronological, atRequest, !!page.hasNewer)
        const trimmed = trimOldest(merged)
        return {
          messages: trimmed,
          hasMore: trimmed.length < merged.length ? true : s.hasMore,
          hasNewer: page.hasNewer ?? false,
          isLoading: false
        }
      })
    } catch (error) {
      if (_dmFetchId !== fetchId) return
      console.error('Failed to load newer conversation messages', error)
      set({ isLoading: false, messagesError: 'Failed to load messages' })
    }
  },

  setScrollToMessageId: (id) =>
    set((s) => ({
      scrollToMessageId: id,
      scrollRequestNonce: id !== null ? s.scrollRequestNonce + 1 : s.scrollRequestNonce
    })),

  addMessage: (message) => {
    set((s) => {
      if (s.hasNewer) return s
      if (s.messages.some((m) => m.id === message.id)) return s
      const merged = [...s.messages, message]
      const trimmed = trimOldest(merged)
      return {
        messages: trimmed,
        hasMore: trimmed.length < merged.length ? true : s.hasMore
      }
    })
  },

  updateMessage: (message) => set((s) => messageListPatch(s, replaceMessageInList(s.messages, message))),

  removeMessage: (messageId) => set((s) => messageListPatch(s, removeMessageFromList(s.messages, messageId))),

  cancelPendingFetch: () => {
    ++_dmFetchId
    set({ isLoading: false })
  },

  clearMessages: () => {
    ++_dmFetchId
    set({ messages: [], hasMore: false, hasNewer: false, loadedForConvId: null, messagesError: null, isLoading: false, scrollToMessageId: null })
  },

  stashCurrent: () => {
    const { loadedForConvId, messages, hasMore, hasNewer, isLoading } = _get()
    if (!loadedForConvId || isLoading) return

    // See message.store.stashCurrent: only the live edge is worth keeping.
    if (hasNewer) {
      evictContext(dmKey(loadedForConvId))
      return
    }

    putContext(dmKey(loadedForConvId), { messages, hasMore, hasNewer: false })
  },

  hydrateFromCache: (conversationId) => {
    const entry = getContext(dmKey(conversationId))
    if (!entry) return false

    ++_dmFetchId
    set({
      messages: entry.messages,
      hasMore: entry.hasMore,
      hasNewer: entry.hasNewer,
      isLoading: false,
      messagesError: null,
      loadedForConvId: conversationId,
      scrollToMessageId: null
    })
    return true
  },

  /** See message.store.revalidate. */
  revalidate: async (conversationId) => {
    if (_get().isLoading || revalidatingConversations.has(conversationId)) return
    const key = dmKey(conversationId)
    revalidatingConversations.add(conversationId)
    const fetchId = ++_dmFetchId
    takeCacheDirty(key)
    const idsWhenRequested = new Set(_get().messages.map((m) => m.id))
    try {
      const page = await api.getDmMessages(conversationId, undefined, 50)

      if (_dmFetchId !== fetchId) return
      const state = _get()
      if (state.loadedForConvId !== conversationId) return
      if (state.messages.length > CACHE_PAGE_SIZE || state.hasNewer) return

      const merged = mergeNewestPage(state.messages, toChronological(page.messages), idsWhenRequested)
      set({ messages: merged, hasMore: page.hasMore, messagesError: null })
      putContext(key, { messages: merged, hasMore: page.hasMore, hasNewer: false, stale: takeCacheDirty(key) })
    } catch (e) {
      if (!isForbidden(e) || _dmFetchId !== fetchId) return
      if (_get().loadedForConvId === conversationId) _get().clearMessages()
      evictContext(key)
    } finally {
      revalidatingConversations.delete(conversationId)
    }
  },

  addReaction: (messageId, emoji, userId, isCustom) => set((s) => messageListPatch(s, addMessageReaction(s.messages, messageId, emoji, userId, isCustom))),

  removeReaction: (messageId, emoji, userId) => set((s) => messageListPatch(s, removeMessageReaction(s.messages, messageId, emoji, userId))),

  updateConversationLastMessage: (conversationId, msg) => {
    set((s) => ({
      conversations: s.conversations
        .map((c) => (c.id === conversationId ? { ...c, lastMessage: msg } : c))
        .sort(compareDmConversations)
    }))
  },

  addOrUpdateConversation: (conv) => {
    set((s) => {
      const existing = s.conversations.find((c) => c.id === conv.id)
      if (existing) {
        return {
          conversations: s.conversations
            .map((c) => (c.id === conv.id ? { ...c, ...conv } : c))
            .sort(compareDmConversations)
        }
      }
      return { conversations: [conv, ...s.conversations].sort(compareDmConversations) }
    })
  },

  removeConversation: (conversationId) => {
    evictContext(dmKey(conversationId))
    useReadStateStore.getState().removeDm(conversationId)
    set((s) => {
      const updates: Partial<DmState> = {
        conversations: s.conversations.filter((c) => c.id !== conversationId)
      }
      if (s.currentConversationId === conversationId) {
        updates.currentConversationId = null
        updates.messages = []
        updates.loadedForConvId = null
      }
      return updates
    })
  },

  closeConversation: async (conversationId) => {
    await api.closeDm(conversationId)
    _get().removeConversation(conversationId)
  }
}))
