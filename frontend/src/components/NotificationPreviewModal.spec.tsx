import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import NotificationPreviewModal from './NotificationPreviewModal'
import type { PreviewVariable } from './NotificationPreviewModal'

const variables: PreviewVariable[] = [
  { name: 'firstName', value: 'Molly', type: 'text' },
  { name: 'isApproved', value: 'true', type: 'boolean' },
]

function renderModal(overrides: Partial<Parameters<typeof NotificationPreviewModal>[0]> = {}) {
  const onClose = vi.fn()
  render(
    <NotificationPreviewModal
      isOpen
      onClose={onClose}
      title="Batch Send Preview"
      variables={variables}
      variablesIntro="These values come from your CSV file."
      bodyText="Hello Molly"
      {...overrides}
    />,
  )
  return { onClose }
}

describe('NotificationPreviewModal', () => {
  it('announces loading independently of an overridden output', () => {
    renderModal({
      isLoading: true,
      statusMessage: 'Saving preview values...',
      bodyOverride: <p>Raw template</p>,
    })
    expect(screen.getByRole('status')).toHaveTextContent('Saving preview values...')
    expect(screen.getByRole('textbox', { name: 'firstName' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'isApproved' })).toBeInTheDocument()
  })

  it('announces rendering errors', () => {
    renderModal({ error: 'Rendering failed' })
    expect(screen.getByRole('alert')).toHaveTextContent('Rendering failed')
  })
  it('renders nothing while closed', () => {
    renderModal({ isOpen: false })

    expect(screen.queryByText('Batch Send Preview')).not.toBeInTheDocument()
  })

  it('shows the values the body was rendered from', () => {
    renderModal()

    expect(screen.getByLabelText('firstName')).toHaveValue('Molly')
  })

  it('locks the values when they came from somewhere else', () => {
    renderModal()

    // Read-only rather than disabled: the value still needs to be readable and selectable.
    expect(screen.getByLabelText('firstName')).toHaveAttribute('readonly')
  })

  // A single-choice toggle group announces as a radio group, which is what it is.
  it('shows a boolean as a True/False pair rather than a text value', () => {
    renderModal()

    expect(screen.getByRole('radio', { name: 'True' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'False' })).not.toBeChecked()
  })

  it('locks the True/False pair when the values came from somewhere else', () => {
    renderModal()

    expect(screen.getByRole('radio', { name: 'True' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'False' })).toBeDisabled()
  })

  it('reports the new state when a boolean is switched', async () => {
    const onVariableChange = vi.fn()
    renderModal({ isEditable: true, onVariableChange })

    await userEvent.click(screen.getByRole('radio', { name: 'False' }))

    expect(onVariableChange).toHaveBeenCalledWith('isApproved', 'false')
  })

  it('lets values be edited when the caller owns them', async () => {
    const onVariableChange = vi.fn()
    renderModal({ isEditable: true, onVariableChange })

    // Editable fields are required, and the design system folds "(required)" into the label.
    await userEvent.type(screen.getByLabelText(/^firstName/), '!')

    expect(onVariableChange).toHaveBeenCalledWith('firstName', 'Molly!')
  })

  it('does not require an optional text field', () => {
    renderModal({
      isEditable: true,
      variables: [
        { name: 'firstName', value: '', type: 'text' },
        { name: 'phone', value: '', type: 'text', isOptional: true },
      ],
    })

    expect(screen.getByRole('textbox', { name: /^firstName/ })).toBeRequired()
    expect(screen.getByRole('textbox', { name: 'phone' })).not.toBeRequired()
  })

  it('switches a section to a list with the switch beside its name, starting the value over', async () => {
    const onListModeChange = vi.fn()
    const onVariableChange = vi.fn()
    renderModal({
      isEditable: true,
      onListModeChange,
      onVariableChange,
      variables: [{ name: 'people', value: 'true', type: 'boolean', canBeList: true }],
    })

    expect(screen.getByRole('radiogroup', { name: 'people' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('switch', { name: 'people is a list' }))

    expect(onListModeChange).toHaveBeenCalledWith('people', true)
    // Two blank items: a new list starts with two inputs.
    expect(onVariableChange).toHaveBeenCalledWith('people', '\n')
  })

  it('keeps text when a text field is switched out of list mode', async () => {
    const onListModeChange = vi.fn()
    const onVariableChange = vi.fn()
    renderModal({
      isEditable: true,
      onListModeChange,
      onVariableChange,
      variables: [{ name: 'items', value: 'a', type: 'text', canBeList: true, isList: true }],
    })

    const toggle = screen.getByRole('switch', { name: 'items is a list' })
    expect(toggle).toBeChecked()
    await userEvent.click(toggle)

    expect(onListModeChange).toHaveBeenCalledWith('items', false)
    expect(onVariableChange).not.toHaveBeenCalled()
  })

  it('shows a numbered input per list item, editing one item per line', async () => {
    const onVariableChange = vi.fn()
    renderModal({
      isEditable: true,
      onVariableChange,
      variables: [
        { name: 'staff', value: 'Ann\n', type: 'list' },
        { name: 'tags', value: 'x', type: 'list' },
      ],
    })

    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'staff item 1' })).toHaveValue('Ann')
    // A single item is a single input.
    expect(screen.queryByRole('textbox', { name: 'tags item 2' })).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'staff item 2' }), 'B')

    expect(onVariableChange).toHaveBeenLastCalledWith('staff', 'Ann\nB')
  })

  it('labels a list with a count of its items', () => {
    renderModal({
      isEditable: true,
      variables: [{ name: 'staff', value: 'Ann\nBo\nCy', type: 'list' }],
    })

    // The design system folds "(required)" into the label.
    expect(screen.getByRole('textbox', { name: 'staff(required)' })).toHaveValue('3')
  })

  it('adds a blank item, or drops the last, with the count stepper', async () => {
    const onVariableChange = vi.fn()
    renderModal({
      isEditable: true,
      onVariableChange,
      variables: [{ name: 'staff', value: 'Ann\nBo\nCy', type: 'list' }],
    })

    await userEvent.click(screen.getByRole('button', { name: /^Increase staff/ }))
    expect(onVariableChange).toHaveBeenLastCalledWith('staff', 'Ann\nBo\nCy\n')

    await userEvent.click(screen.getByRole('button', { name: /^Decrease staff/ }))
    expect(onVariableChange).toHaveBeenLastCalledWith('staff', 'Ann\nBo')
  })

  it('deletes any item, down to a single input', async () => {
    const onVariableChange = vi.fn()
    renderModal({
      isEditable: true,
      onVariableChange,
      variables: [
        { name: 'staff', value: 'Ann\nBo\nCy', type: 'list' },
        { name: 'tags', value: '', type: 'list' },
      ],
    })

    await userEvent.click(screen.getByRole('button', { name: 'Delete staff item 2' }))

    expect(onVariableChange).toHaveBeenCalledWith('staff', 'Ann\nCy')
    expect(screen.getByRole('button', { name: 'Delete tags item 1' })).toBeDisabled()
  })

  it('counts a switched list without repeating the name shown beside its switch', () => {
    renderModal({
      isEditable: true,
      variables: [{ name: 'people', value: 'Ann', type: 'boolean', canBeList: true, isList: true }],
    })

    expect(screen.getByRole('textbox', { name: 'people item count' })).toHaveValue('1')
    expect(screen.getAllByText('people')).toHaveLength(1)
  })

  it('locks a list when the values came from somewhere else', () => {
    renderModal({ variables: [{ name: 'staff', value: 'Ann\nBo', type: 'list' }] })

    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'staff' })).toHaveAttribute('readonly')
  })

  describe('a list of objects', () => {
    const itemFields = [
      { name: 'title', type: 'text' as const },
      { name: 'urgent', type: 'boolean' as const },
    ]
    const value = JSON.stringify([
      { title: 'Application received', urgent: 'true' },
      { title: 'Document review', urgent: 'false' },
    ])

    it('shows a group of named fields per item', () => {
      renderModal({
        isEditable: true,
        variables: [{ name: 'notifications', value, type: 'list', itemFields }],
      })

      expect(screen.getByRole('textbox', { name: 'notifications(required)' })).toHaveValue('2')
      const second = screen.getByRole('group', { name: 'notifications item 2' })
      expect(within(second).getByRole('textbox', { name: /^title/ })).toHaveValue('Document review')
      expect(within(second).getByRole('radio', { name: 'False' })).toBeChecked()
    })

    it('reports an edited field as the items, in JSON', async () => {
      const onVariableChange = vi.fn()
      renderModal({
        isEditable: true,
        onVariableChange,
        variables: [{ name: 'notifications', value, type: 'list', itemFields }],
      })

      const first = screen.getByRole('group', { name: 'notifications item 1' })
      await userEvent.click(within(first).getByRole('radio', { name: 'False' }))

      expect(JSON.parse(onVariableChange.mock.lastCall?.[1] as string)).toEqual([
        { title: 'Application received', urgent: 'false' },
        { title: 'Document review', urgent: 'false' },
      ])
    })

    it('adds a blank item with the stepper and deletes any item', async () => {
      const onVariableChange = vi.fn()
      renderModal({
        isEditable: true,
        onVariableChange,
        variables: [{ name: 'notifications', value, type: 'list', itemFields }],
      })

      await userEvent.click(screen.getByRole('button', { name: /^Increase notifications/ }))
      expect(JSON.parse(onVariableChange.mock.lastCall?.[1] as string)).toHaveLength(3)
      expect(JSON.parse(onVariableChange.mock.lastCall?.[1] as string)[2]).toEqual({
        title: '',
        urgent: 'true',
      })

      await userEvent.click(screen.getByRole('button', { name: 'Delete notifications item 1' }))
      expect(JSON.parse(onVariableChange.mock.lastCall?.[1] as string)).toEqual([
        { title: 'Document review', urgent: 'false' },
      ])
    })

    it('locks the fields when the values came from somewhere else', () => {
      renderModal({ variables: [{ name: 'notifications', value, type: 'list', itemFields }] })

      expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
      const first = screen.getByRole('group', { name: 'notifications item 1' })
      expect(within(first).getByRole('textbox', { name: 'title' })).toHaveAttribute('readonly')
    })
  })

  it('flags an empty list once, below its inputs', () => {
    renderModal({
      isEditable: true,
      variables: [
        { name: 'staff', value: '', type: 'list', isInvalid: true, errorMessage: 'Empty list.' },
      ],
    })

    expect(screen.getAllByText('Empty list.')).toHaveLength(1)
    expect(screen.getByRole('textbox', { name: 'staff item 1' })).toBeInvalid()
  })

  it('shows the envelope when the caller supplies one', () => {
    renderModal({ from: 'noreply@gov.bc.ca', to: 'alee@gov.bc.ca', subject: 'Pizza Pizza' })

    expect(screen.getByText('noreply@gov.bc.ca')).toBeInTheDocument()
    expect(screen.getByText('alee@gov.bc.ca')).toBeInTheDocument()
    expect(screen.getByText('Pizza Pizza')).toBeInTheDocument()
  })

  it('renders an HTML body in a sandboxed frame so template markup cannot reach the app', () => {
    renderModal({ bodyHtml: '<p>Hello <b>Molly</b></p>' })

    const frame = screen.getByTitle('Rendered email')
    expect(frame).toHaveAttribute('sandbox', '')
    expect(frame).toHaveAttribute('srcdoc', '<p>Hello <b>Molly</b></p>')
  })

  it('falls back to plain text when there is no HTML body', () => {
    renderModal()

    expect(screen.getByText('Hello Molly')).toBeInTheDocument()
    expect(screen.queryByTitle('Rendered email')).not.toBeInTheDocument()
  })

  it('steps between messages', async () => {
    const onNext = vi.fn()
    renderModal({
      stepper: {
        label: 'Email notification 1 of 63',
        onPrevious: vi.fn(),
        onNext,
        hasPrevious: false,
        hasNext: true,
      },
    })

    expect(screen.getByText('Email notification 1 of 63')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(onNext).toHaveBeenCalled()
  })

  it('shows a progress indicator while the body is being rendered', () => {
    renderModal({ isLoading: true, bodyHtml: '<p>stale</p>' })

    expect(screen.getByRole('progressbar', { name: 'Rendering preview' })).toBeInTheDocument()
    // The previous render must not sit under the indicator looking current.
    expect(screen.queryByTitle('Rendered email')).not.toBeInTheDocument()
  })

  it('reports a render failure instead of showing a stale body', () => {
    renderModal({ error: 'Failed to render this row', bodyHtml: '<p>stale</p>' })

    expect(screen.getByText('Failed to render this row')).toBeInTheDocument()
    expect(screen.queryByTitle('Rendered email')).not.toBeInTheDocument()
  })

  it('offers exactly one visible close control', () => {
    renderModal()

    // The dismissable Modal already renders one; a second in our header was a duplicate ✕.
    const closeButtons = screen
      .getAllByRole('button')
      .filter((button) => /close/i.test(button.getAttribute('aria-label') ?? ''))

    expect(closeButtons).toHaveLength(1)
  })

  it('steps with buttons rather than links, so they do not read as navigation', () => {
    renderModal({
      stepper: {
        label: 'Email notification 1 of 63',
        onPrevious: vi.fn(),
        onNext: vi.fn(),
        hasPrevious: true,
        hasNext: true,
      },
    })

    expect(screen.getByRole('button', { name: 'Previous' }).tagName).toBe('BUTTON')
    expect(screen.queryByRole('link', { name: 'Previous' })).not.toBeInTheDocument()
  })
})
