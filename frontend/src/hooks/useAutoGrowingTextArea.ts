import { useEffect, useLayoutEffect, useRef } from 'react'

type AutoGrowingTextAreaOptions = {
  measurementText?: string
}

const measureTextHeight = (textarea: HTMLTextAreaElement, measurementText: string) => {
  const measurementTextarea = textarea.cloneNode() as HTMLTextAreaElement
  measurementTextarea.removeAttribute('id')
  measurementTextarea.removeAttribute('name')
  measurementTextarea.setAttribute('aria-hidden', 'true')
  measurementTextarea.tabIndex = -1
  measurementTextarea.value = measurementText
  measurementTextarea.placeholder = ''
  measurementTextarea.style.position = 'absolute'
  measurementTextarea.style.visibility = 'hidden'
  measurementTextarea.style.pointerEvents = 'none'
  measurementTextarea.style.height = 'auto'
  measurementTextarea.style.width = `${textarea.getBoundingClientRect().width}px`

  textarea.parentElement?.appendChild(measurementTextarea)
  const measuredHeight = measurementTextarea.scrollHeight
  measurementTextarea.remove()

  return measuredHeight
}

const useAutoGrowingTextArea = (
  value: string,
  { measurementText }: AutoGrowingTextAreaOptions = {},
) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const lastSetHeight = useRef('')
  const manualHeight = useRef(0)

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return

    // The resize handle writes the dragged size to the inline height. Keep it as a minimum
    // until the body is emptied.
    if (lastSetHeight.current && textarea.style.height !== lastSetHeight.current) {
      manualHeight.current = Number.parseFloat(textarea.style.height) || 0
    }
    if (!value) manualHeight.current = 0

    // Collapsing to 'auto' briefly shortens the page, which clamps the scroll position of
    // any scrolled ancestor. Remember those positions so the page doesn't jump while typing.
    const scrolledAncestors: [Element, number][] = []
    for (let el = textarea.parentElement; el; el = el.parentElement) {
      if (el.scrollTop) scrolledAncestors.push([el, el.scrollTop])
    }

    textarea.style.height = 'auto'
    const contentHeight =
      !value && measurementText
        ? measureTextHeight(textarea, measurementText)
        : textarea.scrollHeight
    const style = getComputedStyle(textarea)
    const borderHeight =
      style.boxSizing === 'border-box'
        ? Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth)
        : 0
    textarea.style.height = `${Math.max(contentHeight + borderHeight, manualHeight.current)}px`
    lastSetHeight.current = textarea.style.height

    for (const [el, scrollTop] of scrolledAncestors) el.scrollTop = scrollTop
  }, [measurementText, value])

  // While the user drags the resize handle down, scroll so the bottom edge stays above the
  // sticky bar (or the bottom of the scrolling panel), less the textarea's
  // scroll-margin-bottom. The browser sizes the textarea to reach the pointer, so it keeps
  // growing as the page scrolls up beneath the pointer.
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea || typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(() => {
      // Our own fit-to-content resizes match lastSetHeight; only manual drags differ.
      if (textarea.style.height === lastSetHeight.current) return

      let scroller = textarea.parentElement
      while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
        scroller = scroller.parentElement
      }
      if (!scroller) return

      const stickyBar = scroller.querySelector('.sticky-bar')
      const visibleBottom = Math.min(
        scroller.getBoundingClientRect().bottom,
        stickyBar?.getBoundingClientRect().top ?? Infinity,
      )
      // scroll-margin-bottom on the textarea sets the gap to keep above that edge.
      const gap = Number.parseFloat(getComputedStyle(textarea).scrollMarginBottom) || 0
      const hiddenHeight = textarea.getBoundingClientRect().bottom + gap - visibleBottom
      if (hiddenHeight > 0) scroller.scrollTop += hiddenHeight
    })
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [])

  return textareaRef
}

export default useAutoGrowingTextArea
