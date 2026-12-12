import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { ModalOverlay } from './ModalOverlay'
import { ModalHeader } from './ModalHeader'

jest.mock('@/hooks/useMobile', () => ({ useIsMobile: () => false }))

it('names the dialog from the header and closes from the header control', () => {
  const close = jest.fn()
  render(
    <ModalOverlay onClose={close}>
      <ModalHeader title="Share your screen" onClose={close} closeLabel="Close" />
    </ModalOverlay>
  )
  expect(screen.getByRole('dialog', { name: 'Share your screen' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(close).toHaveBeenCalledTimes(1)
})
