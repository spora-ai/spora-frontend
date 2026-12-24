<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { api, ApiError } from '@/api/client'
import { BRAND_NAME } from '@/lib/brand'
import { useAuthStore } from '@/stores/auth'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const auth = useAuthStore()

function readToken(hash: string): string {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? ''
  return /^[a-f0-9]{64}$/.test(token) ? token : ''
}

// Keep the invitation in memory only. Replace the URL after reading the fragment
// so it does not remain in the browser's history.
let token = readToken(route.hash)
let invitationGeneration = 0
const displayName = ref('')
const password = ref('')
const confirmPassword = ref('')
const error = ref('')
const invalid = ref(!token)
const success = ref(false)
const loading = ref(false)
const signingOut = ref(false)

async function signOutAndSignIn(): Promise<void> {
  if (signingOut.value) return
  signingOut.value = true
  error.value = ''
  await auth.logoutConfirmed().then(() => router.push({ name: 'login' }), () => {
    error.value = t('Could not sign out. Please try again.')
  }).finally(() => {
    signingOut.value = false
  })
}

function removeFragment(): void {
  if (route.hash) {
    void router.replace({ name: 'accept-invitation' })
  }
}

onMounted(removeFragment)
watch(() => route.hash, (hash) => {
  if (!hash) return
  const nextToken = readToken(hash)
  if (nextToken && nextToken === token) {
    removeFragment()
    return
  }
  invitationGeneration++
  token = nextToken
  loading.value = false
  invalid.value = !token
  success.value = false
  error.value = ''
  displayName.value = ''
  password.value = ''
  confirmPassword.value = ''
  removeFragment()
})

function handleAcceptanceError(failure: unknown): void {
  switch (failure instanceof ApiError ? failure.code : undefined) {
    case 'INVALID_INVITATION':
      invalid.value = true
      token = ''
      password.value = ''
      confirmPassword.value = ''
      return
    case 'EMAIL_TAKEN':
      error.value = t('An account already exists for this email address.')
      return
    case 'VALIDATION_ERROR':
      error.value = t('Could not accept the invitation. Please check your details.')
      return
    default:
      error.value = t('Could not accept the invitation. Please try again.')
  }
}

async function submit(): Promise<void> {
  if (!token || loading.value) return
  error.value = ''
  if (!displayName.value.trim()) {
    error.value = t('Display Name')
    return
  }
  if (new TextEncoder().encode(password.value).length > 2048) {
    error.value = t('Password is too long.')
    return
  }
  if (Array.from(password.value.trim()).length < 8) {
    error.value = t('Password must be at least 8 characters.')
    return
  }
  if (password.value !== confirmPassword.value) {
    error.value = t('Passwords do not match.')
    return
  }

  loading.value = true
  const submittedGeneration = invitationGeneration
  try {
    await api.post('/auth/invitations/accept', {
      token,
      display_name: displayName.value.trim(),
      password: password.value,
      confirm_password: confirmPassword.value,
    })
    if (submittedGeneration !== invitationGeneration) return
    success.value = true
    token = ''
    password.value = ''
    confirmPassword.value = ''
  } catch (e) {
    if (submittedGeneration !== invitationGeneration) return
    handleAcceptanceError(e)
  } finally {
    if (submittedGeneration === invitationGeneration) loading.value = false
  }
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-background px-4">
    <div class="w-full max-w-sm space-y-8">
      <template v-if="success">
        <div class="text-center space-y-2">
          <h1 class="text-2xl font-semibold">
            {{ t('Invitation accepted') }}
          </h1>
          <output class="block text-sm text-muted-foreground">
            {{ t('Your account is ready. You can now sign in.') }}
          </output>
          <p
            v-if="error"
            role="alert"
            class="text-sm text-destructive"
          >
            {{ error }}
          </p>
        </div>
        <button
          v-if="auth.user"
          type="button"
          :disabled="signingOut"
          class="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          @click="signOutAndSignIn"
        >
          {{ t('Sign out and sign in') }}
        </button>
        <RouterLink
          v-else
          to="/login"
          class="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          {{ t('Sign in') }}
        </RouterLink>
        <RouterLink
          v-if="auth.user"
          :to="{ name: 'dashboard' }"
          class="block text-center text-sm underline"
        >
          {{ t('Dashboard') }}
        </RouterLink>
      </template>
      <template v-else-if="invalid">
        <p
          role="alert"
          class="text-center text-sm text-destructive"
        >
          {{ t('This invitation is invalid or has expired. Ask an administrator for a new invitation.') }}
        </p>
        <p class="text-center">
          <RouterLink
            v-if="auth.user"
            :to="{ name: 'dashboard' }"
            class="text-sm font-medium underline-offset-4 hover:underline"
          >
            {{ t('Dashboard') }}
          </RouterLink>
          <RouterLink
            v-else
            to="/login"
            class="text-sm font-medium underline-offset-4 hover:underline"
          >
            {{ t('Back to sign in') }}
          </RouterLink>
        </p>
      </template>
      <template v-else>
        <div class="text-center space-y-1">
          <p class="text-sm text-muted-foreground">
            {{ BRAND_NAME }}
          </p>
          <h1 class="text-2xl font-semibold tracking-tight">
            {{ t('Accept invitation') }}
          </h1>
          <p class="text-sm text-muted-foreground">
            {{ t('Create your account using this invitation.') }}
          </p>
        </div>
        <form
          class="space-y-4"
          @submit.prevent="submit"
        >
          <label class="space-y-2 block">
            <span class="text-sm font-medium">{{ t('Display Name') }}</span>
            <input
              v-model="displayName"
              type="text"
              autocomplete="name"
              required
              maxlength="100"
              class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs"
            >
          </label>
          <label class="space-y-2 block">
            <span class="text-sm font-medium">{{ t('Password') }}</span>
            <input
              v-model="password"
              type="password"
              autocomplete="new-password"
              required
              minlength="8"
              class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs"
            >
          </label>
          <label class="space-y-2 block">
            <span class="text-sm font-medium">{{ t('Confirm Password') }}</span>
            <input
              v-model="confirmPassword"
              type="password"
              autocomplete="new-password"
              required
              minlength="8"
              class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs"
            >
          </label>
          <p
            v-if="error"
            role="alert"
            class="text-sm text-destructive"
          >
            {{ error }}
          </p>
          <button
            type="submit"
            :disabled="loading"
            class="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {{ loading ? t('Creating account…') : t('Accept invitation') }}
          </button>
        </form>
      </template>
    </div>
  </div>
</template>
