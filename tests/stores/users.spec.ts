import { setActivePinia, createPinia } from 'pinia'
import { useUsersStore } from '@/stores/users'
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    constructor(
      public readonly code: string,
      message: string,
      public readonly status: number,
    ) {
      super(message)
    }
  },
}))

import { api, ApiError } from '@/api/client'
import type { ApiMock } from '../helpers/apiMock'
import type { User } from '@/types/user'

const mockApi = api as unknown as ApiMock

const mockUser: User = {
  id: 1,
  email: 'admin@example.com',
  username: 'admin',
  name: 'Admin',
  is_admin: true,
  roles: ['admin'],
  verified: true,
  created_at: '2026-01-01T00:00:00Z',
  registered: '2026-01-01T00:00:00Z',
  suspended: false,
}

describe('useUsersStore', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    setActivePinia(createPinia())
  })

  describe('fetchUsers', () => {
    it('fetches users and sets loading state', async () => {
      const paginatedResult = {
        users: [mockUser],
        current_page: 1,
        last_page: 1,
        per_page: 15,
        total: 1,
      }
      mockApi.get.mockResolvedValueOnce(paginatedResult)

      const store = useUsersStore()
      const result = await store.fetchUsers()

      expect(store.users).toEqual([mockUser])
      expect(store.loading).toBe(false)
      expect(result.users).toEqual([mockUser])
    })

    it('sets error on failure', async () => {
      mockApi.get.mockRejectedValueOnce(new ApiError('SERVER_ERROR', 'Failed to load', 500))

      const store = useUsersStore()
      await expect(store.fetchUsers()).rejects.toThrow(ApiError)
      expect(store.error).toBe('Failed to load')
    })

    it('fetches paginated users', async () => {
      const paginatedResult = {
        users: [mockUser, { ...mockUser, id: 2 }],
        current_page: 2,
        last_page: 3,
        per_page: 15,
        total: 42,
      }
      mockApi.get.mockResolvedValueOnce(paginatedResult)

      const store = useUsersStore()
      const result = await store.fetchUsers(2)

      expect(mockApi.get).toHaveBeenCalledWith('/users?page=2')
      expect(result.current_page).toBe(2)
      expect(result.total).toBe(42)
    })
  })

  describe('createUser', () => {
    it('keeps the created user and returns the email delivery status', async () => {
      mockApi.post.mockResolvedValueOnce({ user: mockUser, verification_email_sent: false })
      const store = useUsersStore()
      const result = await store.createUserWithStatus({ email: mockUser.email, password: 'password123' })
      expect(result.verification_email_sent).toBe(false)
      expect(store.users).toEqual([mockUser])
      expect(store.error).toBeNull()
    })

    it('forwards verification and group assignments to the creation endpoint', async () => {
      mockApi.post.mockResolvedValueOnce({ user: mockUser })
      const store = useUsersStore()
      const payload = { email: 'new@example.com', password: 'password123', verified: true, group_ids: [1, 2] }
      await store.createUser(payload)
      expect(mockApi.post).toHaveBeenCalledWith('/users', payload)
    })

    it('posts to /users and prepends to users list', async () => {
      mockApi.post.mockResolvedValueOnce({ user: mockUser })

      const store = useUsersStore()
      const result = await store.createUser({ email: 'admin@example.com', password: 'secret' })

      expect(mockApi.post).toHaveBeenCalledWith('/users', { email: 'admin@example.com', password: 'secret' })
      expect(store.users[0]).toEqual(mockUser)
      expect(result).toEqual(mockUser)
    })

    it('sets error and rethrows on failure', async () => {
      mockApi.post.mockRejectedValueOnce(new ApiError('VALIDATION_ERROR', 'Email already exists', 422))

      const store = useUsersStore()
      await expect(store.createUser({ email: 'dup@example.com', password: 'secret' })).rejects.toThrow(ApiError)
      expect(store.error).toBe('Email already exists')
    })
  })

  describe('createInvitation', () => {
    it('posts the email and returns the link credentials without adding a user', async () => {
      const invitation = { token: 'a'.repeat(64), expires_at: '2030-01-01T12:00:00Z' }
      mockApi.post.mockResolvedValueOnce(invitation)
      const store = useUsersStore()
      expect(await store.createInvitation('new@example.com')).toEqual(invitation)
      expect(mockApi.post).toHaveBeenCalledWith('/users/invitations', { email: 'new@example.com' }, { signal: expect.any(AbortSignal) })
      expect(store.users).toEqual([])
      expect(store.saving).toBe(false)
    })

    it('propagates errors and clears the saving state', async () => {
      mockApi.post.mockRejectedValueOnce(new ApiError('EMAIL_TAKEN', 'Email taken', 409))
      const store = useUsersStore()
      await expect(store.createInvitation('existing@example.com')).rejects.toThrow(ApiError)
      expect(store.error).toBeNull()
      expect(store.saving).toBe(false)
    })

    it('aborts and bounds an invitation request that never settles', async () => {
      vi.useFakeTimers()
      mockApi.post.mockReturnValueOnce(new Promise(() => {}))
      const store = useUsersStore()
      const request = store.createInvitation('new@example.com')
      const rejection = expect(request).rejects.toThrow('Invitation request timed out')
      const options = mockApi.post.mock.calls[0]?.[2] as { signal: AbortSignal }

      await vi.advanceTimersByTimeAsync(30_000)
      await rejection
      expect(options.signal.aborted).toBe(true)
      expect(store.saving).toBe(false)
    })

    it('treats a transport failure as an uncertain invitation outcome', async () => {
      mockApi.post.mockRejectedValueOnce(new TypeError('offline'))
      const store = useUsersStore()
      await expect(store.createInvitation('new@example.com')).rejects.toThrow('offline')
      expect(store.saving).toBe(false)
    })

    it('rejects a malformed successful invitation receipt', async () => {
      mockApi.post.mockResolvedValueOnce({ token: undefined, expires_at: 'not-a-date' })
      const store = useUsersStore()
      await expect(store.createInvitation('new@example.com')).rejects.toThrow('Invitation response was invalid')
      expect(store.saving).toBe(false)
    })
  })

  describe('updateUser', () => {
    it('patches user and updates in list', async () => {
      const updated = { ...mockUser, username: 'newname', is_admin: false }
      mockApi.patch.mockResolvedValueOnce({ user: updated })

      const store = useUsersStore()
      store.users = [mockUser]

      const result = await store.updateUser(1, { username: 'newname', is_admin: false })

      expect(mockApi.patch).toHaveBeenCalledWith('/users/1', { username: 'newname', is_admin: false })
      expect(store.users[0].username).toBe('newname')
      expect(store.users[0].is_admin).toBe(false)
      expect(result.username).toBe('newname')
    })

    it('replaces user in list when id matches', async () => {
      const otherUser = { ...mockUser, id: 99 }
      const updated = { ...mockUser, suspended: true }
      mockApi.patch.mockResolvedValueOnce({ user: updated })

      const store = useUsersStore()
      store.users = [otherUser, mockUser]

      await store.updateUser(1, { suspended: true })

      const updatedUser = store.users.find(u => u.id === 1)
      expect(updatedUser?.suspended).toBe(true)
    })
  })

  describe('deleteUser', () => {
    it('deletes from API and removes from users list', async () => {
      mockApi.delete.mockResolvedValueOnce(undefined)

      const store = useUsersStore()
      store.users = [mockUser, { ...mockUser, id: 2 }]

      await store.deleteUser(1)

      expect(mockApi.delete).toHaveBeenCalledWith('/users/1')
      expect(store.users).toHaveLength(1)
      expect(store.users[0].id).toBe(2)
    })
  })

  describe('grantRole', () => {
    it('posts to /users/{id}/roles and updates user in list', async () => {
      const withRole = { ...mockUser, roles: ['admin', 'editor'] }
      mockApi.post.mockResolvedValueOnce({ user: withRole })

      const store = useUsersStore()
      store.users = [mockUser]

      const result = await store.grantRole(1, 'editor')

      expect(mockApi.post).toHaveBeenCalledWith('/users/1/roles', { role: 'editor' })
      expect(store.users[0].roles).toContain('editor')
      expect(result.roles).toContain('editor')
    })

    it('falls back to the catalogue sentence on a non-ApiError rejection', async () => {
      mockApi.post.mockRejectedValueOnce(new Error('network exploded'))

      const store = useUsersStore()
      await expect(store.grantRole(1, 'editor')).rejects.toThrow('network exploded')

      expect(store.error).toBe('Failed to grant role.')
    })
  })

  describe('revokeRole', () => {
    it('deletes from /users/{id}/roles/{role} and updates user in list', async () => {
      const withoutAdmin = { ...mockUser, roles: [] }
      mockApi.delete.mockResolvedValueOnce({ user: withoutAdmin })

      const store = useUsersStore()
      store.users = [mockUser]

      const result = await store.revokeRole(1, 'admin')

      expect(mockApi.delete).toHaveBeenCalledWith('/users/1/roles/admin')
      expect(store.users[0].roles).not.toContain('admin')
      expect(result.roles).not.toContain('admin')
    })

    it('falls back to the catalogue sentence on a non-ApiError rejection', async () => {
      mockApi.delete.mockRejectedValueOnce(new Error('network exploded'))

      const store = useUsersStore()
      await expect(store.revokeRole(1, 'admin')).rejects.toThrow('network exploded')

      expect(store.error).toBe('Failed to revoke role.')
    })
  })
})

