jest.mock('@/lib/socket', () => ({ getSocket: jest.fn() }))

import { catchUpOpenHistory } from './openHistoryCatchup'
import { useChannelStore } from '@/stores/channel.store'
import { useDmStore } from '@/stores/dm.store'
import { useMessageStore } from '@/stores/message.store'
import { useNavigationStore } from '@/stores/navigation.store'
import { useServerStore } from '@/stores/server.store'

const dmRevalidate = jest.fn().mockResolvedValue(undefined)
const channelRevalidate = jest.fn().mockResolvedValue(undefined)

beforeEach(() => {
  jest.clearAllMocks()
  useNavigationStore.setState({ isNavigating: false })
  useServerStore.setState({ viewMode: 'dm' })
  useChannelStore.setState({ currentChannelId: 'channel' })
  useDmStore.setState({
    currentConversationId: 'open',
    loadedForConvId: 'open',
    isLoading: false,
    hasNewer: false,
    revalidate: dmRevalidate
  })
  useMessageStore.setState({
    loadedForChannelId: 'channel',
    isLoading: false,
    hasNewer: false,
    revalidate: channelRevalidate
  })
})

it('waits for an in-flight DM history load before revalidating the open conversation', () => {
  useDmStore.setState({ isLoading: true })
  catchUpOpenHistory('dm', 'open')
  expect(dmRevalidate).not.toHaveBeenCalled()
  useDmStore.setState({ isLoading: false })
  expect(dmRevalidate).toHaveBeenCalledWith('open')
})

it('does not revalidate a DM the user is no longer viewing', () => {
  catchUpOpenHistory('dm', 'other')
  expect(dmRevalidate).not.toHaveBeenCalled()
})

it('does not revalidate while a conversation navigation is in flight', () => {
  useNavigationStore.setState({ isNavigating: true })
  catchUpOpenHistory('dm', 'open')
  expect(dmRevalidate).not.toHaveBeenCalled()
})

it('waits for an in-flight channel history load before revalidating the open channel', () => {
  useServerStore.setState({ viewMode: 'server' })
  useMessageStore.setState({ isLoading: true })
  catchUpOpenHistory('channel', 'channel')
  expect(channelRevalidate).not.toHaveBeenCalled()
  useMessageStore.setState({ isLoading: false })
  expect(channelRevalidate).toHaveBeenCalledWith('channel')
})
