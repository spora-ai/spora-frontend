import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { reactive } from 'vue'
import AcceptInvitationPage from '@/pages/AcceptInvitationPage.vue'
import { api, ApiError } from '@/api/client'

vi.mock('@/api/client', () => ({
  ApiError: class extends Error {
    constructor(message: string, public readonly code: string, public readonly status: number) {
      super(message)
    }
  },
  api: { post: vi.fn() },
}))

const authMock = reactive({ user: null as { id: number } | null, logout: vi.fn(), logoutConfirmed: vi.fn() })
vi.mock('@/stores/auth', () => ({ useAuthStore: () => authMock }))

const token = 'a'.repeat(64)
const post = vi.mocked(api.post)

async function mountPage(url: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/invite', name: 'accept-invitation', component: AcceptInvitationPage },
      { path: '/login', name: 'login', component: { template: '<div />' } },
      { path: '/dashboard', name: 'dashboard', component: { template: '<div />' } },
    ],
  })
  await router.push(url)
  const wrapper = mount(AcceptInvitationPage, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

async function fillForm(wrapper: Awaited<ReturnType<typeof mountPage>>['wrapper'], confirmation = 'Password123!') {
  await wrapper.get('input[type="text"]').setValue(' Jane Doe ')
  const passwords = wrapper.findAll('input[type="password"]')
  await passwords[0]!.setValue('Password123!')
  await passwords[1]!.setValue(confirmation)
}

function deferred() {
  let resolve!: (value: unknown) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<unknown>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

describe('AcceptInvitationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.user = null
  })

  afterEach(() => vi.restoreAllMocks())

  it('rejects missing, malformed and query-string tokens without calling the API', async () => {
    for (const url of ['/invite', '/invite?token=' + token, '/invite#token=bad', '/invite#token=' + 'A'.repeat(64)]) {
      const { wrapper } = await mountPage(url)
      expect(wrapper.get('[role="alert"]').text()).toContain('invalid or has expired')
      expect(wrapper.find('form').exists()).toBe(false)
      wrapper.unmount()
    }
    expect(post).not.toHaveBeenCalled()
  })

  it('removes the fragment and submits only the invitation details, then offers sign in', async () => {
    post.mockResolvedValueOnce({ user: { id: 1, email: 'jane@example.com' } })
    const { wrapper, router } = await mountPage('/invite#token=' + token)
    expect(router.currentRoute.value.fullPath).toBe('/invite')
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(post).toHaveBeenCalledWith('/auth/invitations/accept', {
      token,
      display_name: 'Jane Doe',
      password: 'Password123!',
      confirm_password: 'Password123!',
    })
    expect(wrapper.text()).toContain('Invitation accepted')
    expect(wrapper.get('output').text()).toContain('Your account is ready')
    expect(wrapper.get('a').attributes('href')).toBe('/login')
    wrapper.unmount()
  })

  it('validates matching passwords before submitting', async () => {
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper, 'different')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toContain('Passwords do not match')
    expect(post).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('rejects passwords that are too short after trimming', async () => {
    const { wrapper } = await mountPage('/invite#token=' + token)
    await wrapper.get('input[type="text"]').setValue('Jane')
    for (const input of wrapper.findAll('input[type="password"]')) {
      await input.setValue('    abc ')
    }
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toContain('at least 8 characters')
    expect(post).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('keeps the existing session until the user explicitly signs out', async () => {
    const replaceLocation = vi.spyOn(window.location, 'replace').mockImplementation(() => {})
    authMock.user = { id: 2 }
    authMock.logoutConfirmed.mockImplementationOnce(async () => { authMock.user = null })
    post.mockResolvedValueOnce({ user: { id: 1, email: 'jane@example.com' } })
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(authMock.logoutConfirmed).not.toHaveBeenCalled()
    expect(wrapper.get('a').attributes('href')).toBe('/dashboard')
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(authMock.logoutConfirmed).toHaveBeenCalledOnce()
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/login')
    wrapper.unmount()
  })

  it('stays on the invitation success screen and allows retry when sign-out fails', async () => {
    const replaceLocation = vi.spyOn(window.location, 'replace').mockImplementation(() => {})
    authMock.user = { id: 2 }
    authMock.logoutConfirmed.mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(async () => { authMock.user = null })
    post.mockResolvedValueOnce({ user: { id: 1, email: 'jane@example.com' } })
    const { wrapper, router } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('accept-invitation')
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(authMock.user).toEqual({ id: 2 })
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not sign out')

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(authMock.logoutConfirmed).toHaveBeenCalledTimes(2)
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/login')
    wrapper.unmount()
  })

  it('offers the dashboard for an invalid link when already signed in', async () => {
    authMock.user = { id: 2 }
    const { wrapper } = await mountPage('/invite')
    expect(wrapper.get('a').attributes('href')).toBe('/dashboard')
    expect(authMock.logoutConfirmed).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('reports server-side validation failures', async () => {
    post.mockRejectedValueOnce(new ApiError('Invalid', 'VALIDATION_ERROR', 422))
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('check your details')
    wrapper.unmount()
  })

  it('preserves a pending acceptance when the same invitation opens again', async () => {
    const pending = deferred()
    post.mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await router.push('/invite#token=' + token)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/invite')
    expect(wrapper.get<HTMLInputElement>('input[type="text"]').element.value).toBe(' Jane Doe ')
    expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
    pending.resolve({ user: { id: 1, email: 'jane@example.com' } })
    await flushPromises()
    expect(wrapper.text()).toContain('Invitation accepted')
    expect(post).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it.each(['success', 'invalid', 'failure'] as const)('ignores a replaced invitation’s %s response', async (outcome) => {
    const first = deferred()
    const second = deferred()
    post.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { wrapper, router } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    const nextToken = 'b'.repeat(64)
    await router.push('/invite#token=' + nextToken)
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('input[type="text"]').element.value).toBe('')
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    expect(post).toHaveBeenLastCalledWith('/auth/invitations/accept', expect.objectContaining({ token: nextToken }))
    if (outcome === 'success') first.resolve({ user: { id: 1, email: 'jane@example.com' } })
    else if (outcome === 'invalid') first.reject(new ApiError('Invalid', 'INVALID_INVITATION', 422))
    else first.reject(new Error('offline'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('Invitation accepted')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
    second.resolve({ user: { id: 2, email: 'jane@example.com' } })
    await flushPromises()
    expect(wrapper.text()).toContain('Invitation accepted')
    wrapper.unmount()
  })

  it('discards an invalid invitation after the server rejects it', async () => {
    post.mockRejectedValueOnce(new ApiError('Invalid', 'INVALID_INVITATION', 422))
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('invalid or has expired')
    expect(wrapper.find('form').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows an existing-account error without signing in', async () => {
    post.mockRejectedValueOnce(new ApiError('Taken', 'EMAIL_TAKEN', 409))
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('already exists')
    wrapper.unmount()
  })

  it.each([
    new Error('offline'),
    new ApiError('Timeout', 'TIMEOUT', 408),
    new ApiError('Unavailable', 'SERVER_ERROR', 503),
    new ApiError('Malformed response', 'INVALID_JSON', 200),
  ])('shows sign-in recovery guidance after an ambiguous acceptance outcome: %s', async (failure) => {
    post.mockRejectedValueOnce(failure)
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('could not confirm whether this invitation was accepted')
    expect(wrapper.get('a[href="/login"]').text()).toBe('Sign in')
    expect(wrapper.find('form').exists()).toBe(true)
    expect(post).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('treats a malformed successful response as an ambiguous acceptance', async () => {
    post.mockResolvedValueOnce({ user: { id: 1 } })
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('could not confirm whether this invitation was accepted')
    expect(wrapper.get('a[href="/login"]').text()).toBe('Sign in')
    expect(wrapper.find('form').exists()).toBe(true)
    wrapper.unmount()
  })

  it('offers sign-out and sign-in recovery to an already signed-in user', async () => {
    const replaceLocation = vi.spyOn(window.location, 'replace').mockImplementation(() => {})
    authMock.user = { id: 2 }
    authMock.logoutConfirmed.mockImplementationOnce(async () => { authMock.user = null })
    post.mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.findAll('button').some((button) => button.text() === 'Sign out and sign in')).toBe(true)
    await wrapper.findAll('button').find((button) => button.text() === 'Sign out and sign in')!.trigger('click')
    await flushPromises()
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith('/login')
    wrapper.unmount()
  })

  it.each(['INVALID_INVITATION', 'EMAIL_TAKEN'] as const)(
    'keeps sign-in recovery guidance when a retry after ambiguity returns %s',
    async (code) => {
      post.mockRejectedValueOnce(new Error('offline'))
        .mockRejectedValueOnce(new ApiError('Rejected', code, code === 'EMAIL_TAKEN' ? 409 : 422))
      const { wrapper } = await mountPage('/invite#token=' + token)
      await fillForm(wrapper)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(wrapper.get('[role="alert"]').text()).toContain('could not confirm whether this invitation was accepted')

      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(wrapper.get('[role="alert"]').text()).toContain('could not confirm whether this invitation was accepted')
      expect(wrapper.findAll('a[href="/login"]').some((link) => link.text() === 'Sign in')).toBe(true)
      expect(wrapper.find('form').exists()).toBe(false)
      expect(post).toHaveBeenCalledTimes(2)
      wrapper.unmount()
    },
  )

  it('clears ambiguous acceptance recovery when a different invitation replaces the token', async () => {
    post.mockRejectedValueOnce(new Error('offline'))
    const { wrapper, router } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('could not confirm whether this invitation was accepted')

    const nextToken = 'b'.repeat(64)
    await router.push('/invite#token=' + nextToken)
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('form').exists()).toBe(true)
    await fillForm(wrapper)
    post.mockRejectedValueOnce(new ApiError('Expired', 'INVALID_INVITATION', 422))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('invalid or has expired')
    expect(wrapper.get('[role="alert"]').text()).not.toContain('could not confirm')
    wrapper.unmount()
  })

  it('shows the ordinary expired invitation message without prior ambiguity', async () => {
    post.mockRejectedValueOnce(new ApiError('Expired', 'INVALID_INVITATION', 422))
    const { wrapper } = await mountPage('/invite#token=' + token)
    await fillForm(wrapper)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('invalid or has expired')
    wrapper.unmount()
  })
})
