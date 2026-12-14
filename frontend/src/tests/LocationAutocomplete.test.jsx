import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LocationAutocomplete from '../components/trip/LocationAutocomplete'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { CHICAGO, CHICAGO_HEIGHTS, DETROIT, fakeSearch } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))

function Harness({ initial = { text: '', location: null }, onValue = () => {} }) {
  const [value, setValue] = useState(initial)
  return (
    <LocationAutocomplete
      label="Origin"
      value={value}
      onChange={(next) => {
        setValue(next)
        onValue(next)
      }}
    />
  )
}

function deferred() {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const input = () => screen.getByRole('combobox', { name: 'Origin' })

describe('LocationAutocomplete', () => {
  beforeEach(() => {
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('debounces typing into one request for the final text', async () => {
    vi.useFakeTimers()
    render(<Harness />)

    fireEvent.change(input(), { target: { value: 'Chi' } })
    fireEvent.change(input(), { target: { value: 'Chic' } })
    fireEvent.change(input(), { target: { value: 'Chica' } })
    act(() => vi.advanceTimersByTime(349))
    expect(searchLocations).not.toHaveBeenCalled()

    await act(async () => vi.advanceTimersByTime(1))
    expect(searchLocations).toHaveBeenCalledTimes(1)
    expect(searchLocations).toHaveBeenCalledWith('Chica', expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  it('does not search below the minimum length and says why', async () => {
    vi.useFakeTimers()
    render(<Harness />)
    fireEvent.focus(input())
    fireEvent.change(input(), { target: { value: 'Ch' } })
    await act(async () => vi.advanceTimersByTime(1000))

    expect(searchLocations).not.toHaveBeenCalled()
    expect(screen.getAllByText('Type at least 3 characters to search.').length).toBeGreaterThan(0)
  })

  it('shows suggestions and selects one with the mouse, storing its coordinates', async () => {
    const onValue = vi.fn()
    render(<Harness onValue={onValue} />)

    await userEvent.type(input(), 'Chic')
    const options = await screen.findAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      `${CHICAGO.label}City or town`,
      `${CHICAGO_HEIGHTS.label}City or town`,
    ])
    expect(input()).toHaveAttribute('aria-expanded', 'true')

    await userEvent.click(options[1])

    expect(onValue).toHaveBeenLastCalledWith({ text: CHICAGO_HEIGHTS.label, location: CHICAGO_HEIGHTS })
    expect(input()).toHaveValue(CHICAGO_HEIGHTS.label)
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('Location selected. Truck access is checked when routes are found.')).toBeInTheDocument()
  })

  it('supports keyboard navigation with arrows, Enter and Escape', async () => {
    const onValue = vi.fn()
    render(<Harness onValue={onValue} />)

    await userEvent.type(input(), 'Chic')
    await screen.findAllByRole('option')

    await userEvent.keyboard('{ArrowDown}')
    expect(input()).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0].id)
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('{Escape}')
    expect(screen.queryAllByRole('option')).toHaveLength(0)

    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onValue).toHaveBeenLastCalledWith({ text: CHICAGO.label, location: CHICAGO })
  })

  it('never submits the surrounding form with Enter while suggestions are open', async () => {
    const onSubmit = vi.fn((event) => event.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <Harness />
      </form>,
    )
    await userEvent.type(input(), 'Chic')
    await screen.findAllByRole('option')
    await userEvent.keyboard('{Enter}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('clears the stored coordinates as soon as the text is edited', async () => {
    const onValue = vi.fn()
    render(<Harness initial={{ text: CHICAGO.label, location: CHICAGO }} onValue={onValue} />)
    expect(screen.getByText('Location selected. Truck access is checked when routes are found.')).toBeInTheDocument()

    await userEvent.type(input(), 'x')

    expect(onValue).toHaveBeenLastCalledWith({ text: `${CHICAGO.label}x`, location: null })
    expect(screen.queryByText('Location selected. Truck access is checked when routes are found.')).not.toBeInTheDocument()
  })

  it('clears the field with the clear button', async () => {
    const onValue = vi.fn()
    render(<Harness initial={{ text: CHICAGO.label, location: CHICAGO }} onValue={onValue} />)
    await userEvent.click(screen.getByRole('button', { name: 'Clear origin' }))
    expect(onValue).toHaveBeenLastCalledWith({ text: '', location: null })
    expect(input()).toHaveValue('')
    expect(input()).toHaveFocus()
  })

  it('aborts the previous request and ignores its late response', async () => {
    const first = deferred()
    const second = deferred()
    vi.mocked(searchLocations).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    render(<Harness />)

    await userEvent.type(input(), 'Chic')
    await waitFor(() => expect(searchLocations).toHaveBeenCalledTimes(1))
    const firstSignal = vi.mocked(searchLocations).mock.calls[0][1].signal

    await userEvent.clear(input())
    await userEvent.type(input(), 'Detr')
    await waitFor(() => expect(searchLocations).toHaveBeenCalledTimes(2))
    expect(firstSignal.aborted).toBe(true)

    await act(async () => second.resolve([DETROIT]))
    await act(async () => first.resolve([CHICAGO]))

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([`${DETROIT.label}City or town`])
  })

  it('shows a no-results message', async () => {
    render(<Harness />)
    await userEvent.type(input(), 'Zzzz')
    expect(
      (await screen.findAllByText('No matching locations. Try a city, full address or postal code.')).length,
    ).toBeGreaterThan(0)
  })

  it('reports a failed search and can retry it', async () => {
    vi.mocked(searchLocations)
      .mockRejectedValueOnce(new ApiError('Too many requests.', { code: 'RATE_LIMITED', status: 429 }))
      .mockImplementation(fakeSearch)
    render(<Harness />)

    await userEvent.type(input(), 'Chic')
    expect((await screen.findAllByText('Too many searches. Wait a moment, then try again.')).length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findAllByRole('option')).toHaveLength(2)
  })
})
