import { useLayoutEffect, useRef } from 'react'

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

  return textareaRef
}

export default useAutoGrowingTextArea
