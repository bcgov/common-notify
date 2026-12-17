import { createAsyncThunk } from '@reduxjs/toolkit'
import userApi from '@/api/user.api'
import type { AuthUser } from '@/interfaces/AuthUser'

/**
 * Upsert current user (on login or profile refresh)
 * Takes AuthUser from JWT token and syncs with backend notify_user table
 */
export const upsertCurrentUserAsync = createAsyncThunk<
  any,
  AuthUser,
  {
    rejectValue: string
  }
>('user/upsertCurrent', async (authUser: AuthUser, { rejectWithValue }) => {
  try {
    const response = await userApi.upsertCurrentUser(authUser)
    return response.user
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to upsert user'
    return rejectWithValue(message)
  }
})
