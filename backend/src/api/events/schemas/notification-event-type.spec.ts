import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { describe, expect, it } from 'vitest'
import { CreateEventDto } from './create-event.dto'
import { UpdateEventDto } from './update-event.dto'

describe('Event short name validation', () => {
  for (const Dto of [CreateEventDto, UpdateEventDto]) {
    describe(Dto.name, () => {
      it('normalizes mixed case and surrounding whitespace', async () => {
        const dto = plainToInstance(Dto, {
          name: 'Event',
          notificationEventType: '  Event-Name1  ',
        })
        expect(dto.notificationEventType).toBe('event-name1')
        expect(await validate(dto)).toHaveLength(0)
      })

      it.each([
        '',
        ' ',
        '-event',
        'event-',
        'event--name',
        'event_name',
        'event name',
        'évent',
        'a'.repeat(65),
        null,
      ])('rejects invalid short name %j', async (notificationEventType) => {
        const errors = await validate(
          plainToInstance(Dto, { name: 'Event', notificationEventType }),
        )
        expect(errors.some((error) => error.property === 'notificationEventType')).toBe(true)
      })

      it('accepts the maximum length', async () => {
        expect(
          await validate(
            plainToInstance(Dto, { name: 'Event', notificationEventType: 'a'.repeat(64) }),
          ),
        ).toHaveLength(0)
      })
    })
  }

  it('requires a short name on create', async () => {
    const errors = await validate(plainToInstance(CreateEventDto, { name: 'Event' }))
    expect(errors.some((error) => error.property === 'notificationEventType')).toBe(true)
  })

  it('allows the short name to be omitted on update', async () => {
    expect(await validate(plainToInstance(UpdateEventDto, { name: 'Event' }))).toHaveLength(0)
  })
})
