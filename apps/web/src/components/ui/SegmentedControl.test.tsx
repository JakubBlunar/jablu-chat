import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { SegmentedControl } from './SegmentedControl'

it('selects one option and reports that value', () => {
  function Example() {
    const [value, setValue] = useState<'720p' | '1080p'>('1080p')
    return (
      <SegmentedControl
        label="Resolution"
        value={value}
        onChange={setValue}
        options={[
          { value: '720p', label: '720p' },
          { value: '1080p', label: '1080p' },
        ]}
      />
    )
  }
  render(<Example />)
  const selected = screen.getByRole('radio', { name: '1080p' })
  expect(selected).toBeChecked()
  fireEvent.click(screen.getByRole('radio', { name: '720p' }))
  expect(screen.getByRole('radio', { name: '720p' })).toBeChecked()
  expect(selected).not.toBeChecked()
})
