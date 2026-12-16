import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import useAutoGrowingTextArea from './useAutoGrowingTextArea'

const TextArea = ({ value }: { value: string }) => {
  const ref = useAutoGrowingTextArea(value)
  return <textarea ref={ref} value={value} readOnly />
}

describe('useAutoGrowingTextArea', () => {
  it('includes the borders in the height so a border-box textarea does not overflow', () => {
    const { container, rerender } = render(<TextArea value="a" />)
    const textarea = container.querySelector('textarea')!
    textarea.style.boxSizing = 'border-box'
    textarea.style.borderTop = '1px solid'
    textarea.style.borderBottom = '2px solid'
    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, get: () => 800 })

    rerender(<TextArea value="ab" />)

    expect(textarea.style.height).toBe('803px')
  })

  it('keeps the scroll position of scrolled ancestors while resizing', () => {
    const scroller = document.createElement('div')
    document.body.appendChild(scroller)
    const { container, rerender } = render(<TextArea value="a" />, { container: scroller })
    const textarea = container.querySelector('textarea')!
    textarea.style.border = '0'

    // Simulate the browser: collapsing the textarea to 'auto' shortens the page,
    // which clamps the scroll container back up when layout is read.
    Object.defineProperty(textarea, 'scrollHeight', {
      configurable: true,
      get: () => {
        if (textarea.style.height === 'auto') scroller.scrollTop = 0
        return 800
      },
    })
    scroller.scrollTop = 500

    rerender(<TextArea value="ab" />)

    expect(textarea.style.height).toBe('800px')
    expect(scroller.scrollTop).toBe(500)
    scroller.remove()
  })
})
