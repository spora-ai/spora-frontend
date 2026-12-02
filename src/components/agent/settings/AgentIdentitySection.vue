<script setup lang="ts">
/**
 * AgentIdentitySection — name, description, system prompt, max steps,
 * reasoning effort, continuation, and auto-retry settings for an agent.
 *
 * Owns its own form state and the save flow (PATCH /agents/{id}). The page only
 * provides the agent + agentId.
 */
import { computed, ref, useId, watch, onMounted } from 'vue'
import { ApiError } from '@/api/client'
import {
  buildInitialIdentityForm,
  buildIdentityPayload,
  clampMaxSteps,
  type IdentityForm,
} from '@/composables/useAgentSettingsForm'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import EffortSelect from '@/components/EffortSelect.vue'
import { useAgentEffort } from '@/composables/useAgentEffort'
import { useAgentStore } from '@/stores/agent'
import { useFlashFlag } from '@/composables/useFlashFlag'
import { useRuntimeConfigStore } from '@/stores/runtimeConfig'
import { useI18n } from 'vue-i18n'
import type { EffortSelection } from '@/types/effort'

const { t } = useI18n()
const runtimeConfig = useRuntimeConfigStore()
const agentStore = useAgentStore()

// The largest cap this instance allows (`SPORA_MAX_STEPS`). The admin
// settings are admin-only, so the bound comes from the runtime config.
const maxAgentSteps = computed(() => runtimeConfig.maxAgentSteps)

// The ceiling the backend published. A backend that publishes none has
// no bound to hold a cap to, so the cap is left alone.
const publishedMaxAgentSteps = computed(() => runtimeConfig.publishedMaxAgentSteps)

interface Agent {
  id: number
  name: string
  description?: string | null
  system_prompt?: string | null
  max_steps?: number | null
  allow_followup?: boolean | null
  retry_after_minutes?: number | null
  max_retries?: number | null
  voice_message_retention_count?: number | null
  default_effort?: string | null
  llm_driver_config_id?: number | null
}

const props = withDefaults(defineProps<{
  agent: Agent
  agentId: number
  readOnly?: boolean
}>(), {
  readOnly: false,
})

const form = ref<IdentityForm>(buildInitialIdentityForm(props.agent, publishedMaxAgentSteps.value))
const saving = ref(false)
const error = ref<string | null>(null)
const saved = useFlashFlag()

// Per-instance id scope so this section's ids don't collide with
// CreateAgentModal's hard-coded `agent-name` (web:S1117).
const scope = useId()
const nameId = `${scope}-agent-name`
const descId = `${scope}-agent-desc`
const systemPromptId = `${scope}-system-prompt`
const maxStepsId = `${scope}-max-steps`
const allowContinuationId = `${scope}-allow-continuation`
const voiceMessageRetentionId = `${scope}-voice-message-retention`
const retryAfterMinutesId = `${scope}-retry-after-minutes`
const maxRetriesId = `${scope}-max-retries`

const {
  supported: effortSupported,
  levels: effortLevels,
  load: loadEffort,
  reconcileInherited,
} = useAgentEffort()

watch(
  () => props.agent,
  (next, previous) => {
    form.value = buildInitialIdentityForm(next, publishedMaxAgentSteps.value)
    // A level the configuration stopped offering cannot be sent, so the
    // agent falls back to inheriting the configuration's default. The level
    // set does not move when the snapshot does, so the watcher below does
    // not fire for it.
    //
    // The cached capability describes the configuration the agent had
    // before. When the configuration changed, it is not the one to judge
    // the new default by — the watcher below reconciles once the new
    // capability has loaded.
    if (previous?.llm_driver_config_id === next.llm_driver_config_id) {
      form.value.default_effort = reconcileInherited(form.value.default_effort)
    }
  },
)

// The ceiling arrives with the runtime config, which resolves after the
// form was seeded from the agent. A stored cap above it is lowered, so the
// field never shows a value the instance refuses.
watch(publishedMaxAgentSteps, (limit) => {
  form.value.max_steps = clampMaxSteps(form.value.max_steps, limit)
})

// A level the configuration stopped offering cannot be sent, so the agent
// falls back to inheriting the configuration's default.
watch(effortLevels, () => {
  form.value.default_effort = reconcileInherited(form.value.default_effort)
})

onMounted(() => {
  void loadEffort(props.agentId)
})

// The level set belongs to the LLM configuration, so a re-pointed
// configuration means a different set of levels to offer.
watch(
  () => props.agent.llm_driver_config_id,
  () => {
    void loadEffort(props.agentId)
  },
)

function onEffortChange(value: EffortSelection): void {
  form.value.default_effort = value === '' ? null : value
}

