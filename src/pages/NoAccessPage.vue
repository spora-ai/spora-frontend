<script setup lang="ts">
/**
 * NoAccessPage — dedicated landing for a signed-in user without console
 * access. The server middleware (`CONSOLE_ACCESS_REQUIRED`) is the boundary;
 * this page only explains the situation so the customer is not sent to the
 * login form in a loop, and offers a logout so they can sign in as someone
 * else.
 */
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { BRAND_NAME } from '@/lib/brand'
import LogoSvg from '@/assets/logo.svg?asset'

const auth = useAuthStore()
const router = useRouter()
const { t } = useI18n()

async function onLogout(): Promise<void> {
  await auth.logout()
  void router.push({ name: 'login' })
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
        <h1 class="text-2xl font-semibold tracking-tight">
          {{ t('No console access') }}
        </h1>
        <p class="text-sm text-muted-foreground">
          {{ t('You are signed in, but your account has no access to the Spora console. If you think this is wrong, please ask your operator to grant you console access.') }}
        </p>
      </div>

      <div class="flex flex-col gap-3">
        <button
          type="button"
          data-testid="no-access-logout"
          class="inline-flex h-9 w-full items-center justify-center rounded-lg border border-border bg-background px-4 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          @click="onLogout"
        >
          {{ t('Sign out') }}
        </button>
      </div>
    </div>
  </div>
</template>
