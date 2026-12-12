import { clearStructureCache, getForumPage, putForumPage } from '@/lib/cache/structureCache'
import { useForumStore } from './forum.store'

jest.mock('@/lib/api', () => ({
  api: {
    get: jest.fn(),
    post: jest.fn()
  }
}))

jest.mock('./forumReply.store', () => ({
  useForumReplyStore: {
    getState: jest.fn().mockReturnValue({ clearMessages: jest.fn() })
  }
}))

import { api } from '@/lib/api'
import { useForumReplyStore } from './forumReply.store'
const mockGet = jest.mocked(api.get)
const mockPost = jest.mocked(api.post)
const mockClearMessages = jest.mocked(useForumReplyStore.getState().clearMessages)

function resetStore() {
  useForumStore.setState({
    posts: [],
    tags: [],
    sortOrder: 'latest_activity',
    activeTagIds: [],
    searchQuery: '',
    layout: 'list',
    currentPostId: null,
    isLoading: false,
    hasMore: false,
    nextCursor: null,
    channelId: null,
    listStale: false
  })
}

beforeEach(() => {
  resetStore()
  clearStructureCache(false)
  jest.clearAllMocks()
})

describe('forum.store', () => {
  describe('init', () => {
    it('resets state and fetches posts for new channelId', () => {
      mockGet.mockResolvedValue({ posts: [], hasMore: false })

      useForumStore.getState().init('ch-forum')

      const state = useForumStore.getState()
      expect(state.channelId).toBe('ch-forum')
      expect(state.isLoading).toBe(true)
      expect(mockGet).toHaveBeenCalled()
    })

    it('revalidates the same forum without dropping the page on screen', () => {
      const posts = [{ id: 'p1', channelId: 'ch-forum' }]
      putForumPage('ch-forum', posts as never, false, null, 'latest_activity')
      useForumStore.setState({
        channelId: 'ch-forum',
        posts: posts as never,
        sortOrder: 'latest_activity',
        answerFilter: 'all',
        activeTagIds: [],
        searchQuery: ''
      })
      mockGet.mockReturnValue(new Promise(() => {}))

      useForumStore.getState().init('ch-forum')

      expect(mockGet).toHaveBeenCalled()
      expect(useForumStore.getState().posts).toEqual(posts)
    })

    it('paints a cached default page before the list request finishes', () => {
      putForumPage('ch-forum', [{ id: 'cached', channelId: 'ch-forum' }] as never, false, null, 'latest_activity')
      mockGet.mockImplementation((url: string) =>
        String(url).includes('/posts') ? new Promise(() => {}) : Promise.resolve([])
      )

      useForumStore.getState().init('ch-forum')

      expect(useForumStore.getState().posts.map((post) => post.id)).toEqual(['cached'])
    })

    it('does not show the unfiltered cache when a filter is selected', () => {
      putForumPage('ch-forum', [{ id: 'cached', channelId: 'ch-forum' }] as never, true, null, 'latest_activity')
      useForumStore.setState({
        channelId: 'ch-forum',
        posts: [{ id: 'cached' }] as never,
        sortOrder: 'latest_activity',
        answerFilter: 'all',
        activeTagIds: [],
        searchQuery: ''
      })
      mockGet.mockReturnValue(new Promise(() => {}))

      useForumStore.getState().setAnswerFilter('open')

      expect(useForumStore.getState().posts).toEqual([])
    })

    it('uses default layout and sort order', () => {
      mockGet.mockResolvedValue({ posts: [], hasMore: false })

      useForumStore.getState().init('ch-forum', 'grid', 'newest')

      const state = useForumStore.getState()
      expect(state.layout).toBe('grid')
      expect(state.sortOrder).toBe('newest')
    })
  })

  describe('fetchPosts', () => {
    it('passes sort order as query param', async () => {
      useForumStore.setState({ channelId: 'ch1', sortOrder: 'newest' })
      mockGet.mockResolvedValue({ posts: [{ id: 'p1' }], hasMore: true })

      await useForumStore.getState().fetchPosts()

      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('sort=newest'))
    })

    it('passes tagId when exactly one tag is active', async () => {
      useForumStore.setState({ channelId: 'ch1', activeTagIds: ['t1'] })
      mockGet.mockResolvedValue({ posts: [], hasMore: false })

      await useForumStore.getState().fetchPosts()

      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('tagId=t1'))
    })

    it('sends all selected tags and the search term before pagination', async () => {
      useForumStore.setState({ channelId: 'ch1', activeTagIds: ['t1', 't2'], searchQuery: 'old post' })
      mockGet.mockResolvedValue({ posts: [], hasMore: false })

      await useForumStore.getState().fetchPosts()

      const url = new URL(mockGet.mock.calls[0][0], 'https://test.local')
      expect(url.searchParams.get('tagIds')).toBe('t1,t2')
      expect(url.searchParams.get('q')).toBe('old post')
    })

    it('clears the stale mark after a clean page and keeps it when a post arrives mid-fetch', async () => {
      useForumStore.setState({ channelId: 'ch1', listStale: true })
      let resolvePage: (value: unknown) => void = () => {}
      mockGet.mockReturnValue(new Promise((resolve) => { resolvePage = resolve }))
      const pending = useForumStore.getState().fetchPosts()
      useForumStore.getState().addPost({ id: 'live', title: 'Live', tags: [], author: { username: 'a' } } as never)
      resolvePage({ posts: [{ id: 'p1' }], hasMore: false })
      await pending
      expect(useForumStore.getState().listStale).toBe(true)

      mockGet.mockResolvedValue({ posts: [{ id: 'p1' }], hasMore: false })
      await useForumStore.getState().fetchPosts()
      expect(useForumStore.getState().listStale).toBe(false)
    })

    it('resets isLoading on error', async () => {
      useForumStore.setState({ channelId: 'ch1' })
      mockGet.mockRejectedValue(new Error('fail'))

      await useForumStore.getState().fetchPosts()

      expect(useForumStore.getState().isLoading).toBe(false)
    })
  })

  describe('fetchMore', () => {
    it('uses the stable server cursor and replaces the list when a snapshot is invalidated', async () => {
      useForumStore.setState({ channelId: 'ch1', posts: [{ id: 'old' }] as any, nextCursor: 'opaque-snapshot' })
      mockGet
        .mockRejectedValueOnce({ status: 409 })
        .mockResolvedValueOnce({ posts: [{ id: 'fresh' }], hasMore: true, nextCursor: 'new-snapshot' })
      await useForumStore.getState().fetchMore()
      expect(mockGet).toHaveBeenNthCalledWith(1, expect.stringContaining('cursor=opaque-snapshot'))
      expect(useForumStore.getState().posts.map((p) => p.id)).toEqual(['fresh'])
      expect(useForumStore.getState().nextCursor).toBe('new-snapshot')
    })
    it('uses last post id as cursor', async () => {
      useForumStore.setState({
        channelId: 'ch1',
        posts: [{ id: 'p1' }, { id: 'p2' }] as any
      })
      mockGet.mockResolvedValue({ posts: [{ id: 'p3' }], hasMore: false })

      await useForumStore.getState().fetchMore()

      expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('cursor=p2'))
    })

    it('appends new posts', async () => {
      useForumStore.setState({
        channelId: 'ch1',
        posts: [{ id: 'p1' }] as any
      })
      mockGet.mockResolvedValue({ posts: [{ id: 'p2' }], hasMore: false })

      await useForumStore.getState().fetchMore()

      expect(useForumStore.getState().posts).toHaveLength(2)
    })

    it('does not fetch when already loading', async () => {
      useForumStore.setState({ channelId: 'ch1', isLoading: true, posts: [{ id: 'p1' }] as any })

      await useForumStore.getState().fetchMore()

      expect(mockGet).not.toHaveBeenCalled()
    })
  })

  describe('createPost', () => {
    it('adds the created post to the list', async () => {
      useForumStore.setState({ posts: [] })
      mockPost.mockResolvedValue({ id: 'new-post', title: 'Hello' })

      const post = await useForumStore.getState().createPost('ch1', 'Hello', 'content')

      expect(post.id).toBe('new-post')
      expect(useForumStore.getState().posts[0].id).toBe('new-post')
    })

    it('deduplicates if post already exists', async () => {
      useForumStore.setState({ posts: [{ id: 'new-post', title: 'Hello' }] as any })
      mockPost.mockResolvedValue({ id: 'new-post', title: 'Hello' })

      await useForumStore.getState().createPost('ch1', 'Hello', 'content')

      expect(useForumStore.getState().posts).toHaveLength(1)
    })
  })

  describe('openPost / closePost', () => {
    it('sets currentPostId and clears reply messages', () => {
      useForumStore.getState().openPost('p1')

      expect(useForumStore.getState().currentPostId).toBe('p1')
      expect(mockClearMessages).toHaveBeenCalled()
    })

    it('does not clear messages when opening same post', () => {
      useForumStore.setState({ currentPostId: 'p1' })

      useForumStore.getState().openPost('p1')

      expect(mockClearMessages).not.toHaveBeenCalled()
    })

    it('closes post and clears forum reply state', () => {
      useForumStore.setState({ currentPostId: 'p1' })

      useForumStore.getState().closePost()

      expect(useForumStore.getState().currentPostId).toBeNull()
      expect(mockClearMessages).toHaveBeenCalled()
    })
  })

  describe('cached page', () => {
    it('keeps a socket update on the cached copy', () => {
      putForumPage('ch-forum', [{ id: 'p1', channelId: 'ch-forum', title: 'Old', replyCount: 0 }] as never, false, null, 'latest_activity')

      useForumStore.getState().updatePost({ id: 'p1', channelId: 'ch-forum', title: 'New' } as never)
      useForumStore.getState().addPost({ id: 'p2', channelId: 'ch-forum', title: 'Live' } as never)
      useForumStore.getState().updateReplyCount('p1', 3)
      useForumStore.getState().removePost('p2')

      const posts = getForumPage('ch-forum')?.posts ?? []
      expect(posts.map((post) => post.id)).toEqual(['p1'])
      expect(posts[0]).toMatchObject({ title: 'New', replyCount: 3 })
    })
  })

  describe('addPost', () => {
    it('adds post to the front', () => {
      useForumStore.setState({ posts: [{ id: 'p1' }] as any })

      useForumStore.getState().addPost({ id: 'p2' } as any)

      expect(useForumStore.getState().posts[0].id).toBe('p2')
    })

    it('does not add duplicate', () => {
      useForumStore.setState({ posts: [{ id: 'p1' }] as any })

      useForumStore.getState().addPost({ id: 'p1' } as any)

      expect(useForumStore.getState().posts).toHaveLength(1)
    })
  })

  describe('removePost', () => {
    it('removes the post', () => {
      useForumStore.setState({ posts: [{ id: 'p1' }, { id: 'p2' }] as any })

      useForumStore.getState().removePost('p1')

      expect(useForumStore.getState().posts).toHaveLength(1)
      expect(useForumStore.getState().posts[0].id).toBe('p2')
    })

    it('clears currentPostId when removing the active post', () => {
      useForumStore.setState({ posts: [{ id: 'p1' }] as any, currentPostId: 'p1' })

      useForumStore.getState().removePost('p1')

      expect(useForumStore.getState().currentPostId).toBeNull()
    })
  })

  describe('updateReplyCount', () => {
    it('updates reply count without changing lastActivityAt when omitted', () => {
      const lastActivityAt = '2025-01-01T00:00:00.000Z'
      useForumStore.setState({
        posts: [{ id: 'p1', replyCount: 0, lastActivityAt } as any]
      })

      useForumStore.getState().updateReplyCount('p1', 7)

      const p = useForumStore.getState().posts[0] as { replyCount: number; lastActivityAt: string }
      expect(p.replyCount).toBe(7)
      expect(p.lastActivityAt).toBe(lastActivityAt)
    })

    it('updates lastActivityAt when a server timestamp is provided', () => {
      useForumStore.setState({
        posts: [{ id: 'p1', replyCount: 0, lastActivityAt: '2025-01-01T00:00:00.000Z' } as any]
      })

      useForumStore.getState().updateReplyCount('p1', 2, '2026-04-10T15:00:00.000Z')

      const p = useForumStore.getState().posts[0] as { replyCount: number; lastActivityAt: string }
      expect(p.replyCount).toBe(2)
      expect(p.lastActivityAt).toBe('2026-04-10T15:00:00.000Z')
    })
  })

  describe('toggleTag', () => {
    it('adds and removes tag from active list', () => {
      mockGet.mockResolvedValue({ posts: [], hasMore: false })

      useForumStore.setState({ channelId: 'ch1', activeTagIds: [] })
      useForumStore.getState().toggleTag('t1')
      expect(useForumStore.getState().activeTagIds).toContain('t1')

      useForumStore.getState().toggleTag('t1')
      expect(useForumStore.getState().activeTagIds).not.toContain('t1')
    })
  })
})

it('discards an old page during the debounce for a new query', async () => {
  jest.useFakeTimers()
  try {
    useForumStore.setState({ channelId: 'forum' })
    let release!: (page: unknown) => void
    mockGet.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const stale = useForumStore.getState().fetchPosts()
    useForumStore.getState().setSearchQuery('new')
    release({ posts: [{ id: 'old' }], hasMore: false })
    await stale
    expect(useForumStore.getState().posts).toEqual([])
    mockGet.mockResolvedValueOnce({ posts: [{ id: 'new' }], hasMore: false })
    await jest.advanceTimersByTimeAsync(250)
    expect(useForumStore.getState().posts.map((p) => p.id)).toEqual(['new'])
  } finally {
    jest.useRealTimers()
  }
})
