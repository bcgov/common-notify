/**
 * User response from backend
 * Represents the internal notify_user record after creation/update
 */
export interface UserResponse {
  id: string
  externalId: string
  email: string
  username: string
  displayName: string
  givenName?: string
  familyName?: string
  createdAt: string
  createdBy: string
  updatedAt: string
  updatedBy: string
  isDeleted: boolean
}

/**
 * Response from upsert user endpoint
 * Contains the upserted user record and a flag indicating if it was newly created
 */
export interface UpsertUserResponse {
  user: UserResponse
  isNew: boolean
  message: string
}

/**
 * A member of the selected tenant, from CSTAR
 */
export interface UserDirectoryEntry {
  /** SSO user ID */
  externalId: string
  displayName: string
}

/**
 * Response from get all users endpoint
 */
export interface GetAllUsersResponse {
  users: UserDirectoryEntry[]
  count: number
}
