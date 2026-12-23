<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, ApiError } from '@/api/client'

const { t } = useI18n()
const enabled = ref<boolean | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const mode = ref<'idle' | 'setup' | 'verify' | 'disable' | 'recovery'>('idle')
const password = ref('')
const code = ref('')
const secret = ref('')
const uri = ref('')
const recoveryCodes = ref<string[]>([])
const copied = ref(false)
const recoveryDeliveryWarning = ref(false)

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<{ enabled: boolean }>('/auth/two-factor')
    if (typeof result?.enabled !== 'boolean') throw new Error('Invalid two-factor status')
    enabled.value = result.enabled
  } catch (e) {
    // Older servers do not expose this optional endpoint.
    if (!(e instanceof ApiError && [404, 405, 501].includes(e.status))) {
      error.value = e instanceof ApiError ? e.message : t('Failed to load two-factor settings.')
    }
  } finally {
    loading.value = false
  }
}

function reset(): void {
  mode.value = 'idle'
  password.value = ''
  code.value = ''
  secret.value = ''
  uri.value = ''
  recoveryCodes.value = []
  copied.value = false
  error.value = ''
}

async function setup(): Promise<void> {
  if (!password.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await api.post<{ secret: string; uri: string }>('/auth/two-factor/setup', {
      password: password.value,
    })
    if (!result?.secret || !result?.uri) throw new Error('Invalid setup response')
    secret.value = result.secret
    uri.value = result.uri.startsWith('otpauth://totp/') ? result.uri : ''
    mode.value = 'verify'
  } catch (e) {
    if (e instanceof ApiError && e.code === 'TWO_FACTOR_ALREADY_ENABLED') {
      markEnabledWithoutCodes()
      return
    }
    error.value = e instanceof ApiError ? e.message : t('Failed to set up two-factor authentication.')
  } finally {
    password.value = ''
    busy.value = false
  }
}

async function enable(): Promise<void> {
  if (!/^\d{6}$/.test(code.value) || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await api.post<{ recovery_codes: string[] }>('/auth/two-factor/enable', {
      code: code.value,
    })
    if (!Array.isArray(result?.recovery_codes) || result.recovery_codes.length === 0
      || !result.recovery_codes.every((item) => typeof item === 'string' && item.length > 0)) {
      throw new Error('Invalid enable response')
    }
    reset()
    enabled.value = true
    recoveryDeliveryWarning.value = false
    recoveryCodes.value = result.recovery_codes
    mode.value = 'recovery'
  } catch (e) {
    const setupExpired = e instanceof ApiError && e.code === 'TWO_FACTOR_SETUP_EXPIRED'
    if ((setupExpired || !(e instanceof ApiError) || e.status >= 500) && await checkEnableStatus()) return
    if (setupExpired) {
      reset()
      mode.value = 'setup'
    }
    error.value = e instanceof ApiError ? e.message : t('Failed to enable two-factor authentication.')
  } finally {
    busy.value = false
  }
}

async function checkEnableStatus(): Promise<boolean> {
  try {
    const result = await api.get<{ enabled: boolean }>('/auth/two-factor')
    if (result?.enabled !== true) return false
    markEnabledWithoutCodes()
    return true
  } catch {
    return false
  }
}

function markEnabledWithoutCodes(): void {
  reset()
  enabled.value = true
  recoveryDeliveryWarning.value = true
}

async function disable(): Promise<void> {
  if (!password.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api.post<{ enabled: false }>('/auth/two-factor/disable', { password: password.value })
    enabled.value = false
    recoveryDeliveryWarning.value = false
    reset()
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : t('Failed to disable two-factor authentication.')
  } finally {
    password.value = ''
    busy.value = false
  }
}

async function copyCodes(): Promise<void> {
  error.value = ''
  copied.value = false
  try {
    await navigator.clipboard.writeText(recoveryCodes.value.join('\n'))
    copied.value = true
  } catch {
    error.value = t('Could not copy recovery codes. Select and save them manually.')
  }
}

