/**
 * users store — admin user management.
 */

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api, ApiError } from '@/api/client'
import { i18n } from '@/i18n'
import type { User, PaginatedUsers, CreateUserPayload, UpdateUserPayload } from '@/types/user'

interface CreateUserResponse {
  user: User
  verification_email_sent?: boolean
}

const INVITATION_REQUEST_TIMEOUT_MS = 30_000

export const useUsersStore = defineStore('users', () => {
  const users = ref<User[]>([])
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)

  // The /users endpoint returns a flat envelope matching PaginatedUsers.
  // The api client auto-unwraps {data: ...} envelopes (see api/client.ts),
  // so we read the unwrapped object directly — adding a second `.data`
  // access here would return undefined and crash the Users page render.
  async function fetchUsers(page = 1): Promise<PaginatedUsers> {
    loading.value = true
    error.value = null
    try {
      const result = await api.get<PaginatedUsers>(`/users?page=${page}`)
      users.value = result.users
      return result
    } catch (e) {
      error.value = e instanceof ApiError ? e.message : i18n.global.t('Failed to load users.')
      throw e
    } finally {
      loading.value = false
    }
  }

  async function createUserWithStatus(payload: CreateUserPayload): Promise<CreateUserResponse> {
    saving.value = true
    error.value = null
    try {
      const result = await api.post<CreateUserResponse>('/users', payload)
      users.value.unshift(result.user)
      return result
    } catch (e) {
      error.value = e instanceof ApiError ? e.message : i18n.global.t('Failed to create user.')
      throw e
    } finally {
      saving.value = false
    }
  }

  async function createUser(payload: CreateUserPayload): Promise<User> {
    return (await createUserWithStatus(payload)).user
  }

  async function createInvitation(email: string): Promise<{ token: string; expires_at: string }> {
    saving.value = true
    const controller = new AbortController()
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort()
        reject(new Error('Invitation request timed out'))
      }, INVITATION_REQUEST_TIMEOUT_MS)
    })
    try {
      const result = await Promise.race([
        api.post<{ token: string; expires_at: string }>('/users/invitations', { email }, { signal: controller.signal }),
        timeout,
      ])
      if (typeof result?.token !== 'string' || !/^[a-f0-9]{64}$/.test(result.token)
        || typeof result.expires_at !== 'string' || !Number.isFinite(Date.parse(result.expires_at))) {
        throw new Error('Invitation response was invalid')
      }
      return result
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId)
      saving.value = false
    }
  }

  async function updateUser(id: number, data: UpdateUserPayload): Promise<User> {
    saving.value = true
    error.value = null
    try {
      const result = await api.patch<{ user: User }>(`/users/${id}`, data)
      const idx = users.value.findIndex((u) => u.id === id)
      if (idx !== -1) users.value[idx] = result.user
      return result.user
    } catch (e) {
      error.value = e instanceof ApiError ? e.message : i18n.global.t('Failed to update user.')
      throw e
    } finally {
      saving.value = false
    }
  }

  async function deleteUser(id: number): Promise<void> {
    saving.value = true
    error.value = null
    try {
      await api.delete(`/users/${id}`)
      users.value = users.value.filter((u) => u.id !== id)
    } catch (e) {
      error.value = e instanceof ApiError ? e.message : i18n.global.t('Failed to delete user.')
      throw e
    } finally {
      saving.value = false
    }
  }

  async function grantRole(id: number, role: string): Promise<User> {
    saving.value = true
    error.value = null
    try {
      const result = await api.post<{ user: User }>(`/users/${id}/roles`, { role })
      const idx = users.value.findIndex((u) => u.id === id)
      if (idx !== -1) users.value[idx] = result.user
      return result.user
    } catch (e) {
      error.value = e instanceof ApiError ? e.message : i18n.global.t('Failed to grant role.')
      throw e
    } finally {
      saving.value = false
    }
  }

  async function revokeRole(id: number, role: string): Promise<User> {
    saving.value = true
    error.value = null
    try {
      const result = await api.delete<{ user: User }>(`/users/${id}/roles/${role}`)
      const idx = users.value.findIndex((u) => u.id === id)
      if (idx !== -1) users.value[idx] = result.user
      return result.user
    } catch (e) {
      error.value = e instanceof ApiError ? e.message : i18n.global.t('Failed to revoke role.')
      throw e
    } finally {
      saving.value = false
    }
  }

  async function setVerified(id: number, verified: boolean): Promise<User> {
    saving.value = true
    error.value = null
    try {
      const result = await api.patch<{ user: User }>(`/users/${id}`, { verified })
      const idx = users.value.findIndex((u) => u.id === id)
      if (idx !== -1) users.value[idx] = result.user
      return result.user
    } catch (e) {
      error.value = e instanceof ApiError ? e.message : i18n.global.t('Failed to update verification status.')
      throw e
    } finally {
      saving.value = false
    }
  }

  return { users, loading, saving, error, fetchUsers, createUser, createUserWithStatus, createInvitation, updateUser, deleteUser, grantRole, revokeRole, setVerified }
})
