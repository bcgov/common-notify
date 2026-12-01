import { describe, expect, it, vi } from 'vitest'
import { createFeatureFlag } from './featureFlags.thunks'
import { post } from '@/common/api'

vi.mock('@/common/api', () => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  deleteMethod: vi.fn(),
}))

describe('createFeatureFlag', () => {
  it('retains the selected tenant name without sending it to the create endpoint', async () => {
    const tenant = { id: 'tenant', name: 'Test tenant' }
    vi.mocked(post).mockResolvedValue({ id: 'flag', tenantId: tenant.id })
    const action = await createFeatureFlag({
      code: 'X',
      enabled: true,
      tenantId: tenant.id,
      tenant,
    })(vi.fn(), vi.fn(), undefined)
    expect(post).toHaveBeenLastCalledWith({
      url: '/api/v1/frontend/admin/feature-flags',
      params: { code: 'X', enabled: true, tenantId: tenant.id },
    })
    expect(action.payload).toEqual({ id: 'flag', tenantId: tenant.id, tenant })
  })
  it("rejects with the server's message", async () => {
    vi.mocked(post).mockRejectedValue({ response: { data: { message: 'code already exists' } } })

    const action = await createFeatureFlag({ code: 'X', enabled: true })(
      vi.fn(),
      vi.fn(),
      undefined,
    )

    expect(action.payload).toBe('code already exists')
  })
})
