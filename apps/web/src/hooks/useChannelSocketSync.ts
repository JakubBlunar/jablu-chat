import { useNavigationStore } from '@/stores/navigation.store'
import { useEffect } from 'react'
import { getSocket } from '@/lib/socket'
import { useChannelStore } from '@/stores/channel.store'
import { useServerStore } from '@/stores/server.store'
import { useDmStore } from '@/stores/dm.store'
import { useMessageStore } from '@/stores/message.store'
import { useForumStore } from '@/stores/forum.store'
import { useThreadStore } from '@/stores/thread.store'
import { useForumReplyStore } from '@/stores/forumReply.store'
import { channelKey, dmKey, peekContext } from '@/lib/cache/messageCache'

/** Full messages follow this device's open context; background rooms stay joined. */
export function useChannelSocketSync(isConnected: boolean) {
  const viewMode = useServerStore((s) => s.viewMode)
  const currentChannelId = useChannelStore((s) => s.currentChannelId)
  const currentConversationId = useDmStore((s) => s.currentConversationId)
  const channelId = viewMode === 'server' ? currentChannelId : null
  const conversationId = viewMode === 'dm' ? currentConversationId : null

  useEffect(() => {
    if (!isConnected) return
    const socket = getSocket()
    if (!socket) return

    const current = () => {
      const server = useServerStore.getState()
      return (
        server.viewMode === viewMode &&
        (viewMode === 'server'
          ? useChannelStore.getState().currentChannelId === channelId
          : useDmStore.getState().currentConversationId === conversationId)
      )
    }
    let disposed = false
    let subscription = 0
    const cleanups: (() => void)[] = []
    // A prefetch can read its snapshot before the subscription is admitted.
    // Wait for it to finish, then refresh after the join acknowledgement.
    const whenReady = <T extends { isLoading: boolean }>(
      store: {
        getState: () => T
        subscribe: (listener: () => void) => () => void
      },
      refresh: (state: T) => void
    ) => {
      let unsubscribe: (() => void) | undefined
      const run = () => {
        if (disposed || !current() || store.getState().isLoading || useNavigationStore.getState().isNavigating) return
        unsubscribe?.()
        refresh(store.getState())
      }
      if (store.getState().isLoading || useNavigationStore.getState().isNavigating) {
        const resource = store.subscribe(run)
        const navigation = useNavigationStore.subscribe(run)
        unsubscribe = () => {
          resource()
          navigation()
        }
        cleanups.push(unsubscribe)
      } else run()
    }
    const retryWatch = (
      event: 'channel:watch' | 'dm:watch',
      payload: Record<string, string>,
      generation: number,
      attempt: number,
      onOk: () => void
    ) => {
      socket.emit(event, payload, (result: { ok?: boolean; error?: string }) => {
        if (disposed || generation !== subscription) return
        if (!result?.ok) {
          // Room enrollment can still be in flight after connect. Permission
          // failures carry an error and should not be retried.
          if (!result?.error && attempt < 5) {
            const timer = window.setTimeout(
              () => retryWatch(event, payload, generation, attempt + 1, onOk),
              40 * (attempt + 1)
            )
            cleanups.push(() => window.clearTimeout(timer))
          }
          return
        }
        onOk()
      })
    }
    const subscribe = () => {
      const generation = ++subscription
      cleanups.splice(0).forEach((cleanup) => cleanup())
      retryWatch('channel:watch', channelId ? { channelId } : {}, generation, 0, () => {
        if (!channelId) return
        whenReady(useMessageStore, (state) => {
          if (state.loadedForChannelId !== channelId) return
          const cached = peekContext(channelKey(channelId))
          if (cached && !cached.stale) return
          void state.revalidate(channelId)
        })
        whenReady(useForumStore, (state) => {
          if (state.channelId === channelId && state.listStale) void state.fetchPosts()
        })
        whenReady(useThreadStore, (state) => {
          if (
            state.isOpen &&
            state.channelId === channelId &&
            state.loadedForParentId === state.parentMessage?.id &&
            !state.hasNewer
          )
            void state.fetchMessages()
        })
        whenReady(useForumReplyStore, (state) => {
          if (state.channelId === channelId && state.loadedForPostId === state.postId && !state.hasNewer)
            void state.fetchMessages()
        })
      })
      retryWatch('dm:watch', conversationId ? { conversationId } : {}, generation, 0, () => {
        if (!conversationId) return
        whenReady(useDmStore, (state) => {
          if (state.loadedForConvId !== conversationId) return
          const cached = peekContext(dmKey(conversationId))
          if (cached && !cached.stale) return
          void state.revalidate(conversationId)
        })
      })
    }
    subscribe()
    socket.on('message:subscriptions-reset', subscribe)
    return () => {
      disposed = true
      socket.off('message:subscriptions-reset', subscribe)
      cleanups.forEach((cleanup) => cleanup())
    }
  }, [isConnected, channelId, conversationId, viewMode])
}
