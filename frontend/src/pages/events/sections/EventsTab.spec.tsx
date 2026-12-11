import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EventsTab from './EventsTab'
import type { EventSettingsValues } from './EventsTab'

const saved: EventSettingsValues = {
  notificationEventType: 'permit-renewal',
  name: 'Permit renewal',
  description: 'Sent when a permit is about to expire',
}

const empty: EventSettingsValues = { name: '', notificationEventType: '', description: '' }

function renderTab(
  values: EventSettingsValues = saved,
  { onSave = vi.fn().mockResolvedValue(undefined), isDisabled = false } = {},
) {
  render(
    <EventsTab
      values={values}
      onSave={onSave}
      isDisabled={isDisabled}
      isCreating={values === empty}
    />,
  )
  return { onSave }
}

const nameField = () => screen.getByRole('textbox', { name: /Event name/ })
const descriptionField = () => screen.getByRole('textbox', { name: /Event description/ })
const saveButton = () => screen.getByRole('button', { name: 'Save Event Settings' })

describe('EventsTab', () => {
  it('copies the persisted short name even when there are unsaved edits', async () => {
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    renderTab(saved, { isDisabled: false })
    await user.type(screen.getByRole('textbox', { name: /Short name/ }), '-unsaved')
    await user.click(screen.getByRole('button', { name: 'Copy short name to clipboard' }))
    expect(writeText).toHaveBeenCalledWith('permit-renewal')
    expect(screen.getByRole('status')).toHaveTextContent('Short name copied')
    writeText.mockRestore()
  })

  it('allows read-only users to copy the saved value', async () => {
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    renderTab(saved, { isDisabled: true })
    await user.click(screen.getByRole('button', { name: 'Copy short name to clipboard' }))
    expect(writeText).toHaveBeenCalledWith('permit-renewal')
    writeText.mockRestore()
  })

  it('shows a fallback when clipboard access fails', async () => {
    const user = userEvent.setup()
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValue(new Error('Blocked'))
    renderTab()
    await user.click(screen.getByRole('button', { name: 'Copy short name to clipboard' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Select and copy the value above')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    writeText.mockRestore()
  })

  it('does not offer copying before the event is created', () => {
    renderTab(empty)
    expect(
      screen.queryByRole('button', { name: 'Copy short name to clipboard' }),
    ).not.toBeInTheDocument()
  })

  it('suggests a short name until the user edits it', async () => {
    renderTab(empty)
    const field = screen.getByRole('textbox', { name: /Short name/ })
    await userEvent.type(nameField(), 'Permit approved!')
    expect(field).toHaveValue('permit-approved')
    await userEvent.clear(field)
    await userEvent.type(field, 'custom-name')
    await userEvent.type(nameField(), ' v2')
    expect(field).toHaveValue('custom-name')
  })

  it('keeps a saved short name when the display name changes', async () => {
    renderTab()
    await userEvent.type(nameField(), ' v2')
    expect(screen.getByRole('textbox', { name: /Short name/ })).toHaveValue('permit-renewal')
  })

  it('shows invalid format and prevents saving', async () => {
    renderTab()
    const field = screen.getByRole('textbox', { name: /Short name/ })
    await userEvent.clear(field)
    await userEvent.type(field, 'invalid--name')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(saveButton()).toBeDisabled()
  })

  it('shows a server conflict beside the field and clears it on edit', async () => {
    const onSave = vi.fn().mockRejectedValue(
      Object.assign(new Error('Event Short Name already exists'), {
        field: 'notificationEventType',
      }),
    )
    renderTab(saved, { onSave })
    const field = screen.getByRole('textbox', { name: /Short name/ })
    await userEvent.type(field, '-v2')
    await userEvent.click(saveButton())
    expect(await screen.findByText('Event Short Name already exists')).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    await userEvent.type(field, '-unique')
    expect(screen.queryByText('Event Short Name already exists')).not.toBeInTheDocument()
    expect(saveButton()).toBeEnabled()
  })
  it('shows the saved name and description under the section heading', () => {
    renderTab()

    expect(screen.getByRole('heading', { name: 'Event Settings' })).toBeInTheDocument()
    expect(nameField()).toHaveValue('Permit renewal')
    expect(descriptionField()).toHaveValue('Sent when a permit is about to expire')
  })

  it('cannot be saved until something changes', () => {
    renderTab()

    expect(saveButton()).toBeDisabled()
  })

  it('cannot be saved while either field is empty', async () => {
    renderTab(empty)

    expect(saveButton()).toBeDisabled()

    await userEvent.type(nameField(), 'Permit renewal')
    expect(saveButton()).toBeDisabled()

    await userEvent.type(descriptionField(), 'Sent when a permit is about to expire')
    expect(saveButton()).toBeEnabled()
  })

  it('treats a field of only spaces as empty', async () => {
    renderTab(empty)

    await userEvent.type(nameField(), 'Permit renewal')
    await userEvent.type(descriptionField(), '   ')

    expect(saveButton()).toBeDisabled()
  })

  it('saves the trimmed values', async () => {
    const { onSave } = renderTab(empty)

    await userEvent.type(nameField(), '  Permit renewal  ')
    await userEvent.type(descriptionField(), '  Sent when a permit is about to expire  ')
    await userEvent.click(saveButton())

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Permit renewal',
        notificationEventType: 'permit-renewal',
        description: 'Sent when a permit is about to expire',
      }),
    )
  })

  it('saves a change to the description on its own', async () => {
    const { onSave } = renderTab()

    await userEvent.clear(descriptionField())
    await userEvent.type(descriptionField(), 'Sent 30 days before expiry')

    expect(saveButton()).toBeEnabled()

    await userEvent.click(saveButton())

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Permit renewal',
        description: 'Sent 30 days before expiry',
        notificationEventType: 'permit-renewal',
      }),
    )
  })

  it('goes back to disabled when an edit is undone', async () => {
    renderTab()

    await userEvent.type(nameField(), ' update')
    expect(saveButton()).toBeEnabled()

    await userEvent.clear(nameField())
    await userEvent.type(nameField(), 'Permit renewal')

    expect(saveButton()).toBeDisabled()
  })

  it('reports it is saving and locks the form while the save is in flight', async () => {
    let resolveSave: () => void = () => {}
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve
        }),
    )
    renderTab(saved, { onSave })

    await userEvent.type(nameField(), ' v2')
    await userEvent.click(saveButton())

    const savingButton = await screen.findByRole('button', { name: 'Saving…' })
    expect(savingButton).toBeDisabled()
    expect(nameField()).toBeDisabled()
    expect(descriptionField()).toBeDisabled()

    resolveSave()

    await waitFor(() => expect(screen.getByRole('button', { name: /Save Event Settings/ })))
  })

  it('does not save twice when the button is used again mid-save', async () => {
    const onSave = vi.fn(() => new Promise<void>(() => {}))
    renderTab(saved, { onSave })

    await userEvent.type(nameField(), ' v2')
    await userEvent.click(saveButton())
    await userEvent.click(await screen.findByRole('button', { name: 'Saving…' }))

    expect(onSave).toHaveBeenCalledTimes(1)
  })

  describe('without the role to edit', () => {
    it('locks the fields and the save button', () => {
      renderTab(saved, { isDisabled: true })

      expect(nameField()).toBeDisabled()
      expect(descriptionField()).toBeDisabled()
      expect(saveButton()).toBeDisabled()
    })
  })

  describe('with the role to edit', () => {
    it('leaves the fields open and enables saving once a change is made', async () => {
      renderTab()

      expect(nameField()).toBeEnabled()
      expect(descriptionField()).toBeEnabled()

      await userEvent.type(nameField(), ' v2')

      expect(saveButton()).toBeEnabled()
    })
  })
})
