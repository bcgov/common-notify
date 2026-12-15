import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import SmsSegmentEstimate from './SmsSegmentEstimate'

const renderEstimate = (body: string) =>
  render(<SmsSegmentEstimate body={body} />).container.textContent?.replace(/\s+/g, ' ') ?? ''

describe('SmsSegmentEstimate', () => {
  it('labels the raw template count as an estimate excluding variable values', () => {
    const text = renderEstimate('Hello {{firstName}}')
    expect(text).toContain('Estimated character count: 19 / 1,000 (excluding variable values)')
    expect(text).toContain('Estimated SMS parts: 1')
  })

  it('shows one estimated part for an empty body', () => {
    expect(renderEstimate('')).toContain('Estimated SMS parts: 1')
  })

  it.each([
    ['a'.repeat(160), 1],
    ['a'.repeat(161), 2],
    ['a'.repeat(400), 3],
    ['\u{1F389}'.repeat(36), 2],
  ])('estimates parts using SMS encoding', (body, parts) => {
    expect(renderEstimate(body)).toContain(`Estimated SMS parts: ${parts}`)
  })

  it('shows the Figma guidance and external documentation link', () => {
    const text = renderEstimate('Hello')
    expect(text).toContain('Each SMS message part typically contains up to 160 characters.')
    expect(text).toContain(
      'The number of characters per part can vary depending on special characters.',
    )
    expect(text).toContain('Each message part counts toward your daily and annual sending limits')
    expect(text).toContain(
      'Special characters, such as emojis, may reduce the available character count.',
    )
    expect(text).toContain('Message splitting may break sentences.')
    expect(text).toContain('Delivery format may vary by carrier.')
    const link = screen.getByRole('link', {
      name: 'Learn more about character count and message parts',
    })
    expect(link.getAttribute('href')).toBe(
      'https://developer.gov.bc.ca/docs/default/component/notify/README_REPO/',
    )
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })
})
