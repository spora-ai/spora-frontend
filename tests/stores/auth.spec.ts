import { setActivePinia, createPinia } from 'pinia'
import { useAuthStore } from '@/stores/auth'
import { describe, it, expect, beforeEach, vi } from 'vitest'

// Mock the api module
vi.mock('@/api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
  },
  ApiError: class extends Error {
    constructor(public readonly code: string, message: string, public readonly status: number) {
      super(message)
      this.name = 'ApiError'
    }
  },
}))

import { api } from '@/api/client'
import type { ApiMock } from '../helpers/apiMock'

const mockApi = api as unknown as ApiMock

describe('useAuthStore', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    setActivePinia(createPinia())
  })

  describe('init', () => {
    it('sets user from /auth/me on success', async () => {
      mockApi.get.mockResolvedValueOnce({ user: { id: 1, email: 'test@example.com' } })

      const store = useAuthStore()
      const promise = store.init()
      await promise

      expect(store.user).toEqual({ id: 1, email: 'test@example.com', roles: [] })
      expect(store.initialized).toBe(true)
    })

    it('sets user to null on 401 error', async () => {
      const { ApiError } = await import('@/api/client')
      mockApi.get.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 'Not logged in', 401))

      const store = useAuthStore()
      await store.init()

      expect(store.user).toBe(null)
      expect(store.initialized).toBe(true)
    })

    it('deduplicates concurrent init calls by calling API only once', async () => {
      let resolve: (v: unknown) => void
      const pendingPromise = new Promise((r) => { resolve = r })
      mockApi.get.mockReturnValue(pendingPromise)

      const store = useAuthStore()

      const initPromise = store.init()
      store.init()

      expect(mockApi.get).toHaveBeenCalledTimes(1)

      resolve!({ user: { id: 1, email: 'a@b.com' } })
      await initPromise

      expect(store.user).toEqual({ id: 1, email: 'a@b.com', roles: [] })
      expect(store.initialized).toBe(true)
    })
  })

  describe('login', () => {
    it('sets user on success', async () => {
      mockApi.post.mockResolvedValueOnce({ user: { id: 1, email: 'test@example.com' } })

      const store = useAuthStore()
      const result = await store.login('test@example.com', 'password')

      expect(mockApi.post).toHaveBeenCalledWith('/auth/login', {
        email: 'test@example.com',
        password: 'password',
      })
      expect(store.user).toEqual({ id: 1, email: 'test@example.com', roles: [] })
      expect(result).toBe('authenticated')
    })

    it('keeps the session unauthenticated until the second factor succeeds', async () => {
      mockApi.post
        .mockResolvedValueOnce({ two_factor_required: true })
        .mockResolvedValueOnce({ user: { id: 1, email: 'test@example.com' }, csrf_token: 'csrf' })
      const store = useAuthStore()
      expect(await store.login('test@example.com', 'password')).toBe('two-factor-required')
      expect(store.user).toBeNull()
      expect(store.csrfToken).toBeNull()
      await store.verifyTwoFactor('recovery-code')
      expect(mockApi.post).toHaveBeenLastCalledWith('/auth/login/two-factor', { code: 'recovery-code' })
      expect(store.user).toEqual({ id: 1, email: 'test@example.com', roles: [] })
      expect(store.csrfToken).toBe('csrf')
      expect(store.initialized).toBe(true)
    })

    it('does not establish a session when verification fails', async () => {
      mockApi.post
        .mockResolvedValueOnce({ two_factor_required: true })
        .mockRejectedValueOnce(new Error('invalid code'))
      const store = useAuthStore()
      await store.login('test@example.com', 'password')
      await expect(store.verifyTwoFactor('123456')).rejects.toThrow('invalid code')
      expect(store.user).toBeNull()
      expect(store.csrfToken).toBeNull()
    })
  })

  describe('logout', () => {
    it('clears user state optimistically', async () => {
      const store = useAuthStore()
      store.user = { id: 1, email: 'test@example.com', username: 'u', name: 'U', is_admin: false, roles: [], verified: true }
      store.initialized = true

      mockApi.post.mockResolvedValueOnce(undefined)

      await store.logout()

      expect(store.user).toBe(null)
      expect(store.initialized).toBe(false)
      expect(mockApi.post).toHaveBeenCalledTimes(1)
      expect(mockApi.post.mock.calls[0][0]).toBe('/auth/logout')
    })

    it('keeps user and csrfToken in store while the API call is in flight, then clears them', async () => {
      // Regression: token is read by injectCsrfIfNeeded at request time.
      const store = useAuthStore()
      store.user = { id: 1, email: 'test@example.com', username: 'u', name: 'U', is_admin: false, roles: [], verified: true }
      store.csrfToken = 'live-csrf-token'
      store.initialized = true

      let capturedUser: unknown
      let capturedCsrf: unknown
      mockApi.post.mockImplementationOnce(async () => {
        // Snapshot the store at the moment the request fires.
        capturedUser = store.user
        capturedCsrf = store.csrfToken
        return undefined
      })

      await store.logout()

      expect(mockApi.post).toHaveBeenCalledTimes(1)
      expect(mockApi.post.mock.calls[0][0]).toBe('/auth/logout')
      // Token + user must still be present so the API client can attach the header.
      expect(capturedUser).toEqual({ id: 1, email: 'test@example.com', username: 'u', name: 'U', is_admin: false, roles: [], verified: true })
      expect(capturedCsrf).toBe('live-csrf-token')
      // ...and cleared afterwards.
      expect(store.user).toBe(null)
      expect(store.csrfToken).toBe(null)
      expect(store.initialized).toBe(false)
    })

    it('clears user state even if the API call rejects', async () => {
      const store = useAuthStore()
      store.user = { id: 1, email: 'test@example.com', username: 'u', name: 'U', is_admin: false, roles: [], verified: true }
      store.csrfToken = 'live-csrf-token'
      store.initialized = true

      mockApi.post.mockRejectedValueOnce(new Error('network down'))

      await store.logout()

      expect(store.user).toBe(null)
      expect(store.csrfToken).toBe(null)
      expect(store.initialized).toBe(false)
    })

    it('preserves the local session when confirmed logout fails', async () => {
      const store = useAuthStore()
      store.user = { id: 1, email: 'test@example.com', username: 'u', name: 'U', is_admin: false, roles: [], verified: true }
      store.csrfToken = 'live-csrf-token'
      store.initialized = true
      mockApi.post.mockRejectedValueOnce(new Error('network down'))

      await expect(store.logoutConfirmed()).rejects.toThrow('network down')

      expect(store.user?.id).toBe(1)
      expect(store.csrfToken).toBe('live-csrf-token')
      expect(store.initialized).toBe(true)
    })

    it.each(['receipt', 'already signed out'] as const)('clears the session after Core confirms logout via %s', async (outcome) => {
      const store = useAuthStore()
      store.user = { id: 1, email: 'test@example.com', username: 'u', name: 'U', is_admin: false, roles: [], verified: true }
      store.csrfToken = 'live-csrf-token'
      store.initialized = true
      if (outcome === 'receipt') mockApi.post.mockResolvedValueOnce({ logged_out: true })
      else {
        const { ApiError } = await import('@/api/client')
        mockApi.post.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 'Not logged in', 401))
      }

      await store.logoutConfirmed()

      expect(store.user).toBe(null)
      expect(store.csrfToken).toBe(null)
      expect(store.initialized).toBe(false)
      expect(mockApi.post).toHaveBeenCalledWith('/auth/logout', undefined, { suppressSessionExpired: true })
    })
  })

  describe('register', () => {
    it('calls POST /auth/register and returns user info without setting user (pending verification)', async () => {
      const mockUser = { id: 2, email: 'new@example.com' }
      mockApi.post.mockResolvedValueOnce({ user: { id: 2, email: 'new@example.com' } })

      const store = useAuthStore()
      const result = await store.register('new@example.com', 'password123', 'password123', 'New User')

      expect(mockApi.post).toHaveBeenCalledWith('/auth/register', {
        email: 'new@example.com',
        password: 'password123',
        confirm_password: 'password123',
        display_name: 'New User'
      })
      expect(result).toEqual(mockUser)
      expect(store.user).toBeNull() // User is NOT logged in — must verify email first
    })
  })

  describe('resendVerification', () => {
    it('calls POST /auth/verification/resend with email', async () => {
      mockApi.post.mockResolvedValueOnce(undefined)

      const store = useAuthStore()
      await store.resendVerification('new@example.com')

      expect(mockApi.post).toHaveBeenCalledWith('/auth/verification/resend', {
        email: 'new@example.com',
      })
    })
  })

  describe('forgotPassword', () => {
    it('calls POST /auth/forgot-password with email', async () => {
      mockApi.post.mockResolvedValueOnce(undefined)

      const store = useAuthStore()
      await store.forgotPassword('test@example.com')

      expect(mockApi.post).toHaveBeenCalledWith('/auth/forgot-password', {
        email: 'test@example.com',
      })
    })
  })

  describe('changeEmail', () => {
    it('calls POST /auth/email/change-request with email', async () => {
      mockApi.post.mockResolvedValueOnce(undefined)

      const store = useAuthStore()
      await store.changeEmail('newemail@example.com')

      expect(mockApi.post).toHaveBeenCalledWith('/auth/email/change-request', {
        email: 'newemail@example.com',
      })
    })
  })

  describe('refresh', () => {
    it('pulls the current session from /auth/me and updates the user', async () => {
      mockApi.get.mockResolvedValueOnce({
        user: { id: 7, email: 'fresh@example.com', name: 'Fresh' },
        csrf_token: 'tok-3',
      })

      const store = useAuthStore()
      await store.refresh()

      expect(mockApi.get).toHaveBeenCalledWith('/auth/me')
      expect(store.user).toEqual({ id: 7, email: 'fresh@example.com', name: 'Fresh', roles: [] })
      expect(store.csrfToken).toBe('tok-3')
      expect(store.initialized).toBe(true)
    })

    it('clears the user on 401', async () => {
      const { ApiError } = await import('@/api/client')
      mockApi.get.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 'Not logged in', 401))

      const store = useAuthStore()
      await store.refresh()

      expect(store.user).toBe(null)
      expect(store.csrfToken).toBe(null)
      expect(store.initialized).toBe(true)
    })
  })

  describe('verifyEmail', () => {
    it('returns the typed response from GET /auth/verify/:selector?token=...', async () => {
      const response = {
        kind: 'signup',
        old_email: null,
        new_email: 'fresh@example.com',
        message: 'Email verified successfully.',
      }
      mockApi.get.mockResolvedValueOnce(response)

      const store = useAuthStore()
      const result = await store.verifyEmail('sel-1', 'tok-1')

      expect(mockApi.get).toHaveBeenCalledWith('/auth/verify/sel-1?token=tok-1')
      expect(result).toEqual(response)
    })

    it('re-fetches /auth/me on kind=change so the local user record is in sync', async () => {
      mockApi.get
        .mockResolvedValueOnce({
          kind: 'change',
          old_email: 'old@example.com',
          new_email: 'new@example.com',
          message: 'Email address changed successfully.',
        })
        .mockResolvedValueOnce({
          user: { id: 1, email: 'new@example.com', name: 'X' },
          csrf_token: 'tok-r',
        })

      const store = useAuthStore()
      const result = await store.verifyEmail('sel-2', 'tok-2')

      expect(result.kind).toBe('change')
      expect(mockApi.get).toHaveBeenCalledTimes(2)
      expect(mockApi.get).toHaveBeenNthCalledWith(2, '/auth/me')
      expect(store.user?.email).toBe('new@example.com')
    })

    it('does not clear the session when /auth/me fails after a successful email-change verify', async () => {
      // Regression: a transient /auth/me failure immediately after a
      // successful /auth/verify (kind=change) must not log the user out —
      // the address change is already committed server-side.
      mockApi.get
        .mockResolvedValueOnce({
          kind: 'change',
          old_email: 'old@example.com',
          new_email: 'new@example.com',
          message: 'Email address changed successfully.',
        })
        .mockRejectedValueOnce(new Error('network down'))

      const store = useAuthStore()
      store.user = { id: 1, email: 'old@example.com', username: 'u', name: 'U', is_admin: false, roles: [], verified: true }
      store.csrfToken = 'tok-live'
      store.initialized = true

      const result = await store.verifyEmail('sel-x', 'tok-x')

      expect(result.kind).toBe('change')
      expect(store.user?.email).toBe('old@example.com')
      expect(store.csrfToken).toBe('tok-live')
      expect(store.initialized).toBe(true)
    })

    it('does not re-fetch /auth/me on kind=signup', async () => {
      mockApi.get.mockResolvedValueOnce({
        kind: 'signup',
        old_email: null,
        new_email: 'fresh@example.com',
        message: 'Email verified successfully.',
      })

      const store = useAuthStore()
      await store.verifyEmail('sel-3', 'tok-3')

      expect(mockApi.get).toHaveBeenCalledTimes(1)
    })
  })

  describe('changePassword', () => {
    it('calls PATCH /auth/password with correct body', async () => {
      mockApi.patch.mockResolvedValueOnce({ message: 'Password updated' })

      const store = useAuthStore()
      await store.changePassword('oldPass123', 'newPass456')

      expect(mockApi.patch).toHaveBeenCalledWith('/auth/password', {
        current_password: 'oldPass123',
        new_password: 'newPass456',
      })
    })
  })

  describe('updateAccount', () => {
    it('calls PATCH /auth/account and updates user', async () => {
      mockApi.patch.mockResolvedValueOnce({
        user: { id: 1, email: 'test@example.com', name: 'newname' },
      })

      const store = useAuthStore()
      await store.updateAccount('newname')

      expect(mockApi.patch).toHaveBeenCalledWith('/auth/account', { name: 'newname' })
      expect(store.user).toEqual({ id: 1, email: 'test@example.com', name: 'newname', roles: [] })
    })
  })

  describe('profile picture', () => {
    it('uploadProfilePicture calls the API and patches the store from the response', async () => {
      const picture = {
        kind: 'image' as const,
        archetype: null,
        variant_key: null,
        palette_key: null,
        fg_color: null,
        bg_color: null,
        image_url: '/api/v1/users/1/picture',
        image_updated_at: '2026-09-23T10:00:00+00:00',
      }
      vi.spyOn(await import('@/api/me'), 'uploadMyProfilePicture').mockResolvedValueOnce(picture)

      const store = useAuthStore()
      store.user = { id: 1, email: 'a@b.c', username: 'u', name: 'U', is_admin: false, roles: [], verified: true, profile_picture: null }
      const file = new File([new Uint8Array([0])], 'avatar.png', { type: 'image/png' })

      await store.uploadProfilePicture(file)

      expect(store.user?.profile_picture).toEqual(picture)
    })

    it('deleteProfilePicture calls the API and clears the store picture', async () => {
      vi.spyOn(await import('@/api/me'), 'deleteMyProfilePicture').mockResolvedValueOnce(undefined)

      const store = useAuthStore()
      store.user = {
        id: 1,
        email: 'a@b.c',
        username: 'u',
        name: 'A',
        is_admin: false,
        roles: [],
        verified: true,
        profile_picture: {
          kind: 'image',
          archetype: null,
          variant_key: null,
          palette_key: null,
          fg_color: null,
          bg_color: null,
          image_url: '/api/v1/users/1/picture',
          image_updated_at: '2026-09-23T10:00:00+00:00',
        },
      }

      await store.deleteProfilePicture()

      expect(store.user?.profile_picture).toBeNull()
    })

    it('console and creation helpers derive from is_admin and roles', async () => {
      const store = useAuthStore()
      store.user = null
      expect(store.canAccessConsole).toBe(false)
      expect(store.canCreateGroup).toBe(false)
      expect(store.canCreateAgent).toBe(false)

      store.user = { id: 1, email: 'a@x', username: 'a', name: 'A', is_admin: true, roles: [], verified: true }
      expect(store.canAccessConsole).toBe(true)
      expect(store.canCreateGroup).toBe(true)
      expect(store.canCreateAgent).toBe(true)

      store.user = { id: 2, email: 'b@x', username: 'b', name: 'B', is_admin: false, roles: ['CONSOLE'], verified: true }
      expect(store.canAccessConsole).toBe(true)
      expect(store.canCreateGroup).toBe(false)
      expect(store.canCreateAgent).toBe(false)

      store.user = { id: 3, email: 'c@x', username: 'c', name: 'C', is_admin: false, roles: ['CREATE_GROUP', 'CREATE_AGENT'], verified: true }
      expect(store.canAccessConsole).toBe(false)
      expect(store.canCreateGroup).toBe(true)
      expect(store.canCreateAgent).toBe(true)
    })

    it('uploadProfilePicture is a no-op on the store when the user is null', async () => {
      const picture = {
        kind: 'image' as const,
        archetype: null,
        variant_key: null,
        palette_key: null,
        fg_color: null,
        bg_color: null,
        image_url: '/api/v1/users/1/picture',
        image_updated_at: '2026-09-23T10:00:00+00:00',
      }
      vi.spyOn(await import('@/api/me'), 'uploadMyProfilePicture').mockResolvedValueOnce(picture)

      const store = useAuthStore()
      store.user = null

      await store.uploadProfilePicture(new File([new Uint8Array([0])], 'x.png', { type: 'image/png' }))

      expect(store.user).toBeNull()
    })
  })
})
