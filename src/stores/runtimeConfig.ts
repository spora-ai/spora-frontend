import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import type { FeatureFlag } from '@/composables/useFeatureEnabled'
import { assertUnreachable } from '@/utils/assertUnreachable'
import { log } from '@/utils/logger'
import type { ApiConfig, ClientWorkerConfig } from '@/types/auth'

/**
 * The largest step cap an agent may carry, when the server does not say.
 *
 * The backend's own default (`SPORA_MAX_STEPS`), so the form's bound and
 * the server's bound agree before the first answer arrives.
 */
export const DEFAULT_MAX_AGENT_STEPS = 200

/**
 * A whole number above zero, or null.
 *
 * The ceiling is a bound on a step cap, so anything else is not one: a zero
 * would give the settings input a `max` below its `min`, and a fraction
 * would not be a number of steps at all.
 */
function positiveInteger(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return null
  }
  return value
}

/**
 * useRuntimeConfigStore — single source of runtime feature flags for the SPA.
 *
 * The router guard (`src/router/index.ts`) calls `init()` on first navigation
 * per page session. A hard browser reload creates a new Pinia store, so
 * `/api/v1/config` is re-fetched on every reload — by design. No module-level
 * cache survives a reload.
 *
 * `init()` itself dedupes concurrent callers via `initPromise` (same pattern
 * as `useAuthStore.init()`), so it's safe to call from multiple places in
 * quick succession.
 *
 * Fail-CLOSED vs fail-OPEN asymmetry:
 *   - allow_registration     fails OPEN (registration is safe to attempt)
 *   - allow_group_creation   fails OPEN (UI is just an affordance — the
 *                            server enforces the gate via route middleware)
 *   - allow_agent_creation   fails OPEN (same, for agents; an older backend
 *                            that omits the key stays open until it ships)
 *   - allow_agent_edit / allow_agent_deletion fail OPEN the same way
 *   - plugin_install_enabled fails CLOSED (admin gate; safer default)
 *   - plugin_catalog_enabled fails CLOSED (admin gate; safer default)
 *   - agent_api_enabled      fails CLOSED (the section mints a credential that
 *                            drives an agent, so an unanswered fetch must hide
 *                            it rather than offer it speculatively)
 *   - group_api_enabled      fails CLOSED (the same, for a group's agents)
 *   - global_api_enabled     fails CLOSED (the same, for the whole install)
 *   - client_worker.enabled  fails CLOSED (the SPA must not boot a worker
 *                            unless the server explicitly opted in — otherwise
 *                            we'd drive tick loops against an unprepared
 *                            backend)
 *
 * `initialized` becomes `true` even on failure so the router guard stops
 * blocking. Callers that need to know whether the network call succeeded
 * should check `initError` instead of `initialized`.
 */