describe('additional users store coverage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    setActivePinia(createPinia())
  })

  it('setVerified patches the user and updates the list', async () => {
    const verified = { ...mockUser, verified: true }
    mockApi.patch.mockResolvedValueOnce({ user: verified })

    const store = useUsersStore()
    store.users = [mockUser]

    const result = await store.setVerified(1, true)

    expect(mockApi.patch).toHaveBeenCalledWith('/users/1', { verified: true })
    expect(store.users[0].verified).toBe(true)
    expect(result.verified).toBe(true)
  })

  it('setVerified sets error and rethrows on failure', async () => {
    mockApi.patch.mockRejectedValueOnce(new ApiError('ERR', 'Cannot verify', 400))

    const store = useUsersStore()

    await expect(store.setVerified(1, true)).rejects.toThrow(ApiError)
    expect(store.error).toBe('Cannot verify')
  })

  it('updateUser sets error and rethrows on non-ApiError', async () => {
    mockApi.patch.mockRejectedValueOnce(new Error('boom'))

    const store = useUsersStore()

    await expect(store.updateUser(1, { username: 'x' })).rejects.toThrow()
    expect(store.error).toBe('Failed to update user.')
  })

  it('deleteUser sets error and rethrows on failure', async () => {
    mockApi.delete.mockRejectedValueOnce(new ApiError('ERR', 'Cannot delete', 500))

    const store = useUsersStore()
    store.users = [mockUser]

    await expect(store.deleteUser(1)).rejects.toThrow(ApiError)
    expect(store.error).toBe('Cannot delete')
  })
})
