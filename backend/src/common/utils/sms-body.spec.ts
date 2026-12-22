import { describe, expect, it } from 'vitest'
import { normalizeSmsBody, smsBodyAsSent } from './sms-body'
import { segmentSms } from './sms-segments'

describe('normalizeSmsBody', () => {
  it('replaces an en dash with a hyphen', () => {
    expect(normalizeSmsBody('Open 9\u20135')).toBe('Open 9-5')
  })

  it('replaces an em dash with a hyphen', () => {
    expect(normalizeSmsBody('Booked\u2014see you soon')).toBe('Booked-see you soon')
  })

  it('replaces every dash in the body', () => {
    expect(normalizeSmsBody('a\u2013b\u2014c\u2013d')).toBe('a-b-c-d')
  })

  it('leaves a body without dashes unchanged', () => {
    expect(normalizeSmsBody('Your site is booked - see you soon.')).toBe(
      'Your site is booked - see you soon.',
    )
  })

  it('leaves other non-GSM characters alone', () => {
    expect(normalizeSmsBody('It\u2019s booked \u{1F389}')).toBe('It\u2019s booked \u{1F389}')
  })

  it('leaves a missing body missing', () => {
    expect(normalizeSmsBody(undefined)).toBeUndefined()
  })

  it('keeps a long body with one dash in GSM-7', () => {
    const body = `${'a'.repeat(229)}\u2013${'b'.repeat(230)}`
    expect(segmentSms(body)).toMatchObject({ encoding: 'UCS_2', segments: 7 })
    expect(segmentSms(normalizeSmsBody(body))).toMatchObject({ encoding: 'GSM_7BIT', segments: 4 })
  })
})

describe('smsBodyAsSent', () => {
  it('adds the sender name and normalizes dashes in the body', () => {
    expect(smsBodyAsSent('Open 9\u20135', 'Parks Booking')).toBe('Parks Booking: Open 9-5')
  })

  it('normalizes dashes in the sender name too', () => {
    expect(smsBodyAsSent('Your site is booked.', 'Parks \u2014 Booking')).toBe(
      'Parks - Booking: Your site is booked.',
    )
  })

  it('normalizes dashes when there is no sender name', () => {
    expect(smsBodyAsSent('Open 9\u20135', null)).toBe('Open 9-5')
  })

  it('leaves a missing body missing', () => {
    expect(smsBodyAsSent(undefined, 'Parks Booking')).toBeUndefined()
  })
})