async function save(): Promise<void> {
  if (props.readOnly) return
  error.value = null
  saved.hide()
  saving.value = true
  try {
    // The cap is bounded by the instance's ceiling. The field is clamped
    // here as well as in the payload, so the operator sees the cap that
    // was stored rather than the one they typed.
    form.value.max_steps = clampMaxSteps(form.value.max_steps, publishedMaxAgentSteps.value)
    await agentStore.updateAgent(
      props.agentId,
      buildIdentityPayload(form.value, publishedMaxAgentSteps.value),
    )
    saved.show(2000)
  } catch (e) {
    error.value = e instanceof ApiError
      ? (e.status === 403 ? t('You do not have permission to edit this agent.') : e.message)
      : t('Failed to save.')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="rounded-xl border border-border bg-card p-5 flex flex-col gap-4">
    <h2 class="text-base font-semibold">
      {{ t('Identity') }}
    </h2>
    <div class="flex flex-col gap-1.5">
      <label
        :for="nameId"
        class="text-sm font-medium"
      >{{ t('Name') }}</label>
      <input
        :id="nameId"
        v-model="form.name"
        type="text"
        :disabled="readOnly"
        class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
      >
    </div>
    <div class="flex flex-col gap-1.5">
      <label
        :for="descId"
        class="text-sm font-medium"
      >{{ t('Description') }} <span class="text-muted-foreground font-normal">{{ t('(optional)') }}</span></label>
      <input
        :id="descId"
        v-model="form.description"
        type="text"
        :disabled="readOnly"
        :placeholder="t('What does this agent do?')"
        class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
      >
    </div>
    <div class="flex flex-col gap-1.5">
      <label
        :for="systemPromptId"
        class="text-sm font-medium"
      >{{ t('System Prompt') }} <span class="text-muted-foreground font-normal">{{ t('(optional)') }}</span></label>
      <MarkdownEditor
        :id="systemPromptId"
        v-model="form.system_prompt"
        :rows="12"
        :disabled="readOnly"
        :placeholder="t('Additional instructions for the agent…')"
      />
    </div>
    <div class="flex flex-col gap-1.5">
      <label
        :for="maxStepsId"
        class="text-sm font-medium"
      >{{ t('Max Steps') }}</label>
      <input
        :id="maxStepsId"
        v-model.number="form.max_steps"
        type="number"
        min="1"
        :disabled="readOnly"
        :max="maxAgentSteps"
        placeholder="100"
        class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
      >
      <p class="text-xs text-muted-foreground">
        {{ t('Maximum number of agent turns (1–{max}).', { max: maxAgentSteps }) }}
      </p>
    </div>
    <div
      v-if="effortSupported"
      class="flex flex-col gap-1.5"
    >
      <span class="text-sm font-medium">{{ t('Effort') }}</span>
      <EffortSelect
        :levels="effortLevels"
        :model-value="form.default_effort ?? ''"
        :disabled="readOnly"
        :empty-choice="t('Inherit')"
        @update:model-value="onEffortChange"
      />
      <p class="text-xs text-muted-foreground">
        {{ t('The reasoning depth this agent runs at when a message names none.') }}
      </p>
    </div>
    <div class="flex items-start gap-3">
      <input
        :id="allowContinuationId"
        v-model="form.allow_followup"
        type="checkbox"
        :disabled="readOnly"
        class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring disabled:opacity-50"
      >
      <div class="flex flex-col gap-1">
        <label
          :for="allowContinuationId"
          class="text-sm font-medium"
        >{{ t('Allow continuation') }}</label>
        <p class="text-xs text-muted-foreground">
          {{ t('When enabled, users can continue a conversation after a task completes.') }}
        </p>
      </div>
    </div>

    <div class="flex flex-col gap-1.5">
      <label
        :for="voiceMessageRetentionId"
        class="text-sm font-medium"
      >{{ t('Voice message retention') }}</label>
      <input
        :id="voiceMessageRetentionId"
        v-model.number="form.voice_message_retention_count"
        type="number"
        min="0"
        max="100"
        step="1"
        :disabled="readOnly"
        placeholder="5"
        class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
        data-testid="voice-message-retention-input"
      >
      <p class="text-xs text-muted-foreground">
        {{ t('0 = keep until manually cleaned; positive numbers = keep N most recent temporary files per user.') }}
      </p>
    </div>

    <div class="border-t border-border pt-4 mt-2 flex flex-col gap-4">
      <h3 class="text-sm font-semibold">
        {{ t('Auto-Retry') }}
      </h3>
      <div class="grid grid-cols-2 gap-4">
        <div class="flex flex-col gap-1.5">
          <label
            :for="retryAfterMinutesId"
            class="text-sm font-medium"
          >{{ t('Retry after (minutes)') }}</label>
          <input
            :id="retryAfterMinutesId"
            v-model.number="form.retry_after_minutes"
            type="number"
            min="0"
            :disabled="readOnly"
            :placeholder="t('0 = disabled')"
            class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
          >
          <p class="text-xs text-muted-foreground">
            {{ t('Wait time before auto-retry (0 = disabled).') }}
          </p>
        </div>
        <div class="flex flex-col gap-1.5">
          <label
            :for="maxRetriesId"
            class="text-sm font-medium"
          >{{ t('Max retries') }}</label>
          <input
            :id="maxRetriesId"
            v-model.number="form.max_retries"
            type="number"
            min="0"
            :disabled="readOnly"
            :placeholder="t('0 = no auto-retry')"
            class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
          >
          <p class="text-xs text-muted-foreground">
            {{ t('Maximum retry attempts (0 = no auto-retry).') }}
          </p>
        </div>
      </div>
    </div>
    <div class="flex items-center justify-between">
      <p
        v-if="error"
        role="alert"
        data-testid="identity-error"
        class="text-xs text-destructive"
      >
        {{ error }}
      </p>
      <span
        v-else-if="saved.value"
        data-testid="identity-saved"
        class="text-xs text-green-600 dark:text-green-400"
      >{{ t('Saved!') }}</span>
      <span v-else />
      <button
        data-testid="save-identity"
        @click="save"
        :disabled="readOnly || saving || !form.name.trim()"
        class="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
        type="button"
      >
        {{ saving ? t('Saving…') : t('Save Identity') }}
      </button>
    </div>
  </section>
</template>
