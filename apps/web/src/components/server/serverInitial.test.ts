import { serverInitial } from './serverInitial'

it('uses the first letter or digit and skips punctuation', () => {
  expect(serverInitial('[Seed] Test Server')).toBe('S')
  expect(serverInitial('  8-bit')).toBe('8')
  expect(serverInitial('???')).toBe('?')
  expect(serverInitial('')).toBe('?')
})
