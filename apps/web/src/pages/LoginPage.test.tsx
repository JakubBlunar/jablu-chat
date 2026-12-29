import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { LoginPage } from './LoginPage'
import { ApiError } from '@/lib/api'
import { useAuthStore } from '@/stores/auth.store'
import type { ReactNode } from 'react'

jest.mock('@/components/layout/AuthLayout', () => ({
  AuthLayout: ({ children }: { children: ReactNode }) => children
}))

function Destination() {
  const location = useLocation()
  return <div data-testid="destination">{location.pathname}{location.search}</div>
}

it.each([
  ['/channels/s1/ch1?m=reply&thread=parent', '/channels/s1/ch1?m=reply&thread=parent'],
  ['https://other.test', '/']
])('returns authenticated users to a safe target: %s', (from, expected) => {
  useAuthStore.setState({ isAuthenticated: true, isLoading: false })
  render(
    <MemoryRouter initialEntries={[{ pathname: '/login', state: { from } }]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Destination />} />
      </Routes>
    </MemoryRouter>
  )
  expect(screen.getByTestId('destination').textContent).toBe(expected)
})

it('shows a localized outage message instead of a raw gateway error', async () => {
  const user = userEvent.setup()
  useAuthStore.setState({
    isAuthenticated: false,
    isLoading: false,
    login: jest.fn().mockRejectedValue(new ApiError('Service unavailable', 503, undefined))
  })
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
      </Routes>
    </MemoryRouter>
  )

  await user.type(screen.getByLabelText('email'), 'user@example.com')
  await user.type(screen.getByLabelText('password'), 'password1')
  await user.click(screen.getByRole('button', { name: 'logIn' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('serverUnavailable')
  expect(screen.queryByText(/Service unavailable|<html/i)).not.toBeInTheDocument()
})

it('localizes invalid credentials instead of showing the raw API message', async () => {
  const user = userEvent.setup()
  useAuthStore.setState({
    isAuthenticated: false,
    isLoading: false,
    login: jest.fn().mockRejectedValue(new ApiError('Invalid email or password', 401, undefined))
  })
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
      </Routes>
    </MemoryRouter>
  )

  await user.type(screen.getByLabelText('email'), 'user@example.com')
  await user.type(screen.getByLabelText('password'), 'password1')
  await user.click(screen.getByRole('button', { name: 'logIn' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('invalidCredentials')
  expect(screen.queryByText('Invalid email or password')).not.toBeInTheDocument()
})
