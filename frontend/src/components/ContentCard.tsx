import { useId } from 'react'
import type { FC, ReactNode } from 'react'
import '@/scss/components/content-card.scss'

interface ContentCardProps {
  title: string
  description: string
  /** Shown under the description, e.g. a primary button. */
  action?: ReactNode
  children?: ReactNode
}

/** A titled, bordered card for a page overview. Lay out side by side in `.content-card-grid`. */
const ContentCard: FC<ContentCardProps> = ({ title, description, action, children }) => {
  const headingId = useId()

  return (
    <section className="content-card" aria-labelledby={headingId}>
      <h2 className="content-card__title" id={headingId}>
        {title}
      </h2>
      <p className="content-card__description">{description}</p>
      {action && <div className="content-card__action">{action}</div>}
      {children && <div className="content-card__body">{children}</div>}
    </section>
  )
}

export default ContentCard
