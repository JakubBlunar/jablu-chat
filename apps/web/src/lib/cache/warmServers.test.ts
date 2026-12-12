import { clearCache, peekContext, channelKey } from './messageCache'
import { clearStructureCache, getChannels, putChannels } from './structureCache'
import { useAuthStore } from '@/stores/auth.store'
import { useChannelStore } from '@/stores/channel.store'
import { useMessageStore } from '@/stores/message.store'
import { useServerStore } from '@/stores/server.store'

jest.mock('@/lib/api', () => ({
  api: {
    get: jest.fn(),
    getAllChannelPermissions: jest.fn()
  }
}))

import { api } from '@/lib/api'
import { warmServer } from './warmServers'

const mockGet = jest.mocked(api.get)
const mockPermissions = jest.mocked(api.getAllChannelPermissions)

function channel(id: string, serverId: string, type: 'text' | 'forum' = 'text') {
  return { id, serverId, name: id, type, position: 0, createdAt: '', isArchived: false }
}

beforeEach(() => {
  clearCache(false)
  clearStructureCache(false)
  mockGet.mockReset()
  mockPermissions.mockReset()
  useAuthStore.setState({ user: { id: 'me' } as never })
  useServerStore.setState({ servers: [], currentServerId: 'srv-a' })
  useChannelStore.setState({ channels: [], currentChannelId: 'open', loadedServerId: 'srv-a' })
  useMessageStore.setState({
    messages: [{ id: 'visible' } as never],
    loadedForChannelId: 'open',
    isLoading: false,
    hasMore: false,
    hasNewer: false
  })
})

describe('warmServer', () => {
  it('keeps going when one server fails and does not replace the open channel', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path.includes('/srv-b/')) throw { status: 403 }
      if (path.includes('/channels/c-general/messages')) return { messages: [{ id: 'm1' }], hasMore: false }
      if (path.endsWith('/channels')) return [channel('c-general', 'srv-c')]
      return []
    })
    mockPermissions.mockImplementation(async (serverId: string) => {
      if (serverId === 'srv-b') throw { status: 403 }
      return { 'c-general': '4096' }
    })

    await Promise.all([warmServer('srv-b'), warmServer('srv-c')])

    expect(getChannels('srv-b')).toBeNull()
    expect(getChannels('srv-c')?.channels.map((item) => item.id)).toEqual(['c-general'])
    expect(peekContext(channelKey('c-general'))?.messages).toEqual([{ id: 'm1' }])
    expect(useMessageStore.getState().loadedForChannelId).toBe('open')
    expect(useMessageStore.getState().messages).toEqual([{ id: 'visible' }])
    expect(useChannelStore.getState().currentChannelId).toBe('open')
  })

  it('does not prefetch a forum', async () => {
    mockGet.mockImplementation(async (path: string) => (path.endsWith('/channels') ? [channel('ideas', 'srv-c', 'forum')] : []))
    mockPermissions.mockResolvedValue({ ideas: '4096' })

    await warmServer('srv-c')

    expect(mockGet.mock.calls.some(([path]) => String(path).includes('/messages'))).toBe(false)
  })

  it('drops a response that finished after a newer sidebar was stored', async () => {
    let release!: (channels: ReturnType<typeof channel>[]) => void
    mockGet.mockImplementation((path: string) => {
      if (String(path).endsWith('/channels')) return new Promise((resolve) => { release = resolve })
      return Promise.resolve([])
    })
    mockPermissions.mockResolvedValue({})
    const pending = warmServer('srv-c')
    putChannels('srv-c', [channel('fresh', 'srv-c')], [], Date.now() + 10_000)

    release([channel('stale', 'srv-c')])
    await pending

    expect(getChannels('srv-c')?.channels.map((item) => item.id)).toEqual(['fresh'])
  })
})
