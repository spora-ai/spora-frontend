<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { ApiError } from '@/api/client'
import { isRegistrationEnabled } from '@/utils/auth'
import { BRAND_NAME } from '@/lib/brand'
import LogoSvg from '@/assets/logo.svg?asset'

const auth = useAuthStore()
const router = useRouter()
const { t } = useI18n()

const email = ref('')
const password = ref('')
const code = ref('')
const twoFactorRequired = ref(false)
const error = ref<string | null>(null)
const loading = ref(false)
const submitLabel = computed(() => {
  if (loading.value) return t('Signing in…')
  if (twoFactorRequired.value) return t('Verify and sign in')
  return t('Sign in')
})
const registrationEnabled = ref(true)

onMounted(async () => {
  registrationEnabled.value = await isRegistrationEnabled()
})

async function submit(): Promise<void> {
  error.value = null
  loading.value = true
  try {
    if (twoFactorRequired.value) {
      await auth.verifyTwoFactor(code.value.trim())
      code.value = ''
    } else {
      const result = await auth.login(email.value, password.value)
      if (result === 'two-factor-required') {
        password.value = ''
        twoFactorRequired.value = true
        return
      }
    }
    void router.push({ name: 'dashboard' })
  } catch (e) {
    if (e instanceof ApiError && e.code === 'TWO_FACTOR_CHALLENGE_EXPIRED') {
      backToSignIn()
      error.value = t('Your sign-in challenge expired. Please sign in again.')
    } else if (e instanceof ApiError && e.code === 'INVALID_TWO_FACTOR_CODE') {
      code.value = ''
      error.value = t('Invalid authentication code.')
    } else {
      error.value = e instanceof ApiError ? e.message : t('An unexpected error occurred.')
    }
  } finally {
    loading.value = false
  }
}

function backToSignIn(): void {
  twoFactorRequired.value = false
  password.value = ''
  code.value = ''
  error.value = null
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-background px-4">
    <div class="w-full max-w-sm space-y-8">
      <div class="text-center space-y-6">
        <img
          :src="LogoSvg"
          :alt="BRAND_NAME"
          class="h-12 mx-auto dark:invert"
        >
        <p class="text-sm text-muted-foreground">
          {{ twoFactorRequired ? t('Two-factor authentication') : t('Sign in to your account') }}
        </p>
      </div>

      <form
        @submit.prevent="submit"
        class="space-y-4"
      >
        <template v-if="!twoFactorRequired">
          <label class="space-y-2 block">
            <span class="text-sm font-medium leading-none">{{ t('Email') }}</span>
            <input
              v-model="email"
              type="email"
              autocomplete="email"
              required
              :placeholder="t('you\\@example.com')"
              class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
          </label>
          <label class="space-y-2 block">
            <span class="text-sm font-medium leading-none">{{ t('Password') }}</span>
            <input
              v-model="password"
              type="password"
              autocomplete="current-password"
              required
              placeholder="••••••••"
              class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
          </label>
        </template>
        <template v-else>
          <p class="text-sm text-muted-foreground">
            {{ t('Enter a code from your authenticator app or a recovery code.') }}
          </p>
          <label class="space-y-2 block">
            <span class="text-sm font-medium leading-none">{{ t('Authentication code') }}</span>
            <input
              v-model="code"
              type="text"
              autocomplete="one-time-code"
              autocapitalize="off"
              spellcheck="false"
              required
              class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
          </label>
        </template>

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
          class="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
        >
          {{ submitLabel }}
        </button>

        <button
          v-if="twoFactorRequired"
          type="button"
          :disabled="loading"
          class="w-full text-center text-sm font-medium underline-offset-4 hover:underline"
          @click="backToSignIn"
        >
          {{ t('Back to sign in') }}
        </button>

        <p
          v-else
          class="text-center text-sm"
        >
          <RouterLink
            to="/forgot-password"
            class="font-medium text-foreground underline-offset-4 hover:underline"
          >
            {{ t('Forgot your password?') }}
          </RouterLink>
        </p>
      </form>

      <p
        v-if="registrationEnabled && !twoFactorRequired"
        class="text-center text-sm text-muted-foreground"
      >
        {{ t("Don't have an account?") }}
        <RouterLink
          to="/register"
          class="font-medium text-foreground underline-offset-4 hover:underline"
        >
          {{ t('Register') }}
        </RouterLink>
      </p>
    </div>
  </div>
</template>