export const useRuntimeConfigStore = defineStore('runtimeConfig', () => {
  // Default: allow_registration=true and allow_group_creation=true (matches
  // the config.php defaults and the fail-open branch of
  // `isRegistrationEnabled`). The admin-gate flags default to false until the
  // network call resolves.
  const allowRegistration = ref<boolean>(true)
  const allowGroupCreation = ref<boolean>(true)
  const allowAgentCreation = ref<boolean>(true)
  const allowAgentEdit = ref<boolean>(true)
  const allowAgentDeletion = ref<boolean>(true)
  const pluginInstallEnabled = ref<boolean>(false)
  const pluginCatalogEnabled = ref<boolean>(false)
  const agentApiEnabled = ref<boolean>(false)
  const groupApiEnabled = ref<boolean>(false)
  const globalApiEnabled = ref<boolean>(false)
  const initialized = ref<boolean>(false)
  const initError = ref<Error | null>(null)

  // Worker runtime defaults to `server` — legacy config responses omit
  // `worker_runtime_mode` and we must keep behaving as a passive SPA. The
  // endpoints are populated only when the server actually opted in;
  // `useClientWorker` short-circuits on `clientWorker.enabled === false`.
  const workerRuntimeMode = ref<'server' | 'client'>('server')
  const clientWorker = ref<ClientWorkerConfig>({
    enabled: false,
    tick_endpoint: '/api/v1/tasks/{taskId}/tick',
    housekeeping_endpoint: '/api/v1/worker/housekeeping',
    housekeeping_interval_seconds: 300,
    tick_interval_ms: 2000,
    tick_lease_seconds: 600,
  })

  let initPromise: Promise<void> | null = null

  /**
   * `SPORA_DEFAULT_LANG`, the instance's declared language, stored as the
   * server sent it. The value is not normalised here: an unknown locale
   * (a plugin adding a language the frontend has not caught up with) is
   * stored verbatim and resolved by `useLocaleStore.automaticTarget()`,
   * which is the consumer.
   */
  const defaultLang = ref<string>('en')

  // The largest step cap an agent may carry (`SPORA_MAX_STEPS`), as the
  // backend published it. Null when the backend published none.
  const publishedMaxAgentSteps = ref<number | null>(null)

  // The bound the settings form shows. An older backend does not send the
  // key at all, and the form has to bound its input either way.
  //
  // The fallback is a display value, not a bound: a cap is clamped
  // against the published ceiling, never against this one. An agent that
  // carries a cap the fallback would refuse would otherwise silently
  // lose it on the next save, to a backend that never published a bound.
  //
  // Read-only on purpose. Writing to it would look like changing the
  // display bound while publishing a ceiling behind it.
  const maxAgentSteps = computed(() => publishedMaxAgentSteps.value ?? DEFAULT_MAX_AGENT_STEPS)

  /** Map a FeatureFlag key to the corresponding reactive boolean. */
  function flagFor(flag: FeatureFlag): boolean {
    switch (flag) {
      case 'plugin_install':
        return pluginInstallEnabled.value
      case 'plugin_catalog':
        return pluginCatalogEnabled.value
      case 'agent_api':
        return agentApiEnabled.value
      case 'group_api':
        return groupApiEnabled.value
      case 'global_api':
        return globalApiEnabled.value
      default:
        // `strict` does not include `noImplicitReturns`, so a flag added to
        // the union without a case here would return `undefined` while still
        // typed `boolean` — and `useFeatureEnabled` would hand that to callers
        // as a real answer. A flag is a pair of edits; this makes the second
        // one a compile error rather than a silent `false`.
        return assertUnreachable(flag)
    }
  }

  /** Called once on app boot / per reload by the router guard. */
  function init(): Promise<void> {
    if (initPromise !== null) return initPromise

    initPromise = (async () => {
      try {
        initError.value = null
        const res = await api.get<ApiConfig>('/config')
        allowRegistration.value = !!res.allow_registration
        allowGroupCreation.value = !!res.allow_group_creation
        allowAgentCreation.value = res.allow_agent_creation === undefined ? true : !!res.allow_agent_creation
        allowAgentEdit.value = res.allow_agent_edit === undefined ? true : !!res.allow_agent_edit
        allowAgentDeletion.value = res.allow_agent_deletion === undefined ? true : !!res.allow_agent_deletion
        pluginInstallEnabled.value = !!res.plugin_install_enabled
        pluginCatalogEnabled.value = !!res.plugin_catalog_enabled
        agentApiEnabled.value = !!res.agent_api_enabled
        groupApiEnabled.value = !!res.group_api_enabled
        globalApiEnabled.value = !!res.global_api_enabled
        workerRuntimeMode.value = res.worker_runtime_mode === 'client' ? 'client' : 'server'
        defaultLang.value = res.default_lang ?? 'en'
        publishedMaxAgentSteps.value = positiveInteger(res.max_agent_steps)
        if (res.client_worker !== undefined) {
          clientWorker.value = res.client_worker
        }
      } catch (e) {
        // Reset to safe defaults on failure — see header for the asymmetry.
        allowRegistration.value = true
        allowGroupCreation.value = true
        allowAgentCreation.value = true
        allowAgentEdit.value = true
        allowAgentDeletion.value = true
        pluginInstallEnabled.value = false
        pluginCatalogEnabled.value = false
        agentApiEnabled.value = false
        groupApiEnabled.value = false
        globalApiEnabled.value = false
        workerRuntimeMode.value = 'server'
        defaultLang.value = 'en'
        publishedMaxAgentSteps.value = null
        clientWorker.value = {
          enabled: false,
          tick_endpoint: '/api/v1/tasks/{taskId}/tick',
          housekeeping_endpoint: '/api/v1/worker/housekeeping',
          housekeeping_interval_seconds: 300,
          tick_interval_ms: 2000,
          tick_lease_seconds: 600,
        }
        initError.value = e instanceof Error ? e : new Error(String(e))
        log.warn('[runtimeConfig] /config unreachable; admin gates closed, public gates open', e)
      } finally {
        initialized.value = true
        if (initError.value !== null) {
          // Allow the next page reload to retry the fetch.
          initPromise = null
        }
      }
    })()

    return initPromise
  }

  const isReady = computed<boolean>(() => initialized.value)
  const hasInitError = computed<boolean>(() => initError.value !== null)

  return {
    allowRegistration,
    allowGroupCreation,
    allowAgentCreation,
    allowAgentEdit,
    allowAgentDeletion,
    pluginInstallEnabled,
    pluginCatalogEnabled,
    agentApiEnabled,
    groupApiEnabled,
    globalApiEnabled,
    workerRuntimeMode,
    clientWorker,
    defaultLang,
    maxAgentSteps,
    publishedMaxAgentSteps,
    initialized,
    initError,
    isReady,
    hasInitError,
    flagFor,
    init,
  }
})