import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import type { Channel } from '@chat/shared'
import { Permission } from '@chat/shared'
import { ChannelNote } from './ChannelNote'
import { useAuthStore } from '@/stores/auth.store'
import { useMemberStore } from '@/stores/member.store'
import { useServerStore } from '@/stores/server.store'
import { useChannelPermissionsStore } from '@/stores/channel-permissions.store'

jest.mock('@/components/MarkdownContent', () => ({
  MarkdownContent: ({ content }: { content: string }) => <p>{content}</p>
}))
jest.mock('@/hooks/useMobile', () => ({ useIsMobile: () => false }))

const channel = {
  id: 'channel-1',
  serverId: 'server-1',
  name: 'general',
  type: 'text',
  position: 0,
  description: 'Meet at **8**',
  createdAt: ''
} as Channel

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'me', username: 'me' } } as never)
  useServerStore.setState({
    servers: [{ id: 'server-1', name: 'Test', iconUrl: null, ownerId: 'owner', createdAt: '', memberCount: 1 }],
    currentServerId: 'server-1'
  })
  useMemberStore.setState({
    members: [
      {
        userId: 'me',
        serverId: 'server-1',
        roleIds: [],
        joinedAt: '',
        roles: [{ id: 'r', name: 'member', permissions: '0', position: 0, serverId: 'server-1', isDefault: true, isAdmin: false, color: null, selfAssignable: false, createdAt: '' }],
        user: { id: 'me', username: 'me', displayName: null, avatarUrl: null, bio: null }
      }
    ]
  })
  useChannelPermissionsStore.setState({ permissionsMap: { 'channel-1': 0n } })
})

it('shows the note and hides editing from someone who cannot manage the channel', () => {
  render(<ChannelNote channel={channel} />)
  expect(screen.getByText('Meet at **8**')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'channelNoteEdit' })).not.toBeInTheDocument()
})

it('lets a channel manager edit the note', () => {
  useChannelPermissionsStore.setState({ permissionsMap: { 'channel-1': Permission.MANAGE_CHANNELS } })
  render(<ChannelNote channel={channel} />)
  expect(screen.getByRole('button', { name: 'channelNoteEdit' })).toBeInTheDocument()
})

it('shows no row when the channel has no note and the member cannot edit it', () => {
  const { container } = render(<ChannelNote channel={{ ...channel, description: null }} />)
  expect(container).toBeEmptyDOMElement()
})
