import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Link } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import Button from '../components/common/Button'
import EmptyState from '../components/common/EmptyState'
import ErrorState from '../components/common/ErrorState'
import Input from '../components/common/Input'
import Select from '../components/common/Select'
import { getRiskLevel, RISK_LEVEL_ORDER } from '../constants/riskLevels'

describe('Button', () => {
  it('is a real button that defaults to type="button"', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)
    const button = screen.getByRole('button', { name: 'Save' })

    expect(button).toHaveAttribute('type', 'button')
    await userEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('is disabled and busy while loading, keeping its label', async () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        Find Best Route
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Find Best Route' })

    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    await userEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('can render as a router link', () => {
    render(
      <MemoryRouter>
        <Button as={Link} to="/plan" variant="outline">
          Plan
        </Button>
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Plan' })).toHaveAttribute('href', '/plan')
  })
})

describe('Input', () => {
  it('associates its label, hint and error', () => {
    render(<Input label="Load weight (lb)" hint="Cargo load, not gross vehicle weight" error="Must be non-negative." />)
    const input = screen.getByLabelText('Load weight (lb)')

    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Must be non-negative.')
  })

  it('shows the hint when there is no error and accepts typing', async () => {
    render(<Input label="Origin" hint="City or address" placeholder="Chicago, IL" />)
    const input = screen.getByLabelText('Origin')

    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).toHaveAccessibleDescription('City or address')
    await userEvent.type(input, 'Detroit')
    expect(input).toHaveValue('Detroit')
  })

  it('can be disabled', () => {
    render(<Input label="Origin" disabled />)
    expect(screen.getByLabelText('Origin')).toBeDisabled()
  })
})

describe('Select', () => {
  const options = [
    { value: '10', label: '10 mi' },
    { value: '25', label: '25 mi' },
    { value: '50', label: '50 mi' },
  ]

  it('is labelled, keeps the selected value and reports changes', async () => {
    const onChange = vi.fn()
    render(<Select label="Sampling interval" options={options} defaultValue="25" onChange={onChange} />)
    const select = screen.getByLabelText('Sampling interval')

    expect(select).toHaveValue('25')
    await userEvent.selectOptions(select, '50')
    expect(select).toHaveValue('50')
    expect(onChange).toHaveBeenCalled()
  })

  it('shows an error state', () => {
    render(<Select label="Sampling interval" options={options} error="Choose 10, 25 or 50 miles." />)
    const select = screen.getByLabelText('Sampling interval')

    expect(select).toHaveAttribute('aria-invalid', 'true')
    expect(select).toHaveAccessibleDescription('Choose 10, 25 or 50 miles.')
  })
})

describe('ErrorState and EmptyState', () => {
  it('announces the error, shows a reference and retries', async () => {
    const onRetry = vi.fn()
    render(<ErrorState title="Could not plan trip" message="Try again shortly." requestId="abc123" onRetry={onRetry} />)

    expect(screen.getByRole('alert')).toHaveTextContent('Could not plan trip')
    expect(screen.getByText('Reference: abc123')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('renders messages as text, never as HTML', () => {
    render(<ErrorState message={'<img src=x onerror="alert(1)">'} />)
    expect(screen.getByRole('alert').querySelector('img')).toBeNull()
  })

  it('omits the retry button without a handler', () => {
    render(<ErrorState title="Failed" />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('renders an empty state with its action', () => {
    render(<EmptyState title="No routes yet" description="Plan a trip to compare routes." action={<button>Plan</button>} />)

    expect(screen.getByRole('heading', { name: 'No routes yet' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Plan' })).toBeInTheDocument()
  })
})

describe('risk level display metadata', () => {
  it('covers the five assessment levels in order', () => {
    expect(RISK_LEVEL_ORDER.map((level) => getRiskLevel(level).label)).toEqual([
      'Low',
      'Moderate',
      'High',
      'Severe',
      'No Travel',
    ])
  })

  it('never shows an unrecognised or missing level as Low', () => {
    expect(getRiskLevel(undefined).label).toBe('Unavailable')
    expect(getRiskLevel('UNAVAILABLE').score).toBeNull()
    expect(getRiskLevel('EXTREME').score).toBeNull()
  })
})
