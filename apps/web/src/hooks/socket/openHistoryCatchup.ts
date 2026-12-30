import { useNavigationStore } from '@/stores/navigation.store'
import { useChannelStore } from '@/stores/channel.store'
import { useDmStore } from '@/stores/dm.store'
import { useMessageStore } from '@/stores/message.store'
import { useServerStore } from '@/stores/server.store'

const pending = new Map<string, () => void>()

function watchUntilIdle(key: string, isLoading: () => boolean, subscribe: (listener: () => void) => () => void, run: () => boolean) {
  pending.get(key)?.()
  if (run()) return
  if (!isLoading()) return
  const unsubscribe = subscribe(() => {
    if (!isLoading() && run()) {
      unsubscribe()
      pending.delete(key)
    }
  })
  pending.set(key, unsubscribe)
}

/**
 * Compact activity is a preview, not a history row. If it arrives for the
 * conversation currently on screen, the live transcript missed the full event
 * and needs an authoritative refresh.
 */
export function catchUpOpenHistory(mode: 'channel' | 'dm', contextId: string) {
  if (useNavigationStore.getState().isNavigating) return

  if (mode === 'dm') {
    const key = `dm:${contextId}`
    watchUntilIdle(
      key,
      () => useDmStore.getState().isLoading,
      (listener) => useDmStore.subscribe(listener),
      () => {
        const dm = useDmStore.getState()
        if (useNavigationStore.getState().isNavigating) return true
        if (useServerStore.getState().viewMode !== 'dm' || dm.currentConversationId !== contextId) return true
        if (dm.loadedForConvId !== contextId || dm.hasNewer) return true
        if (dm.isLoading) return false
        void dm.revalidate(contextId)
        return true
      }
    )
    return
  }

  const key = `channel:${contextId}`
  watchUntilIdle(
    key,
    () => useMessageStore.getState().isLoading,
    (listener) => useMessageStore.subscribe(listener),
    () => {
      const messages = useMessageStore.getState()
      if (useNavigationStore.getState().isNavigating) return true
      if (useServerStore.getState().viewMode !== 'server' || useChannelStore.getState().currentChannelId !== contextId) {
        return true
      }
      if (messages.loadedForChannelId !== contextId || messages.hasNewer) return true
      if (messages.isLoading) return false
      void messages.revalidate(contextId)
      return true
    }
  )
}
