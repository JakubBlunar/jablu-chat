jest.mock('@/lib/socket', () => ({ getSocket: jest.fn() }))
jest.mock('@/stores/member.store', () => {
  const { create } = jest.requireActual<typeof import('zustand')>('zustand')
  return { useMemberStore: create(() => ({ members: [] })) }
})
jest.mock('@/stores/server.store', () => {
  const { create } = jest.requireActual<typeof import('zustand')>('zustand')
  return { useServerStore: create(() => ({ currentServerId: null })) }
})
jest.mock('@/stores/message.store', () => ({
  useMessageStore: jest.requireActual<typeof import('zustand')>('zustand').create(() => ({ typingUsers: new Map() }))
}))

import { act, renderHook } from '@testing-library/react'
import { getSocket } from '@/lib/socket'
import { useMemberStore, type Member } from '@/stores/member.store'
import { useServerStore } from '@/stores/server.store'
import { useMessageStore } from '@/stores/message.store'
import { formatTyping, useTypingIndicators } from './useTypingIndicators'

const member: Member = {
  userId: 'alice',
  serverId: 's1',
  displayName: 'Local Alice',
  bio: null,
  user: { id: 'alice', username: 'alice', displayName: 'Global Alice', avatarUrl: null, bio: null },
  roleIds: [],
  joinedAt: ''
}

describe('useTypingIndicators', () => {
  beforeEach(() => {
    useMemberStore.setState({ members: [member] })
    useServerStore.setState({ currentServerId: 's1' })
    useMessageStore.setState({
      typingUsers: new Map([
        ['alice', { channelId: 'channel', username: 'alice', timeout: setTimeout(() => {}, 0) }],
        ['me', { channelId: 'channel', username: 'me', timeout: setTimeout(() => {}, 0) }],
        ['bob', { channelId: 'elsewhere', username: 'bob', timeout: setTimeout(() => {}, 0) }]
      ])
    })
  })

  it('shows the server name, excludes self and responds to profile changes', () => {
    const { result } = renderHook(() => useTypingIndicators(false, 'channel', 'me'))
    expect(result.current).toEqual(['Local Alice'])
    act(() => useMemberStore.setState({ members: [{ ...member, displayName: null }] }))
    expect(result.current).toEqual(['Global Alice'])
  })

  it('keeps a DM writer visible when another device on my account stops typing with the same display name', () => {
    type Event = { conversationId: string; userId: string; username?: string }
    const listeners = new Map<string, (event: Event) => void>()
    jest.mocked(getSocket).mockReturnValueOnce({
      on: (name: string, handler: (event: Event) => void) => listeners.set(name, handler),
      off: (name: string) => listeners.delete(name)
    } as unknown as ReturnType<typeof getSocket>)
    const { result } = renderHook(() => useTypingIndicators(true, 'dm', 'me'))
    const friend = { conversationId: 'dm', userId: 'friend', username: 'Alex' }
    const me = { ...friend, userId: 'me' }
    act(() => {
      listeners.get('dm:typing')!(friend)
      listeners.get('dm:typing')!(me)
      listeners.get('dm:typing-stop')!(me)
    })
    expect(result.current).toEqual(['Alex'])
    act(() => listeners.get('dm:typing-stop')!(friend))
    expect(result.current).toEqual([])
  })

  it('does not apply names from other servers or channel typing to DMs', () => {
    useServerStore.setState({ currentServerId: 's2' })
    const { result } = renderHook(() => useTypingIndicators(false, 'channel', 'me'))
    expect(result.current).toEqual(['alice'])
    const dm = renderHook(() => useTypingIndicators(true, 'dm', 'me'))
    expect(dm.result.current).toEqual([])
  })
})

describe('formatTyping', () => {
  it('returns empty string for no names', () => {
    expect(formatTyping([])).toBe('')
  })

  it('returns singular for one name', () => {
    expect(formatTyping(['Alice'])).toBe('Alice is typing…')
  })

  it('returns "and" for two names', () => {
    expect(formatTyping(['Alice', 'Bob'])).toBe('Alice and Bob are typing…')
  })

  it('returns "Several people" for three or more', () => {
    expect(formatTyping(['Alice', 'Bob', 'Charlie'])).toBe('Several people are typing…')
  })
})
