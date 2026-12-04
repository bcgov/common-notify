import { BadRequestException } from '@nestjs/common'
import { ParseEventShortNamePipe } from './parse-event-short-name.pipe'

describe('ParseEventShortNamePipe', () => {
  const pipe = new ParseEventShortNamePipe()

  it.each([
    ['permit-approved', 'permit-approved'],
    ['Permit-Approved', 'permit-approved'],
    ['event2', 'event2'],
    ['a'.repeat(64), 'a'.repeat(64)],
  ])('accepts %s as %s', (value, expected) => {
    expect(pipe.transform(value)).toBe(expected)
  })

  it.each(['bad_ref', 'double--hyphen', '-leading', 'trailing-', 'has space', '', 'a'.repeat(65)])(
    'rejects %j',
    (value) => {
      expect(() => pipe.transform(value)).toThrow(BadRequestException)
    },
  )
})
