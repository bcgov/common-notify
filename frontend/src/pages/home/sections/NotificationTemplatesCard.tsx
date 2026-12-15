import { useEffect, useState } from 'react'
import type { FC } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@bcgov/design-system-react-components'
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined'
import { useAppSelector } from '@/redux/hooks'
import { getTemplates } from '@/api/templates.api'
import type { TemplateResponse } from '@/api/templates.api'
import { useCstarRoles } from '@/hooks/useCstarRoles'
import { showErrorToast } from '@/redux/utils/toastUtils'
import ContentCard from '@/components/ContentCard'
import NoDataCard from '@/components/NoDataCard'

export const RECENT_LIMIT = 2

/** The tenant's most recently updated templates, on the Homepage. */
export const NotificationTemplatesCard: FC = () => {
  const navigate = useNavigate()
  // null until the first fetch settles, so the empty state does not flash while loading
  const [templates, setTemplates] = useState<TemplateResponse[] | null>(null)
  const selectedTenant = useAppSelector((state) => state.tenant.selectedTenant)
  const { canEdit } = useCstarRoles()

  // Local state needs no reset on a tenant switch: Layout swaps the page for a spinner while
  // the new tenant's roles load, which unmounts this.
  useEffect(() => {
    if (!selectedTenant) return

    let active = true
    getTemplates(1, RECENT_LIMIT, undefined, '-updatedAt')
      .then((response) => {
        if (active) setTemplates(response.data)
      })
      .catch((error) => {
        if (active) {
          showErrorToast(error instanceof Error ? error.message : 'Failed to load templates')
        }
      })

    return () => {
      active = false
    }
  }, [selectedTenant])

  return (
    <ContentCard
      title="Notification Templates"
      description="Templates define the content and format of your email and SMS notifications"
      action={
        canEdit && (
          <Button variant="primary" onPress={() => navigate({ to: '/template-create' })}>
            Create New Template
          </Button>
        )
      }
    >
      {templates?.length === 0 && (
        <NoDataCard
          icon={<DescriptionOutlined />}
          title="No templates yet."
          message="Create your first notification template to get started."
        />
      )}
      {templates && templates.length > 0 && (
        <ul className="content-card__links">
          {templates.map((template) => (
            <li key={template.id}>
              <Link to="/template-edit/$templateId" params={{ templateId: String(template.id) }}>
                {template.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </ContentCard>
  )
}
