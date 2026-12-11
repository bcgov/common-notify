import { toReadableError } from '@/utils/apiErrorMessage'
import { get, patch, generateApiParameters } from '@/common/api'

/**
 * Homepage setup checklist API, shared by everyone in the tenant.
 * Backed by /api/v1/frontend/tutorial (template editors and operations admins).
 */

const BASE_URL = '/api/v1/frontend/tutorial'

export interface TenantTutorial {
  getStartedVisited: boolean
  tenantSettingsVisited: boolean
  templateCreated: boolean
  eventCreated: boolean
  dismissed: boolean
}

export type TutorialFlag = keyof TenantTutorial

export async function getTutorial(): Promise<TenantTutorial> {
  try {
    return await get<TenantTutorial>(generateApiParameters(BASE_URL))
  } catch (error) {
    throw toReadableError(error, 'the setup checklist')
  }
}

/** Marks steps complete. A step can only be completed, never cleared. */
export async function completeTutorialSteps(
  flags: Partial<Record<TutorialFlag, true>>,
): Promise<TenantTutorial> {
  try {
    return await patch<TenantTutorial>(generateApiParameters(BASE_URL, flags))
  } catch (error) {
    throw toReadableError(error, 'the setup checklist')
  }
}
