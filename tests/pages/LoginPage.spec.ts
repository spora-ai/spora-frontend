/**
 * LoginPage — email + password sign-in form.
 */
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const loginMock = vi.fn()
const verifyTwoFactorMock = vi.fn()
const pushMock = vi.fn()
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: pushMock }),
  RouterLink: { name: 'RouterLink', template: '<a><slot /></a>' },
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ login: loginMock, verifyTwoFactor: verifyTwoFactorMock }),
}))

vi.mock('@/utils/auth', () => ({
  isRegistrationEnabled: vi.fn().mockResolvedValue(true),
}))

vi.mock('@/api/client', () => ({
  ApiError: class ApiError extends Error {
    constructor(message: string, public readonly code: string, public readonly status: number) {
      super(message)
      this.name = 'ApiError'
    }
  },
}))

import LoginPage from '@/pages/LoginPage.vue'

beforeEach(() => {
  setActivePinia(createPinia())
  loginMock.mockReset()
  verifyTwoFactorMock.mockReset()
  pushMock.mockReset()
})

describe('LoginPage', () => {
  it('renders the email and password inputs and a submit button', () => {
    const wrapper = mount(LoginPage, {
      global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
    })
    // Inputs are wrapped inside their <label> now (no id needed for a11y),
    // so select by `type` + `autocomplete` instead of duplicate-id literals.
    expect(wrapper.find('input[type="email"]').exists()).toBe(true)
    expect(wrapper.find('input[type="password"]').exists()).toBe(true)
    expect(wrapper.find('button[type="submit"]').exists()).toBe(true)
  })

  it('calls auth.login and navigates to dashboard on success', async () => {
    loginMock.mockResolvedValue('authenticated')
    const wrapper = mount(LoginPage, {
      global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
    })
    await wrapper.find('input[type="email"]').setValue('me@example.com')
    await wrapper.find('input[type="password"]').setValue('hunter2')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(loginMock).toHaveBeenCalledWith('me@example.com', 'hunter2')
    expect(pushMock).toHaveBeenCalledWith({ name: 'dashboard' })
  })

  it('waits for a second factor and accepts a recovery code', async () => {
    loginMock.mockResolvedValue('two-factor-required')
    verifyTwoFactorMock.mockResolvedValue(undefined)
    const wrapper = mount(LoginPage)
    await wrapper.find('input[type="email"]').setValue('me@example.com')
    await wrapper.find('input[type="password"]').setValue('secret')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(pushMock).not.toHaveBeenCalled()
    expect(wrapper.find('input[type="password"]').exists()).toBe(false)
    await wrapper.find('input[autocomplete="one-time-code"]').setValue(' recovery-code ')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(verifyTwoFactorMock).toHaveBeenCalledWith('recovery-code')
    expect(pushMock).toHaveBeenCalledWith({ name: 'dashboard' })
  })

  it('allows retrying invalid codes and returns to credentials when the challenge expires', async () => {
    const { ApiError } = await import('@/api/client')
    loginMock.mockResolvedValue('two-factor-required')
    verifyTwoFactorMock
      .mockRejectedValueOnce(new ApiError('invalid', 'INVALID_TWO_FACTOR_CODE', 422))
      .mockRejectedValueOnce(new ApiError('expired', 'TWO_FACTOR_CHALLENGE_EXPIRED', 422))
    const wrapper = mount(LoginPage)
    await wrapper.find('input[type="email"]').setValue('me@example.com')
    await wrapper.find('input[type="password"]').setValue('secret')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    await wrapper.find('input[autocomplete="one-time-code"]').setValue('123456')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toBe('Invalid authentication code.')
    expect(wrapper.find('input[autocomplete="one-time-code"]').exists()).toBe(true)
    await wrapper.find('input[autocomplete="one-time-code"]').setValue('654321')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toBe('Your sign-in challenge expired. Please sign in again.')
    expect(wrapper.find('input[type="password"]').exists()).toBe(true)
    expect((wrapper.find('input[type="password"]').element as HTMLInputElement).value).toBe('')
    expect(pushMock).not.toHaveBeenCalled()
  })

  it('returns to credentials when the challenge is cancelled', async () => {
    loginMock.mockResolvedValue('two-factor-required')
    const wrapper = mount(LoginPage)
    await wrapper.find('input[type="password"]').setValue('secret')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    await wrapper.find('button[type="button"]').trigger('click')
    expect((wrapper.find('input[type="password"]').element as HTMLInputElement).value).toBe('')
    expect(pushMock).not.toHaveBeenCalled()
  })

  it('surfaces the ApiError message on login failure', async () => {
    const { ApiError } = await import('@/api/client')
    loginMock.mockRejectedValueOnce(new ApiError('bad creds', 'UNKNOWN', 400))
    const wrapper = mount(LoginPage, {
      global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
    })
    await wrapper.find('input[type="email"]').setValue('me@example.com')
    await wrapper.find('input[type="password"]').setValue('wrong')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toBe('bad creds')
  })

  it('uses a generic fallback for non-ApiError rejections', async () => {
    loginMock.mockRejectedValueOnce(new Error('network'))
    const wrapper = mount(LoginPage, {
      global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
    })
    await wrapper.find('input[type="email"]').setValue('me@example.com')
    await wrapper.find('input[type="password"]').setValue('wrong')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').text()).toBe('An unexpected error occurred.')
  })
})
