/**
 * NoAccessPage — explains the missing console role and offers logout
 * so the customer can sign in as someone else.
 */
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, vi } from 'vitest'

const pushMock = vi.fn()
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: pushMock }),
}))

const logoutMock = vi.fn().mockResolvedValue(undefined)
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    get user() { return { id: 2 } },
    logout: logoutMock,
  }),
}))

import NoAccessPage from '@/pages/NoAccessPage.vue'

describe('NoAccessPage', () => {
  it('explains the missing console access and offers sign out', async () => {
    const wrapper = mount(NoAccessPage)
    expect(wrapper.text()).toContain('No console access')
    expect(wrapper.find('[data-testid="no-access-logout"]').exists()).toBe(true)
    await wrapper.find('[data-testid="no-access-logout"]').trigger('click')
    await flushPromises()
    expect(logoutMock).toHaveBeenCalledTimes(1)
    expect(pushMock).toHaveBeenCalledWith({ name: 'login' })
  })
})
