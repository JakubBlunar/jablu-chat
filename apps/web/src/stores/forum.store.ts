import type { ForumPost, ForumTag, ForumLayout, ForumSortOrder } from '@chat/shared'
import { create } from 'zustand'
import { api } from '@/lib/api'
import { useForumReplyStore } from './forumReply.store'

interface ForumState {
  posts: ForumPost[]
  tags: ForumTag[]
  sortOrder: ForumSortOrder
  answerFilter: 'all' | 'open' | 'answered'
  activeTagIds: string[]
  searchQuery: string
  listError: boolean
  layout: ForumLayout
  currentPostId: string | null
  isLoading: boolean
  hasMore: boolean
  nextCursor: string | null
  channelId: string | null
  /** True after a disconnect, or when a post arrived while the list request was in flight. */
  listStale: boolean

  init: (channelId: string, defaultLayout?: ForumLayout, defaultSortOrder?: ForumSortOrder) => void
  markListStale: () => void
  fetchPosts: () => Promise<void>
  fetchMore: () => Promise<void>
  fetchTags: (channelId: string) => Promise<void>
  createPost: (
    channelId: string,
    title: string,
    content?: string,
    tagIds?: string[],
    attachmentIds?: string[]
  ) => Promise<ForumPost>
  setSortOrder: (sort: ForumSortOrder) => void
  setAnswerFilter: (filter: 'all' | 'open' | 'answered') => void
  setLayout: (layout: ForumLayout) => void
  toggleTag: (tagId: string) => void
  clearTagFilters: () => void
  setSearchQuery: (query: string) => void
  openPost: (postId: string) => void
  closePost: () => void
  addPost: (post: ForumPost) => void
  updatePost: (post: ForumPost) => void
  /** Sync reply count from loaded thread or socket. Pass `lastActivityAt` only when known (e.g. `lastThreadReply.createdAt`). */
  updateReplyCount: (postId: string, replyCount: number, lastActivityAt?: string) => void
  removePost: (postId: string) => void
  reset: () => void
}

let pageRequest = 0
let queryTimer: ReturnType<typeof setTimeout> | undefined
let listDirty = false
let listInvalidated = false

function matchesPost(post: ForumPost, state: ForumState) {
  const query = state.searchQuery.toLowerCase().trim()
  return (
    (state.answerFilter === 'all' ||
      (state.answerFilter === 'open' ? !post.answerMessageId : !!post.answerMessageId)) &&
    state.activeTagIds.every((id) => post.tags?.some((tag) => tag.id === id)) &&
    (!query || [post.title, post.content, post.author?.username].some((text) => text?.toLowerCase().includes(query)))
  )
}

function postParams(sort: ForumSortOrder, tags: string[], query: string, answered: 'all' | 'open' | 'answered') {
  const params = new URLSearchParams({ sort })
  if (answered !== 'all') params.set('answered', answered)
  if (tags.length === 1) params.set('tagId', tags[0])
  if (tags.length > 1) params.set('tagIds', tags.join(','))
  if (query.trim()) params.set('q', query.trim())
  return params
}

