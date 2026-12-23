import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import TwoFactorSection from '@/components/profile/TwoFactorSection.vue'
import { api, ApiError } from '@/api/client'

vi.mock('@/api/client', () => ({
  ApiError: class extends Error {
    constructor(message: string, public readonly code: string, public readonly status: number) {
      super(message)
    }
  },
  api: { get: vi.fn(), post: vi.fn() },
}))

const get = vi.mocked(api.get)
const post = vi.mocked(api.post)

function button(wrapper: ReturnType<typeof mount>, text: string) {
  const found = wrapper.findAll('button').find((item) => item.text() === text)
  if (!found) throw new Error(`Button not found: ${text}`)
  return found
}

describe('TwoFactorSection', () => {
  beforeEach(() => {
    get.mockResolvedValue({ enabled: false })
  })

  afterEach(() => {
    vi.resetAllMocks()
    vi.unstubAllGlobals()
  })

  it('sets up an authenticator and reveals recovery codes only until dismissed', async () => {
    post.mockResolvedValueOnce({ secret: 'SECRET', uri: 'otpauth://totp/Spora:user?secret=SECRET' })
    post.mockResolvedValueOnce({ recovery_codes: ['first', 'second'] })
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const wrapper = mount(TwoFactorSection)
    await flushPromises()
    expect(get).toHaveBeenCalledWith('/auth/two-factor')
    await button(wrapper, 'Set up two-factor authentication').trigger('click')
    await wrapper.get('#two-factor-password').setValue('password')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(post).toHaveBeenNthCalledWith(1, '/auth/two-factor/setup', { password: 'password' })
    expect(wrapper.text()).toContain('SECRET')
    expect(wrapper.get('a').attributes('href')).toBe('otpauth://totp/Spora:user?secret=SECRET')
    await wrapper.get('#two-factor-code').setValue('123456')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(post).toHaveBeenNthCalledWith(2, '/auth/two-factor/enable', { code: '123456' })
    expect(wrapper.text()).toContain('first')
    expect(wrapper.text()).not.toContain('SECRET')
    await button(wrapper, 'Copy to clipboard').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('first\nsecond')
    await button(wrapper, 'Done').trigger('click')
    expect(wrapper.text()).not.toContain('first')
    expect(wrapper.text()).toContain('Two-factor authentication is enabled.')
    wrapper.unmount()
  })

  it('requires a password to disable and preserves enabled state on failure', async () => {
    get.mockResolvedValue({ enabled: true })
    post.mockRejectedValueOnce(new ApiError('Wrong password', 'INVALID_PASSWORD', 403))
    post.mockResolvedValueOnce({ enabled: false })
    const wrapper = mount(TwoFactorSection)
    await flushPromises()
    await button(wrapper, 'Disable two-factor authentication').trigger('click')
    await wrapper.get('#two-factor-password').setValue('wrong')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('Wrong password')
    expect(wrapper.get<HTMLInputElement>('#two-factor-password').element.value).toBe('')
    await wrapper.get('#two-factor-password').setValue('right')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(post).toHaveBeenLastCalledWith('/auth/two-factor/disable', { password: 'right' })
    expect(wrapper.text()).toContain('Two-factor authentication is disabled.')
    wrapper.unmount()
  })

  it('hides the optional section on older servers', async () => {
    get.mockRejectedValue(new ApiError('Not found', 'NOT_FOUND', 404))
    const wrapper = mount(TwoFactorSection)
    await flushPromises()
    expect(wrapper.find('section').exists()).toBe(false)
    wrapper.unmount()
  })

  it('offers retry for a load failure', async () => {
    get.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mount(TwoFactorSection)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Failed to load')
    await button(wrapper, 'Retry').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Two-factor authentication is disabled.')
    wrapper.unmount()
  })

  it('offers retry when the status response is malformed', async () => {
    get.mockResolvedValueOnce({ enabled: 'false' })
    const wrapper = mount(TwoFactorSection)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Failed to load')
    await button(wrapper, 'Retry').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Two-factor authentication is disabled.')
    wrapper.unmount()
  })

  it('clears setup data on cancel and rejects non-authenticator links', async () => {
    post.mockResolvedValue({ secret: 'SECRET', uri: 'https://example.com/SECRET' })
    const wrapper = mount(TwoFactorSection)
    await flushPromises()
    await button(wrapper, 'Set up two-factor authentication').trigger('click')
    await wrapper.get('#two-factor-password').setValue('password')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('a').exists()).toBe(false)
    await button(wrapper, 'Cancel').trigger('click')
    expect(wrapper.text()).not.toContain('SECRET')
    wrapper.unmount()
  })
})
