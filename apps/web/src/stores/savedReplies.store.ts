import { create } from 'zustand'
import { api } from '@/lib/api'

export type SavedReply = { id: string; name: string; body: string }

export const EMPTY_SAVED_REPLIES: SavedReply[] = []

let loadRequest = 0

type SavedReplyState = {
  serverId: string | null
  replies: SavedReply[]
  load: (serverId: string) => Promise<void>
  setReplies: (serverId: string, replies: SavedReply[]) => void
}

export const useSavedRepliesStore = create<SavedReplyState>((set) => ({
  serverId: null,
  replies: [],
  load: async (serverId) => {
    const request = ++loadRequest
    try {
      const replies = await api.listSavedReplies(serverId)
      if (request !== loadRequest) return
      set({ serverId, replies })
    } catch {
      if (request !== loadRequest) return
      set({ serverId, replies: [] })
    }
  },
  setReplies: (serverId, replies) => set({ serverId, replies })
}))
