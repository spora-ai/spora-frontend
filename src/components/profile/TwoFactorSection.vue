<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { QrcodeSvg } from 'qrcode.vue'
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
const keyCopyStatus = ref<'idle' | 'copied' | 'failed'>('idle')
const codeInvalid = ref(false)
const stepFocus = ref<HTMLElement>()
// Stay below the byte capacity of a QR code at error correction level M.
const showQr = computed(() => uri.value !== '' && new TextEncoder().encode(uri.value).length <= 2048)

watch(mode, () => stepFocus.value?.focus(), { flush: 'post' })

async function fetchStatus(): Promise<boolean> {
  const result = await api.get<{ enabled: boolean }>('/auth/two-factor')
  if (typeof result?.enabled !== 'boolean') throw new Error('Invalid two-factor status')
  return result.enabled
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    enabled.value = await fetchStatus()
    if (!enabled.value) recoveryDeliveryWarning.value = false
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
  keyCopyStatus.value = 'idle'
  codeInvalid.value = false
  error.value = ''
}

function provisioningUri(value: unknown, setupKey: string): string {
  if (typeof value !== 'string' || !value.startsWith('otpauth://totp/')) return ''
  const parsed = new URL(value)
  return parsed.pathname.length > 1 && parsed.searchParams.get('secret') === setupKey ? value : ''
}

async function setup(): Promise<void> {
  if (!password.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await api.post<{ secret: string; uri: string }>('/auth/two-factor/setup', {
      password: password.value,
    })
    if (typeof result?.secret !== 'string' || !result.secret) throw new Error('Invalid setup response')
    secret.value = result.secret
    uri.value = provisioningUri(result.uri, result.secret)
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
  codeInvalid.value = false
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
    await handleEnableFailure(e)
  } finally {
    busy.value = false
  }
}

async function handleEnableFailure(e: unknown): Promise<void> {
  const setupExpired = e instanceof ApiError && e.code === 'TWO_FACTOR_SETUP_EXPIRED'
  if ((setupExpired || isUncertainRequestFailure(e)) && await reconcileEnableStatus()) return
  if (setupExpired) {
    reset()
    mode.value = 'setup'
    error.value = t('Your setup expired. Confirm your password to start again.')
    return
  }
  codeInvalid.value = e instanceof ApiError && e.code === 'INVALID_TWO_FACTOR_CODE'
  if (codeInvalid.value) {
    error.value = t('Invalid authentication code.')
  } else {
    error.value = e instanceof ApiError ? e.message : t('Failed to enable two-factor authentication.')
  }
}

async function reconcileEnableStatus(): Promise<boolean> {
  try {
    if (!await fetchStatus()) return false
    markEnabledWithoutCodes()
  } catch {
    reset()
    enabled.value = null
    recoveryDeliveryWarning.value = true
    error.value = t('Could not confirm whether two-factor authentication was enabled. Check the status again.')
  }
  return true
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
    const result = await api.post<{ enabled: false }>('/auth/two-factor/disable', { password: password.value })
    if (result?.enabled !== false) throw new Error('Invalid two-factor disable response')
    markDisabled()
  } catch (e) {
    if (isUncertainRequestFailure(e) && await checkDisableStatus()) return
    error.value = e instanceof ApiError ? e.message : t('Failed to disable two-factor authentication.')
  } finally {
    password.value = ''
    busy.value = false
  }
}

function isUncertainRequestFailure(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status >= 500 || error.status === 408 || error.code === 'INVALID_JSON'
}

async function checkDisableStatus(): Promise<boolean> {
  try {
    if (await fetchStatus()) return false
    markDisabled()
  } catch {
    reset()
    enabled.value = null
    error.value = t('Could not confirm whether two-factor authentication was disabled. Check the status again.')
  }
  return true
}

function markDisabled(): void {
  enabled.value = false
  recoveryDeliveryWarning.value = false
  reset()
}