export const useForumStore = create<ForumState>((set, get) => ({
  posts: [],
  tags: [],
  sortOrder: 'latest_activity',
  answerFilter: 'all',
  activeTagIds: [],
  searchQuery: '',
  listError: false,
  layout: 'list',
  currentPostId: null,
  isLoading: false,
  hasMore: false,
  nextCursor: null,
  channelId: null,
  listStale: false,

  init: (channelId, defaultLayout, defaultSortOrder) => {
    const prev = get()
    if (prev.channelId === channelId) return
    clearTimeout(queryTimer)
    set({
      channelId,
      posts: [],
      tags: [],
      sortOrder: defaultSortOrder ?? 'latest_activity',
      answerFilter: 'all',
      activeTagIds: [],
      searchQuery: '',
      listError: false,
      layout: defaultLayout ?? 'list',
      currentPostId: null,
      isLoading: true,
      hasMore: false,
      nextCursor: null
    })
    get().fetchTags(channelId)
    get().fetchPosts()
  },

  markListStale: () => {
    listInvalidated = true
    set({ listStale: true })
  },

  fetchPosts: async () => {
    const { channelId, sortOrder, activeTagIds, answerFilter } = get()
    if (!channelId) return
    const request = ++pageRequest
    clearTimeout(queryTimer)
    listDirty = false
    listInvalidated = false
    set({ isLoading: true, listError: false, posts: [], hasMore: false, nextCursor: null })
    try {
      const params = postParams(sortOrder, activeTagIds, get().searchQuery, answerFilter)
      params.set('limit', '25')
      const result = await api.get<{ posts: ForumPost[]; hasMore: boolean; nextCursor?: string | null }>(
        `/api/channels/${channelId}/posts?${params}`
      )
      if (
        request !== pageRequest ||
        get().channelId !== channelId ||
        get().sortOrder !== sortOrder ||
        get().answerFilter !== answerFilter ||
        get().activeTagIds !== activeTagIds
      )
        return
      const stale = listDirty || listInvalidated
      listDirty = false
      listInvalidated = false
      set({
        posts: result.posts,
        hasMore: result.hasMore,
        nextCursor: result.nextCursor ?? null,
        isLoading: false,
        listStale: stale
      })
    } catch {
      if (request !== pageRequest) return
      set({ isLoading: false, listError: true, listStale: true })
    }
  },

  fetchMore: async () => {
    const { channelId, posts, isLoading, sortOrder, activeTagIds, answerFilter } = get()
    if (!channelId || isLoading || posts.length === 0) return
    const request = ++pageRequest
    set({ isLoading: true, listError: false })
    const cursor = get().nextCursor ?? posts[posts.length - 1].id
    try {
      const params = postParams(sortOrder, activeTagIds, get().searchQuery, answerFilter)
      params.set('cursor', cursor)
      params.set('limit', '25')
      const result = await api.get<{ posts: ForumPost[]; hasMore: boolean; nextCursor?: string | null }>(
        `/api/channels/${channelId}/posts?${params}`
      )
      if (
        request !== pageRequest ||
        get().channelId !== channelId ||
        get().sortOrder !== sortOrder ||
        get().answerFilter !== answerFilter ||
        get().activeTagIds !== activeTagIds
      )
        return
      set((s) => ({
        posts: [...s.posts, ...result.posts.filter((post) => !s.posts.some((existing) => existing.id === post.id))],
        hasMore: result.hasMore,
        nextCursor: result.nextCursor ?? null,
        isLoading: false
      }))
    } catch (error) {
      if (
        request !== pageRequest ||
        get().channelId !== channelId ||
        get().sortOrder !== sortOrder ||
        get().answerFilter !== answerFilter ||
        get().activeTagIds !== activeTagIds
      )
        return
      set({ isLoading: false, listError: true })
      if ((error as { status?: number }).status === 409) await get().fetchPosts()
    }
  },

  fetchTags: async (channelId) => {
    try {
      const tags = await api.get<ForumTag[]>(`/api/channels/${channelId}/tags`)
      if (get().channelId === channelId) set({ tags })
    } catch {
      /* ignore */
    }
  },

  createPost: async (channelId, title, content, tagIds, attachmentIds) => {
    const post = await api.post<ForumPost>(`/api/channels/${channelId}/posts`, {
      title,
      content,
      tagIds,
      attachmentIds
    })
    set((s) => {
      if (!matchesPost(post, s) || s.posts.some((p) => p.id === post.id)) return s
      return { posts: [post, ...s.posts] }
    })
    return post
  },

  setSortOrder: (sort) => {
    set({ sortOrder: sort })
    get().fetchPosts()
  },

  setAnswerFilter: (filter) => {
    set({ answerFilter: filter })
    get().fetchPosts()
  },

  setLayout: (layout) => set({ layout }),

  toggleTag: (tagId) => {
    set((s) => {
      const active = s.activeTagIds.includes(tagId)
        ? s.activeTagIds.filter((id) => id !== tagId)
        : [...s.activeTagIds, tagId]
      return { activeTagIds: active }
    })
    get().fetchPosts()
  },

  clearTagFilters: () => {
    set({ activeTagIds: [] })
    get().fetchPosts()
  },

  setSearchQuery: (query) => {
    clearTimeout(queryTimer)
    ++pageRequest
    set({ searchQuery: query, isLoading: true, posts: [], hasMore: false, nextCursor: null, listError: false })
    queryTimer = setTimeout(() => void get().fetchPosts(), 250)
  },

  openPost: (postId) => {
    const { currentPostId } = get()
    if (currentPostId !== postId) {
      useForumReplyStore.getState().clearMessages()
    }
    set({ currentPostId: postId })
  },

  closePost: () => {
    useForumReplyStore.getState().clearMessages()
    set({ currentPostId: null })
  },

  addPost: (post) => {
    listDirty = true
    set((s) => {
      if (!matchesPost(post, s) || s.posts.some((p) => p.id === post.id)) return s
      return { posts: [post, ...s.posts] }
    })
  },

  updatePost: (post) => {
    listDirty = true
    set((s) => ({
      posts: s.posts.flatMap((p) => (p.id !== post.id ? [p] : matchesPost(post, s) ? [post] : []))
    }))
  },

  updateReplyCount: (postId, replyCount, lastActivityAt) => {
    set((s) => ({
      posts: s.posts.map((p) =>
        p.id === postId ? { ...p, replyCount, ...(lastActivityAt !== undefined ? { lastActivityAt } : {}) } : p
      )
    }))
  },

  removePost: (postId) => {
    listDirty = true
    set((s) => ({
      posts: s.posts.filter((p) => p.id !== postId),
      currentPostId: s.currentPostId === postId ? null : s.currentPostId
    }))
  },

  reset: () => {
    clearTimeout(queryTimer)
    pageRequest++
    set({
      posts: [],
      tags: [],
      sortOrder: 'latest_activity',
      answerFilter: 'all',
      activeTagIds: [],
      searchQuery: '',
      listError: false,
      layout: 'list',
      currentPostId: null,
      isLoading: false,
      hasMore: false,
      nextCursor: null,
      channelId: null
    })
  }
}))
