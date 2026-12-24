import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api, ApiError } from '@/api/client'
import { deleteMyProfilePicture, uploadMyProfilePicture } from '@/api/me'
import { log } from '@/utils/logger'
import type { AuthVerifyResponse } from '@/types/auth'
import type { ProfilePicture } from '@/types/profilePicture'
import type { User } from '@/types/user'

export { type User }
export { type AuthVerifyResponse } from '@/types/auth'

/**
 * Manages authentication: session init, login, logout, registration,
 * password/email changes, and CSRF token handling.
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const csrfToken = ref<string | null>(null)
  const initialized = ref(false)
  const initError = ref<Error | null>(null)

  function normalizeUser(raw: User | null): User | null {
    if (raw === null) return null
    const roles: string[] = raw.roles ? [...raw.roles] : []
    if (raw.is_admin && !roles.includes('ADMIN')) roles.push('ADMIN')
    return { ...raw, roles }
  }

  /**
   * Console access: ADMIN implies it, mirroring `normalizeUser`'s ADMIN
   * injection and the server's `canAccessConsole()`. The router guard and
   * any navigation chrome read this single derivation.
   */
  const canAccessConsole = computed<boolean>(
    () => user.value !== null && (user.value.is_admin || user.value.roles.includes('CONSOLE')),
  )

  /** Create-group permission: ADMIN implies it, mirroring the server's `canCreateGroup()`. */
  const canCreateGroup = computed<boolean>(
    () => user.value !== null && (user.value.is_admin || user.value.roles.includes('CREATE_GROUP')),
  )

  /** Create-agent permission: ADMIN implies it, mirroring the server's `canCreateAgent()`. */
  const canCreateAgent = computed<boolean>(
    () => user.value !== null && (user.value.is_admin || user.value.roles.includes('CREATE_AGENT')),
  )

  let initPromise: Promise<void> | null = null

  interface MeResponse {
    user: User
    csrf_token?: string
  }

  interface TwoFactorChallenge {
    two_factor_required: true
  }

  function establishSession(res: MeResponse): void {
    user.value = normalizeUser(res.user)
    csrfToken.value = res.csrf_token ?? null
    initialized.value = true
  }

  /**
   * Pull the current session from `GET /auth/me`. Throws on any non-2xx —
   * callers are responsible for either surfacing the failure (refresh) or
   * tolerating it (verifyEmail, where a hiccup must not log the user out
   * after their email change has already been confirmed server-side).
   */
  async function fetchMe(): Promise<MeResponse> {
    return api.get<MeResponse>('/auth/me')
  }

  /**
   * Pull the current session from `GET /auth/me` and update the local store.
   * Safe to call at any time — does not dedupe. On 401 the user is cleared
   * silently; any other failure surfaces as `initError`.
   */
  async function refresh(): Promise<void> {
    initError.value = null
    try {
      const res = await fetchMe()
      user.value = normalizeUser(res.user)
      csrfToken.value = res.csrf_token ?? null
    } catch (e) {
      user.value = null
      csrfToken.value = null
      const isUnauthenticated = e instanceof ApiError && e.status === 401
      if (!isUnauthenticated) {
        initError.value = e instanceof Error ? e : new Error(String(e))
      }
    } finally {
      initialized.value = true
    }
  }

  /** Called once on app boot to restore session from the server cookie. */
  function init(): Promise<void> {
    if (initPromise !== null) return initPromise

    initPromise = (async () => {
      await refresh()
      if (initError.value !== null) {
        initPromise = null
      }
    })()

    return initPromise
  }

  async function login(email: string, password: string): Promise<'authenticated' | 'two-factor-required'> {
    const res = await api.post<MeResponse | TwoFactorChallenge>('/auth/login', { email, password })
    if ('two_factor_required' in res && res.two_factor_required) {
      user.value = null
      csrfToken.value = null
      return 'two-factor-required'
    }
    establishSession(res as MeResponse)
    return 'authenticated'
  }

  async function verifyTwoFactor(code: string): Promise<void> {
    const res = await api.post<MeResponse>('/auth/login/two-factor', { code })
    establishSession(res)
  }

  /**
   * Register a new user account.
   * Does NOT log the user in — caller must handle the "verify email" state.
   */
  async function register(email: string, password: string, confirmPassword: string, displayName: string): Promise<{ id: number; email: string }> {
    const res = await api.post<{ user: { id: number; email: string } }>('/auth/register', { email, password, confirm_password: confirmPassword, display_name: displayName })
    return { id: res.user.id, email: res.user.email }
  }

  async function logout(): Promise<void> {
    // Post first so the X-CSRF-Token header can still be injected from the store.
    // Failures here are fine — the server may already consider the session gone;
    // we clear local state regardless.
    await api.post('/auth/logout').catch((e) => {
      log.warn('[auth] logout request failed; clearing local session anyway', e)
    })
    clearSession()
  }

  /** Wait for Core to confirm that the previous session has ended. */
  async function logoutConfirmed(): Promise<void> {
    try {
      const result = await api.post<{ logged_out: boolean }>('/auth/logout', undefined, {
        suppressSessionExpired: true,
      })
      if (result?.logged_out !== true) throw new Error('Invalid logout response')
    } catch (e) {
      // The first logout may have succeeded before its response was lost.
      if (!(e instanceof ApiError && e.status === 401 && e.code === 'UNAUTHENTICATED')) throw e
    }
    clearSession()
  }

  function clearSession(): void {
    user.value = null
    csrfToken.value = null
    initPromise = null
    initialized.value = false
  }

  async function changePassword(current: string, next: string): Promise<void> {
    await api.patch('/auth/password', { current_password: current, new_password: next })
  }

  async function updateAccount(name: string): Promise<void> {
    const updated = await api.patch<{ user: User }>('/auth/account', { name })
    user.value = normalizeUser(updated.user)
  }

  /**
   * Upload a new profile picture for the caller. Optimistically patches
   * `user.profile_picture` from the server's response so the navbar +
   * AccountPage update without a `/auth/me` round-trip; on failure the
   * store is untouched and the ApiError bubbles up to the caller.
   */
  async function uploadProfilePicture(file: File): Promise<ProfilePicture> {
    const picture = await uploadMyProfilePicture(file)
    setProfilePicture(picture)
    return picture
  }

  /**
   * Remove the caller's profile picture. Same optimistic patch as
   * {@see uploadProfilePicture} but with `null` — the navbar /
   * AccountPage revert to initials immediately.
   */
  async function deleteProfilePicture(): Promise<void> {
    await deleteMyProfilePicture()
    setProfilePicture(null)
  }

  /**
   * Local patch for `user.profile_picture`. Only the upload/delete
   * wrappers use this; they pass the server's response so the local
   * store stays consistent with the canonical row.
   */
  function setProfilePicture(picture: ProfilePicture | null): void {
    if (user.value === null) return
    user.value = { ...user.value, profile_picture: picture }
  }

  async function resendVerification(email: string): Promise<void> {
    await api.post('/auth/verification/resend', { email })
  }

  async function forgotPassword(email: string): Promise<void> {
    await api.post('/auth/forgot-password', { email })
  }

  async function resetPassword(selector: string, token: string, password: string): Promise<void> {
    await api.post('/auth/reset-password', { selector, token, password })
  }

  async function changeEmail(newEmail: string): Promise<void> {
    await api.post('/auth/email/change-request', { email: newEmail })
  }

  /**
   * Verify an email link from `GET /api/v1/auth/verify/{selector}`. The
   * backend distinguishes the initial signup (`kind: 'signup'`) from an
   * address change (`kind: 'change'`); on change, the local user record
   * is refreshed so the navbar / `auth.user.email` reflects the new
   * address without a full reload.
   *
   * On `change`, uses the slimmer `fetchMe()` rather than `refresh()` so a
   * transient `/auth/me` failure does not clear the session — the email
   * change is already committed server-side at this point, so a network
   * hiccup must not log the user out of the SPA.
   */
  async function verifyEmail(selector: string, token: string): Promise<AuthVerifyResponse> {
    const res = await api.get<AuthVerifyResponse>(
      `/auth/verify/${encodeURIComponent(selector)}?token=${encodeURIComponent(token)}`,
    )
    if (res.kind === 'change') {
      try {
        const me = await fetchMe()
        user.value = normalizeUser(me.user)
        csrfToken.value = me.csrf_token ?? null
      } catch (e) {
        log.warn('[auth] verifyEmail: /auth/me refresh failed; address still updated server-side', e)
      }
    }
    return res
  }

  return {
    user,
    csrfToken,
    initialized,
    initError,
    canAccessConsole,
    canCreateGroup,
    canCreateAgent,
    init,
    refresh,
    login,
    verifyTwoFactor,
    register,
    logout,
    logoutConfirmed,
    changePassword,
    updateAccount,
    uploadProfilePicture,
    deleteProfilePicture,
    resendVerification,
    forgotPassword,
    resetPassword,
    changeEmail,
    verifyEmail,
  }
})