async function copySetupKey(): Promise<void> {
  const setupKey = secret.value
  keyCopyStatus.value = 'idle'
  let status: 'copied' | 'failed'
  try {
    await navigator.clipboard.writeText(setupKey)
    status = 'copied'
  } catch {
    status = 'failed'
  }
  if (secret.value === setupKey) keyCopyStatus.value = status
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
      v-if="enabled !== null && (mode === 'idle' || mode === 'recovery')"
      class="text-sm text-muted-foreground"
    >
      {{ enabled ? t('Two-factor authentication is enabled.') : t('Two-factor authentication is disabled.') }}
    </p>
    <p
      v-if="error && mode !== 'verify'"
      role="alert"
      class="text-sm text-destructive"
    >
      {{ error }}
    </p>
    <p
      v-if="enabled === true && recoveryDeliveryWarning"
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
        ref="stepFocus"
        type="button"
        class="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground"
        @click="mode = enabled ? 'disable' : 'setup'; error = ''"
      >
        {{ enabled ? t('Disable two-factor authentication') : t('Set up two-factor authentication') }}
      </button>
    </div>
    <form
      v-if="mode === 'setup' || mode === 'disable'"
      class="space-y-3"
      :aria-busy="busy"
      @submit.prevent="mode === 'setup' ? setup() : disable()"
    >
      <p class="text-sm text-muted-foreground">
        {{ mode === 'setup'
          ? t('Confirm your password to set up an authenticator app.')
          : t('After disabling two-factor authentication, signing in will only require your password.') }}
      </p>
      <label
        for="two-factor-password"
        class="block text-sm font-medium"
      >{{ t('Current Password') }}</label>
      <input
        id="two-factor-password"
        ref="stepFocus"
        v-model="password"
        type="password"
        autocomplete="current-password"
        required
        class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      >
      <div class="flex flex-wrap gap-3">
        <button
          type="submit"
          :disabled="busy || !password"
          class="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          {{ mode === 'setup' ? (busy ? t('Confirming…') : t('Continue'))
            : (busy ? t('Disabling…') : t('Disable two-factor authentication')) }}
        </button>
        <button
          type="button"
          :disabled="busy"
          class="min-h-11 px-2 text-sm"
          @click="reset"
        >
          {{ t('Cancel') }}
        </button>
      </div>
    </form>
    <form
      v-if="mode === 'verify'"
      class="space-y-4"
      :aria-busy="busy"
      @submit.prevent="enable"
    >
      <h4
        ref="stepFocus"
        tabindex="-1"
        class="text-sm font-semibold"
      >
        {{ t('Add an account to your authenticator app') }}
      </h4>
      <div :class="showQr ? 'grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]' : 'space-y-3'">
        <QrcodeSvg
          v-if="showQr"
          :value="uri"
          :size="192"
          :margin="4"
          level="M"
          role="img"
          :aria-label="t('Authenticator setup QR code')"
          class="mx-auto h-auto max-w-full rounded-lg border border-border sm:mx-0"
        />
        <div class="min-w-0 space-y-3">
          <p
            v-if="showQr"
            class="text-sm text-muted-foreground"
          >
            {{ t('Scan the QR code with your authenticator app.') }}
          </p>
          <p
            v-else
            class="text-sm text-muted-foreground"
          >
            {{ t('Use the setup key to add the account manually.') }}
          </p>
          <a
            v-if="uri"
            :href="uri"
            class="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted"
          >{{ t('Open authenticator app on this device') }}</a>
          <details :open="!showQr">
            <summary class="w-fit cursor-pointer py-3 text-sm font-medium">
              {{ t('Enter the setup key manually') }}
            </summary>
            <code class="mt-2 block break-all select-all rounded-lg bg-background p-3 text-sm">{{ secret }}</code>
            <button
              type="button"
              class="min-h-11 text-sm underline"
              @click="copySetupKey"
            >
              {{ t('Copy setup key') }}
            </button>
            <output
              aria-live="polite"
              class="block text-sm text-muted-foreground"
            >
              {{ keyCopyStatus === 'copied' ? t('Setup key copied.') : '' }}
              {{ keyCopyStatus === 'failed' ? t('Could not copy the setup key. Select and copy it manually.') : '' }}
            </output>
          </details>
        </div>
      </div>
      <div class="space-y-2 border-t border-border pt-4">
        <label
          for="two-factor-code"
          class="block text-sm font-medium"
        >{{ t('Authentication code') }}</label>
        <p
          id="two-factor-code-hint"
          class="text-sm text-muted-foreground"
        >
          {{ t('Enter the six-digit code from your authenticator app.') }}
        </p>
        <input
          id="two-factor-code"
          v-model="code"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          pattern="[0-9]{6}"
          maxlength="6"
          required
          :aria-invalid="codeInvalid || undefined"
          :aria-describedby="error ? 'two-factor-code-hint two-factor-code-error' : 'two-factor-code-hint'"
          class="w-full max-w-48 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm tracking-widest"
          @input="codeInvalid = false; error = ''"
        >
        <p
          v-if="error"
          id="two-factor-code-error"
          role="alert"
          class="text-sm text-destructive"
        >
          {{ error }}
        </p>
      </div>
      <div class="flex flex-wrap gap-3">
        <button
          type="submit"
          :disabled="busy || !/^\d{6}$/.test(code)"
          class="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          {{ busy ? t('Activating…') : t('Enable two-factor authentication') }}
        </button>
        <button
          type="button"
          :disabled="busy"
          class="min-h-11 px-2 text-sm"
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
      <h4
        ref="stepFocus"
        tabindex="-1"
        class="text-sm font-semibold"
      >
        {{ t('Recovery codes') }}
      </h4>
      <p class="text-sm">
        {{ t('Save these recovery codes now. They will only be shown once.') }}
      </p>
      <ul class="grid gap-x-4 gap-y-1 break-all rounded-lg bg-background p-3 font-mono text-sm select-all sm:grid-cols-2">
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
          class="min-h-11 text-sm underline"
          @click="copyCodes"
        >
          {{ copied ? t('Copied') : t('Copy to clipboard') }}
        </button>
        <button
          type="button"
          class="min-h-11 text-sm underline"
          @click="saveCodes"
        >
          {{ t('Save recovery codes') }}
        </button>
        <button
          type="button"
          class="min-h-11 text-sm underline"
          @click="reset"
        >
          {{ t('Done') }}
        </button>
      </div>
    </div>
  </section>
</template>
