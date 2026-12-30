import { createSlice } from '@reduxjs/toolkit'
import type { PayloadAction } from '@reduxjs/toolkit'
import { upsertCurrentUserAsync } from '../thunks/user.thunks'
import { fetchCstarRoles } from '../thunks/cstar.thunks'
import type { UserResponse } from '@/interfaces/User'

interface UserState {
  current: UserResponse | null
  /**
   * The user's CSTAR roles in `rolesTenantId`. Kept apart from `current` so roles can
   * be stored whenever they arrive, whether or not the user upsert has completed.
   */
  cstarRoles: string[] | null
  isLoading: boolean
  rolesLoading: boolean
  /**
   * Tenant the roles in `cstarRoles` (or `rolesError`) belong to, set only
   * once the lookup settles. Authorization checks must gate on this rather than on
   * "a fetch was dispatched", otherwise they can run against another tenant's roles
   * — or against no roles at all — while the request is still in flight.
   */
  rolesTenantId: string | null
  error: string | null
  rolesError: string | null
}

const initialState: UserState = {
  current: null,
  cstarRoles: null,
  isLoading: false,
  rolesLoading: false,
  rolesTenantId: null,
  error: null,
  rolesError: null,
}

export const userSlice = createSlice({
  name: 'user',
  initialState,
  reducers: {
    clearCurrentUser: (state) => {
      state.current = null
    },
    setError: (state, action: PayloadAction<string | null>) => {
      state.error = action.payload
    },
  },
  extraReducers: (builder) => {
    builder
      // Upsert current user
      .addCase(upsertCurrentUserAsync.pending, (state) => {
        state.isLoading = true
        state.error = null
      })
      .addCase(upsertCurrentUserAsync.fulfilled, (state, action) => {
        state.current = action.payload
        state.isLoading = false
        state.error = null
      })
      .addCase(upsertCurrentUserAsync.rejected, (state, action) => {
        state.isLoading = false
        state.error = action.payload || 'Failed to upsert user'
      })
      // Fetch CSTAR roles
      .addCase(fetchCstarRoles.pending, (state) => {
        state.rolesLoading = true
        state.cstarRoles = null
        state.rolesTenantId = null
        state.rolesError = null
      })
      .addCase(fetchCstarRoles.fulfilled, (state, action) => {
        state.cstarRoles = action.payload
        state.rolesLoading = false
        state.rolesTenantId = action.meta.arg.tenantId
        state.rolesError = null
      })
      .addCase(fetchCstarRoles.rejected, (state, action) => {
        state.rolesLoading = false
        state.rolesTenantId = action.meta.arg.tenantId
        state.rolesError = action.payload || 'Failed to fetch roles'
      })
  },
})

export const { clearCurrentUser, setError } = userSlice.actions
export default userSlice.reducer
