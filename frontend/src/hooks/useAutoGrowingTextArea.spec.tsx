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

  describe('after the user manually resizes the textarea', () => {
    let contentHeight: number
    const setup = () => {
      contentHeight = 100
      const { container, rerender } = render(<TextArea value="a" />)
      const textarea = container.querySelector('textarea')!
      textarea.style.border = '0'
      Object.defineProperty(textarea, 'scrollHeight', {
        configurable: true,
        get: () => contentHeight,
      })
      rerender(<TextArea value="ab" />)
      expect(textarea.style.height).toBe('100px')

      // The browser's resize handle writes the dragged size to the inline height.
      textarea.style.height = '300px'
      return { textarea, rerender }
    }

    it('keeps the larger manual height while typing', () => {
      const { textarea, rerender } = setup()

      rerender(<TextArea value="abc" />)
      expect(textarea.style.height).toBe('300px')

      rerender(<TextArea value="ab" />)
      expect(textarea.style.height).toBe('300px')
    })

    it('still grows past the manual height when the content needs it', () => {
      const { textarea, rerender } = setup()

      contentHeight = 400
      rerender(<TextArea value="abc" />)
      expect(textarea.style.height).toBe('400px')

      contentHeight = 100
      rerender(<TextArea value="ab" />)
      expect(textarea.style.height).toBe('300px')
    })

    it('fits the content again once the body is emptied', () => {
      const { textarea, rerender } = setup()

      contentHeight = 40
      rerender(<TextArea value="" />)
      expect(textarea.style.height).toBe('40px')

      contentHeight = 100
      rerender(<TextArea value="a" />)
      expect(textarea.style.height).toBe('100px')
    })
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
