import { useNavigationStore } from '@/stores/navigation.store'
import { act, renderHook } from '@testing-library/react'
import { useChannelSocketSync } from './useChannelSocketSync'
import { getSocket } from '@/lib/socket'
import { useChannelStore } from '@/stores/channel.store'
import { useServerStore } from '@/stores/server.store'
import { useMessageStore } from '@/stores/message.store'
import { useDmStore } from '@/stores/dm.store'
import { useForumStore } from '@/stores/forum.store'
import { useThreadStore } from '@/stores/thread.store'
import { useForumReplyStore } from '@/stores/forumReply.store'

jest.mock('@/lib/socket', () => ({ getSocket: jest.fn() }))
const socket = { emit: jest.fn(), on: jest.fn(), off: jest.fn() }
const refresh = jest.fn().mockResolvedValue(undefined)
beforeEach(() => {
  jest.clearAllMocks()
  useNavigationStore.setState({ isNavigating: false })
  jest.mocked(getSocket).mockReturnValue(socket as never)
  useServerStore.setState({ viewMode: 'server' })
  useChannelStore.setState({ currentChannelId: 'first' })
  useMessageStore.setState({ isLoading: false, loadedForChannelId: 'first', revalidate: refresh })
  useDmStore.setState({ currentConversationId: null, isLoading: false })
  useForumStore.setState({ channelId: null, isLoading: false })
  useThreadStore.setState({ isOpen: false, isLoading: false })
  useForumReplyStore.setState({ channelId: null, isLoading: false })
})
function ack(channelId: string) {
  return socket.emit.mock.calls.find(
    (call) => call[0] === 'channel:watch' && call[1].channelId === channelId
  )![2] as (result: { ok: boolean; error?: string }) => void
}

it('refreshes after the watch ack and after an earlier prefetch has finished', () => {
  useMessageStore.setState({ isLoading: true })
  const hook = renderHook(() => useChannelSocketSync(true))
  act(() => ack('first')({ ok: true }))
  expect(refresh).not.toHaveBeenCalled()
  act(() => useMessageStore.setState({ isLoading: false }))
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(refresh).toHaveBeenCalledWith('first')
  hook.unmount()
})

it('ignores old acknowledgements after switching and restores subscriptions after reconnect', () => {
  const hook = renderHook(({ connected }) => useChannelSocketSync(connected), { initialProps: { connected: true } })
  const oldAck = ack('first')
  act(() => {
    useChannelStore.setState({ currentChannelId: 'second' })
    useMessageStore.setState({ loadedForChannelId: 'second' })
  })
  act(() => oldAck({ ok: true }))
  expect(refresh).not.toHaveBeenCalled()
  act(() => ack('second')({ ok: true }))
  expect(refresh).toHaveBeenCalledWith('second')
  hook.rerender({ connected: false })
  socket.emit.mockClear()
  hook.rerender({ connected: true })
  expect(socket.emit).toHaveBeenCalledWith('channel:watch', { channelId: 'second' }, expect.any(Function))
  hook.unmount()
})

it('defers watch refresh through the entire navigation, including thread loading', () => {
  const threadRefresh = jest.fn().mockResolvedValue(undefined)
  useNavigationStore.setState({ isNavigating: true })
  useThreadStore.setState({
    isOpen: true,
    channelId: 'first',
    loadedForParentId: 'parent',
    parentMessage: { id: 'parent' } as never,
    hasNewer: false,
    isLoading: true,
    fetchMessages: threadRefresh
  })
  const hook = renderHook(() => useChannelSocketSync(true))
  act(() => ack('first')({ ok: true }))
  act(() => useThreadStore.setState({ isLoading: false }))
  expect(refresh).not.toHaveBeenCalled()
  expect(threadRefresh).not.toHaveBeenCalled()
  act(() => useNavigationStore.setState({ isNavigating: false }))
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(threadRefresh).toHaveBeenCalledTimes(1)
  hook.unmount()
})
it('does not refetch a forum list that just loaded', () => {
  const fetchPosts = jest.fn()
  useForumStore.setState({ channelId: 'first', isLoading: false, listStale: false, fetchPosts })
  const hook = renderHook(() => useChannelSocketSync(true))
  act(() => ack('first')({ ok: true }))
  expect(fetchPosts).not.toHaveBeenCalled()
  hook.unmount()
})

it('refetches a stale forum list after the watch acknowledgement', () => {
  const fetchPosts = jest.fn()
  useForumStore.setState({ channelId: 'first', isLoading: false, listStale: true, fetchPosts })
  const hook = renderHook(() => useChannelSocketSync(true))
  act(() => ack('first')({ ok: true }))
  expect(fetchPosts).toHaveBeenCalledTimes(1)
  hook.unmount()
})

it('retries a watch that failed while rooms were still enrolling', () => {
  jest.useFakeTimers()
  const hook = renderHook(() => useChannelSocketSync(true))
  act(() => ack('first')({ ok: false }))
  expect(refresh).not.toHaveBeenCalled()
  act(() => {
    jest.advanceTimersByTime(40)
  })
  const retry = socket.emit.mock.calls.filter((call) => call[0] === 'channel:watch' && call[1].channelId === 'first')
  expect(retry.length).toBeGreaterThanOrEqual(2)
  act(() => (retry.at(-1)![2] as (result: { ok: boolean }) => void)({ ok: true }))
  expect(refresh).toHaveBeenCalledWith('first')
  hook.unmount()
  jest.useRealTimers()
})

it('does not retry a watch rejected for permission', () => {
  jest.useFakeTimers()
  const hook = renderHook(() => useChannelSocketSync(true))
  act(() => ack('first')({ ok: false, error: 'denied' }))
  act(() => {
    jest.advanceTimersByTime(1000)
  })
  expect(socket.emit.mock.calls.filter((call) => call[0] === 'channel:watch' && call[1].channelId === 'first')).toHaveLength(1)
  expect(refresh).not.toHaveBeenCalled()
  hook.unmount()
  jest.useRealTimers()
})

it('never refreshes an unprepared reply window or an obsolete committed selection', () => {
  const replies = jest.fn().mockResolvedValue(undefined)
  useThreadStore.setState({
    isOpen: true,
    channelId: 'first',
    parentMessage: { id: 'parent' } as never,
    loadedForParentId: null,
    hasNewer: false,
    fetchMessages: replies
  })
  const hook = renderHook(() => useChannelSocketSync(true))
  act(() => ack('first')({ ok: true }))
  expect(replies).not.toHaveBeenCalled()
  hook.unmount()
})
