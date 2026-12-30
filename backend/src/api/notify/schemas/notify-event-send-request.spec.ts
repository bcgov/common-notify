import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { describe, expect, it } from 'vitest'
import { NotifyEventSendRequest, NotifyEventTestSendRequest } from './notify-event-send-request'

const eventId = '550e8400-e29b-41d4-a716-446655440000'

for (const Dto of [NotifyEventSendRequest, NotifyEventTestSendRequest]) {
  describe(Dto.name, () => {
    it.each([{ eventId }, { notificationEventType: 'permit-approved' }])(
      'accepts one identifier %j',
      async (body) => {
        expect(await validate(plainToInstance(Dto, body))).toHaveLength(0)
      },
    )

    it('normalizes mixed-case short names', async () => {
      const dto = plainToInstance(Dto, { notificationEventType: '  Permit-APPROVED  ' })
      expect(dto.notificationEventType).toBe('permit-approved')
      expect(await validate(dto)).toHaveLength(0)
    })

    it.each([
      {},
      { eventId, notificationEventType: 'permit-approved' },
      { eventId: null },
      { eventId: 'invalid' },
      { notificationEventType: null },
      { notificationEventType: '' },
      { notificationEventType: 'has space' },
      { notificationEventType: 'double--hyphen' },
      { notificationEventType: 'a'.repeat(65) },
    ])('rejects invalid identifiers %j', async (body) => {
      expect((await validate(plainToInstance(Dto, body))).length).toBeGreaterThan(0)
    })
  })
}