function saveCodes(): void {
  const blob = new Blob([recoveryCodes.value.join('\n') + '\n'], { type: 'text/plain' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'recovery-codes.txt'
  link.click()
  URL.revokeObjectURL(url)
}

onMounted(() => { void load() })
</script>

<template>
  <section
    v-if="enabled !== null || error"
    class="rounded-xl border border-border bg-card p-5 space-y-4"
    aria-labelledby="two-factor-title"
  >
    <h3
      id="two-factor-title"
      class="text-xs font-semibold text-muted-foreground uppercase tracking-wider"
    >
      {{ t('Two-factor authentication') }}
    </h3>
    <p
      v-if="enabled !== null"
      class="text-sm text-muted-foreground"
    >
      {{ enabled ? t('Two-factor authentication is enabled.') : t('Two-factor authentication is disabled.') }}
    </p>
    <p
      v-if="error"
      role="alert"
      class="text-sm text-destructive"
    >
      {{ error }}
    </p>
    <p
      v-if="recoveryDeliveryWarning"
      role="alert"
      class="text-sm text-amber-700 dark:text-amber-400"
    >
      {{ t('Your recovery codes are missing. Confirm your password to disable two-factor authentication, then set it up again for new codes.') }}
    </p>
    <button
      v-if="enabled === null"
      type="button"
      :disabled="loading"
      class="text-sm underline"
      @click="load"
    >
      {{ t('Retry') }}
    </button>
    <div v-if="mode === 'idle' && enabled !== null">
      <button
        type="button"
        class="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground"
        @click="mode = enabled ? 'disable' : 'setup'; error = ''"
      >
        {{ enabled ? t('Disable two-factor authentication') : t('Set up two-factor authentication') }}
      </button>
    </div>
    <form
      v-if="mode === 'setup' || mode === 'disable'"
      class="space-y-3"
      @submit.prevent="mode === 'setup' ? setup() : disable()"
    >
      <label
        for="two-factor-password"
        class="block text-sm font-medium"
      >{{ t('Password') }}</label>
      <input
        id="two-factor-password"
        v-model="password"
        type="password"
        autocomplete="current-password"
        required
        class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      >
      <div class="flex gap-3">
        <button
          type="submit"
          :disabled="busy || !password"
          class="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          {{ mode === 'setup' ? t('Continue') : t('Disable two-factor authentication') }}
        </button>
        <button
          type="button"
          :disabled="busy"
          class="text-sm"
          @click="reset"
        >
          {{ t('Cancel') }}
        </button>
      </div>
    </form>
    <form
      v-if="mode === 'verify'"
      class="space-y-3"
      @submit.prevent="enable"
    >
      <p class="text-sm">
        {{ t('Add this key to your authenticator app, then enter its six-digit code.') }}
      </p>
      <code class="block break-all select-all rounded-lg bg-background p-3">{{ secret }}</code>
      <a
        v-if="uri"
        :href="uri"
        class="text-sm underline"
      >{{ t('Open authenticator app') }}</a>
      <label
        for="two-factor-code"
        class="block text-sm font-medium"
      >{{ t('Authentication code') }}</label>
      <input
        id="two-factor-code"
        v-model="code"
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        pattern="[0-9]{6}"
        maxlength="6"
        required
        class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      >
      <div class="flex gap-3">
        <button
          type="submit"
          :disabled="busy || !/^\d{6}$/.test(code)"
          class="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          {{ t('Enable two-factor authentication') }}
        </button>
        <button
          type="button"
          :disabled="busy"
          class="text-sm"
          @click="reset"
        >
          {{ t('Cancel') }}
        </button>
      </div>
    </form>
    <div
      v-if="mode === 'recovery'"
      class="space-y-3"
    >
      <p class="text-sm">
        {{ t('Save these recovery codes now. They will only be shown once.') }}
      </p>
      <ul class="rounded-lg bg-background p-3 font-mono text-sm select-all">
        <li
          v-for="recoveryCode in recoveryCodes"
          :key="recoveryCode"
        >
          {{ recoveryCode }}
        </li>
      </ul>
      <div class="flex flex-wrap gap-3">
        <button
          type="button"
          class="text-sm underline"
          @click="copyCodes"
        >
          {{ copied ? t('Copied') : t('Copy to clipboard') }}
        </button>
        <button
          type="button"
          class="text-sm underline"
          @click="saveCodes"
        >
          {{ t('Save recovery codes') }}
        </button>
        <button
          type="button"
          class="text-sm underline"
          @click="reset"
        >
          {{ t('Done') }}
        </button>
      </div>
    </div>
  </section>
</template>
