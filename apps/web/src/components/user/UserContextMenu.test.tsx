import '@testing-library/jest-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { UserContextMenu } from './UserContextMenu'
import { useIsMobile } from '@/hooks/useMobile'
import { api } from '@/lib/api'
import { useProfileCardStore } from '@/stores/profileCard.store'
import { useServerStore } from '@/stores/server.store'

jest.mock('@/hooks/useMobile', () => ({ useIsMobile: jest.fn(() => false) }))
jest.mock('@/lib/api', () => ({
  api: {
    getMutualServers: jest.fn(),
    getMutualFriends: jest.fn(),
    getFriendshipStatus: jest.fn(),
    sendFriendRequest: jest.fn(),
    createDm: jest.fn()
  }
}))
jest.mock('@/stores/auth.store', () => ({
  useAuthStore: (select: (state: { user: { id: string } }) => unknown) => select({ user: { id: 'self' } })
}))
jest.mock('@/lib/socket', () => ({ getSocket: () => null }))
jest.mock('@/lib/conversationNavigation', () => ({ openConversation: jest.fn() }))

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(useIsMobile).mockReturnValue(false)
  useProfileCardStore.setState({ cache: new Map(), inflight: new Map() })
  useServerStore.setState({ servers: [], currentServerId: null })
  jest.mocked(api.getMutualServers).mockResolvedValue({ servers: [] })
  jest.mocked(api.getMutualFriends).mockResolvedValue({ friends: [] })
  jest.mocked(api.getFriendshipStatus).mockResolvedValue({ status: 'none', friendshipId: null })
  jest.mocked(api.sendFriendRequest).mockResolvedValue({ ok: true, friendshipId: 'fs-1' })
})

function renderMenu(userId = 'other', serverId: string | null = 'server') {
  render(
    <UserContextMenu userId={userId} name="Bob" serverId={serverId}>
      <button type="button">Bob</button>
    </UserContextMenu>
  )
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Bob' }))
}

it('opens message and add-friend actions from a right-click', async () => {
  renderMenu()
  expect(screen.getByRole('menuitem', { name: 'dm.message' })).toBeInTheDocument()
  fireEvent.click(await screen.findByRole('menuitem', { name: 'friendship.addFriend' }))
  await waitFor(() => expect(api.sendFriendRequest).toHaveBeenCalledWith('other'))
})

it('offers edit server profile for the current user and skips the menu on mobile', () => {
  renderMenu('self', 'server')
  expect(screen.getByRole('menuitem', { name: 'editServerProfile' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: 'dm.message' })).not.toBeInTheDocument()

  cleanup()
  jest.mocked(useIsMobile).mockReturnValue(true)
  render(
    <UserContextMenu userId="other" name="Bob" serverId="server">
      <button type="button">Mobile Bob</button>
    </UserContextMenu>
  )
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Mobile Bob' }))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

it('leaves the trigger as a plain button when there is nothing to do', () => {
  render(
    <UserContextMenu userId="self" name="Me">
      <button type="button">Me</button>
    </UserContextMenu>
  )
  expect(screen.getByRole('button', { name: 'Me' })).not.toHaveAttribute('aria-haspopup')
})
