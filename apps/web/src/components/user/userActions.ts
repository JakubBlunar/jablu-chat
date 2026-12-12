import type { FriendshipStatusResponse } from '@chat/shared'
import { api } from '@/lib/api'
import { openConversation } from '@/lib/conversationNavigation'
import { useDmStore } from '@/stores/dm.store'
import { useFriendStore } from '@/stores/friend.store'
import { useProfileCardStore } from '@/stores/profileCard.store'

export async function applyFriendshipChange(
  userId: string,
  status: FriendshipStatusResponse
): Promise<FriendshipStatusResponse | null> {
  const friends = useFriendStore.getState()
  let next: FriendshipStatusResponse | null = null

  if (status.status === 'none') {
    const res = await api.sendFriendRequest(userId)
    void friends.fetchPending()
    next = { status: 'pending_outgoing', friendshipId: res.friendshipId }
  } else if (status.status === 'pending_outgoing' && status.friendshipId) {
    await api.cancelFriendRequest(status.friendshipId)
    friends.removePending(status.friendshipId)
    next = { status: 'none', friendshipId: null }
  } else if (status.status === 'pending_incoming' && status.friendshipId) {
    await api.acceptFriendRequest(status.friendshipId)
    friends.removePending(status.friendshipId)
    next = { status: 'friends', friendshipId: status.friendshipId }
  } else if (status.status === 'friends' && status.friendshipId) {
    await api.removeFriend(status.friendshipId)
    friends.removeFriendByFriendshipId(status.friendshipId)
    next = { status: 'none', friendshipId: null }
  }

  if (next) useProfileCardStore.getState().patchFriendship(userId, next)
  return next
}

export async function openDirectMessage(userId: string) {
  const conv = await api.createDm(userId)
  useDmStore.getState().addOrUpdateConversation(conv)
  const { getSocket } = await import('@/lib/socket')
  const socket = getSocket()
  if (socket?.connected) socket.emit('dm:join', { conversationId: conv.id })
  await openConversation({
    target: { kind: 'dm', conversationId: conv.id },
    position: { kind: 'unread' },
    source: 'sidebar'
  })
}
