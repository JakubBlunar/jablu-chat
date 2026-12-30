import { messageNotificationUrl, type Message } from '@chat/shared'
import i18n from 'i18next'
import { api, type DmConversation } from '@/lib/api'
import {
  cacheAddMessage,
  cacheRemoveMessage,
  cacheSetLinkPreviews,
  cacheUpdateMessage
} from '@/lib/cache/contextMutations'
import { dmKey, evictContext, markStale } from '@/lib/cache/messageCache'
import type { MessageActivity } from '@chat/shared'
import { useInboxStore } from '@/stores/inbox.store'
import { showNotification } from '@/lib/notifications'
import { isPresentingLiveChat } from '@/lib/chatPresentation'
import { playJinxForNewMessage } from '@/lib/jinxSound'
import { useAuthStore } from '@/stores/auth.store'
import { useDmStore } from '@/stores/dm.store'
import { useReadStateStore } from '@/stores/readState.store'
import { useServerStore } from '@/stores/server.store'
import { showToast } from '@/stores/toast.store'
import { notifBody } from './helpers'
import type { DmDeletePayload, DmLinkPreviewPayload, DmMessagePayload, DmTypingPayload } from './types'
import { requestReadStateRefresh } from '@/lib/readStateRefresh'
import { catchUpOpenHistory } from './openHistoryCatchup'

export function createDmHandlers() {
  const refreshRequests = new Map<string, object>()
  const onDmConversationRefresh = async ({ conversationId }: { conversationId: string }) => {
    const request = {}
    refreshRequests.set(conversationId, request)
    try {
      const conversation = await api.getDmConversation(conversationId)
      if (refreshRequests.get(conversationId) === request) useDmStore.getState().addOrUpdateConversation(conversation)
    } catch (error) {
      if (refreshRequests.get(conversationId) !== request) return
      console.error('Failed to refresh conversation', error)
      showToast(
        i18n.t('chat:notification.conversationUpdateFailedTitle'),
        i18n.t('chat:notification.conversationUpdateFailedBody')
      )
    }
  }
  const onDmConversationRemoved = ({ conversationId }: { conversationId: string }) => {
    refreshRequests.delete(conversationId)
    useDmStore.getState().removeConversation(conversationId)
    requestReadStateRefresh()
  }
  const onDmReadStateRefresh = requestReadStateRefresh

  const onDmNew = (payload: DmMessagePayload & { background?: boolean }) => {
    const dmState = useDmStore.getState()
    const currentConvId = dmState.currentConversationId
    const viewMode = useServerStore.getState().viewMode
    const myId = useAuthStore.getState().user?.id
    const isViewingConversation = viewMode === 'dm' && payload.conversationId === currentConvId
    if (isViewingConversation && !payload.background) {
      dmState.addMessage(payload)
      if (!dmState.conversations.find((c) => c.id === currentConvId)?.muted) {
        playJinxForNewMessage(dmState.messages, useDmStore.getState().messages, payload)
      }
    } else if (!payload.background) {
      cacheAddMessage(dmKey(payload.conversationId), payload)
    }
    const notify = (conversation: Pick<DmConversation, 'muted'>) => {
      if (payload.authorId === myId || conversation.muted) return
      if (!isViewingConversation || !isPresentingLiveChat('dm', payload.conversationId)) {
        const author = payload.author?.displayName ?? payload.author?.username ?? 'Someone'
        showNotification(
          i18n.t('chat:notification.dmTitle', { name: author }),
          payload.background && payload.content ? payload.content : notifBody(payload),
          messageNotificationUrl(`/channels/@me/${payload.conversationId}`, payload.id),
          undefined,
          'mention',
          payload.createdAt
        )
      }
    }
    if (payload.authorId !== myId) {
      useReadStateStore.getState().incrementDm(payload.conversationId, payload.id)
    }

    const existing = dmState.conversations.find((c) => c.id === payload.conversationId)
    if (!existing) {
      const request = {}
      refreshRequests.set(payload.conversationId, request)
      api
        .getDmConversation(payload.conversationId)
        .then((conv) => {
          if (refreshRequests.get(payload.conversationId) !== request) return
          useDmStore.getState().addOrUpdateConversation(conv)
          useDmStore.getState().updateConversationLastMessage(payload.conversationId, lastMessage)
          notify(conv)
        })
        .catch((error) => { console.error('Failed to load incoming conversation', error) })
    } else notify(existing)

    const lastMessage = {
      content: payload.content ?? null,
      authorId: payload.authorId ?? '',
      authorName: payload.author?.displayName ?? payload.author?.username ?? null,
      createdAt: payload.createdAt,
      attachment: payload.attachments?.[0] ? { type: payload.attachments[0].type, filename: payload.attachments[0].filename } : null
    }
    dmState.updateConversationLastMessage(payload.conversationId, lastMessage)
  }

  const onMessageActivity = (activity: MessageActivity) => {
    if (activity.mode !== 'dm') return
    const key = dmKey(activity.contextId)
    // Compact edit/delete hints carry no replacement row. Drop the obsolete page
    // until a full history fetch can supply the authoritative contents.
    if (activity.event === 'dm:edit' || activity.event === 'dm:delete') evictContext(key)
    else markStale(key)
    useInboxStore.getState().bump()
    if (activity.message && activity.event === 'dm:new') {
      onDmNew({ ...activity.message, conversationId: activity.contextId, background: true } as unknown as Parameters<typeof onDmNew>[0])
    }
    catchUpOpenHistory('dm', activity.contextId)
  }

  const onDmEdit = (payload: DmMessagePayload) => {
    const currentConvId = useDmStore.getState().currentConversationId
    if (payload.conversationId === currentConvId) {
      useDmStore.getState().updateMessage(payload)
    }
    cacheUpdateMessage(payload, dmKey(payload.conversationId))
  }

  const onDmDelete = (payload: DmDeletePayload) => {
    const currentConvId = useDmStore.getState().currentConversationId
    if (payload.conversationId === currentConvId) {
      useDmStore.getState().removeMessage(payload.messageId)
    }
    cacheRemoveMessage(dmKey(payload.conversationId), payload.messageId)
  }

  const onDmTyping = (_payload: DmTypingPayload) => {}

  const onDmPin = (msg: Message) => {
    useDmStore.getState().updateMessage(msg)
    cacheUpdateMessage(msg)
  }

  const onDmUnpin = (msg: Message) => {
    useDmStore.getState().updateMessage(msg)
    cacheUpdateMessage(msg)
  }

  const onDmLinkPreviews = (payload: DmLinkPreviewPayload) => {
    const currentConvId = useDmStore.getState().currentConversationId
    if (payload.conversationId === currentConvId) {
      const msgs = useDmStore.getState().messages
      const msg = msgs.find((m) => m.id === payload.messageId)
      if (msg) {
        useDmStore.getState().updateMessage({
          ...msg,
          linkPreviews: payload.linkPreviews
        })
      }
    } else {
      cacheSetLinkPreviews(payload.messageId, payload.linkPreviews)
    }
  }

  return { onMessageActivity, onDmNew, onDmEdit, onDmDelete, onDmTyping, onDmPin, onDmUnpin, onDmLinkPreviews, onDmConversationRefresh, onDmConversationRemoved, onDmReadStateRefresh }
}
