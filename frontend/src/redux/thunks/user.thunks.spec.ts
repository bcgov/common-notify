import { configureStore } from '@reduxjs/toolkit'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { upsertCurrentUserAsync } from './user.thunks'
import userReducer from '../slices/user.slice'
import type { AuthUser } from '@/interfaces/AuthUser'
import type { UserResponse } from '@/interfaces/User'

// Mock the user API
vi.mock('@/api/user.api', () => ({
  default: {
    upsertCurrentUser: vi.fn(),
  },
}))

import userApi from '@/api/user.api'

describe('User Thunks - upsertCurrentUserAsync', () => {
  function createStore() {
    return configureStore({ reducer: { user: userReducer } })
  }

  const authUser: AuthUser = {
    id: 'ext-123',
    email: 'john@example.com',
    username: 'john.doe',
    displayName: 'John Doe',
    givenName: 'John',
    familyName: 'Doe',
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('calls the API and stores the returned user as the current user', async () => {
    const store = createStore()
    const mockResponse = {
      user: {
        id: 'user-123',
        externalId: 'ext-123',
        email: 'john@example.com',
        username: 'john.doe',
        displayName: 'John Doe',
        givenName: 'John',
        familyName: 'Doe',
        createdAt: '2024-01-01T00:00:00Z',
        createdBy: 'system',
        updatedAt: '2024-01-01T00:00:00Z',
        updatedBy: 'system',
        isDeleted: false,
      } as UserResponse,
      isNew: true,
      message: 'User created successfully',
    }
    vi.mocked(userApi.upsertCurrentUser).mockResolvedValueOnce(mockResponse)

    const result = await store.dispatch(upsertCurrentUserAsync(authUser))

    expect(userApi.upsertCurrentUser).toHaveBeenCalledTimes(1)
    expect(userApi.upsertCurrentUser).toHaveBeenCalledWith(authUser)
    expect(result.meta.requestStatus).toBe('fulfilled')
    expect(result.payload).toEqual(mockResponse.user)
    expect(store.getState().user.current).toEqual(mockResponse.user)
  })

  it('rejects with the error message when the API call fails', async () => {
    const store = createStore()
    vi.mocked(userApi.upsertCurrentUser).mockRejectedValueOnce(new Error('Network error'))

    const result = await store.dispatch(upsertCurrentUserAsync(authUser))

    expect(result.meta.requestStatus).toBe('rejected')
    expect(result.payload).toBe('Network error')
    expect(store.getState().user.error).toBe('Network error')
  })
})
