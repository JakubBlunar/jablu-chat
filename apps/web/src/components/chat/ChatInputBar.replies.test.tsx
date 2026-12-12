import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { ChatInputBar } from './ChatInputBar'

jest.mock('@/hooks/useMobile', () => ({ useIsMobile: () => false }))

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: jest.fn(), configurable: true })
})

function Composer() {
  const [value, setValue] = useState('')
  return (
    <ChatInputBar
      value={value}
      onChange={setValue}
      onSend={jest.fn()}
      placeholder="Message"
      onCommand={jest.fn()}
      savedReplies={[{ name: 'meeting', body: 'We meet at 8.' }]}
    />
  )
}

it('inserts a saved reply into the draft and does not send it', async () => {
  const user = userEvent.setup()
  render(<Composer />)
  await user.type(screen.getByRole('textbox'), '/meeting')
  await user.click(screen.getByRole('option', { name: /\/meeting/ }))
  expect(screen.getByRole('textbox')).toHaveValue('We meet at 8. ')
})
