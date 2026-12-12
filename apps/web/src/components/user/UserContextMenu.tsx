import type { HTMLAttributes, ReactElement } from 'react'
import { ContextMenu } from '@/components/ui/ContextMenu'
import { useIsMobile } from '@/hooks/useMobile'
import { useUserMenuItems } from '@/components/user/useUserMenuItems'

/** Right-click (and the keyboard menu key) on web and desktop. Mobile keeps the popup. */
export function UserContextMenu({
  userId,
  name,
  isBot = false,
  serverId = null,
  children
}: {
  userId: string | null | undefined
  name: string
  isBot?: boolean
  serverId?: string | null
  children: ReactElement<HTMLAttributes<HTMLElement>>
}) {
  const isMobile = useIsMobile()
  const menu = useUserMenuItems({ userId: userId ?? '', name, isBot, serverId })
  if (!userId || isMobile || menu.items.length === 0) return children
  return (
    <>
      <ContextMenu label={name} items={menu.items} onOpen={menu.preload}>
        {children}
      </ContextMenu>
      {menu.dialogs}
    </>
  )
}
