<script setup lang="ts">
/**
 * AgentNotesSection — markdown notes attached to the agent.
 *
 * The notes field is also reachable from the agent itself via AgentTool
 * (read_notes / write_notes). Operator-side edits go through PATCH
 * /agents/{id}. Same form-state + save flow as AgentIdentitySection — only the
 * payload and field set differ.
 */
import { computed, ref, useId, watch } from 'vue'
import { ApiError, api } from '@/api/client'
import {
  buildInitialIdentityForm,
  buildIdentityPayload,
  clampMaxSteps,
  type IdentityForm,
} from '@/composables/useAgentSettingsForm'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import { useFlashFlag } from '@/composables/useFlashFlag'
import { useRuntimeConfigStore } from '@/stores/runtimeConfig'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const runtimeConfig = useRuntimeConfigStore()

// The largest cap this instance allows (`SPORA_MAX_STEPS`). This section
// does not edit the cap, but it patches the whole agent, so the cap it
// carries has to be within the ceiling too.
// The ceiling the backend published. A backend that publishes none has
// no bound to hold a cap to, so the cap is left alone.
const publishedMaxAgentSteps = computed(() => runtimeConfig.publishedMaxAgentSteps)

/**
 * The note tool and its operation names, spelled as the model sees them.
 *
 * Not catalogue keys: a tool and operation name are identifiers the LLM
 * dispatches on, so they stay in English everywhere they are shown — and the
 * operator has to read the same names the model does.
 */
const NOTE_TOOL_NAME = 'agent'
const READ_NOTES_OPERATION = 'read_notes'
const WRITE_NOTES_OPERATION = 'write_notes'

interface Agent {
  id: number
  name: string
  notes?: string | null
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
// AgentIdentitySection's (web:S1117).
const scope = useId()
const notesId = `${scope}-agent-notes`

watch(
  () => props.agent,
  (next) => {
    form.value = buildInitialIdentityForm(next, publishedMaxAgentSteps.value)
  },
)

// The ceiling arrives with the runtime config, which resolves after the
// form was seeded.
watch(publishedMaxAgentSteps, (limit) => {
  form.value.max_steps = clampMaxSteps(form.value.max_steps, limit)
})

async function save(): Promise<void> {
  if (props.readOnly) return
  error.value = null
  saved.hide()
  saving.value = true
  try {
    await api.patch(
      `/agents/${props.agentId}`,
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
    <div class="flex flex-col gap-1">
      <h2 class="text-base font-semibold">
        {{ t('Notes') }}
      </h2>
      <p class="text-xs text-muted-foreground">
        {{ t('Operator-facing markdown — runbooks, behaviour hints, or context the agent should remember.') }}
        {{ t('Also readable and writable by the agent itself via the') }} <code class="text-xs">{{ NOTE_TOOL_NAME }}</code> {{ t("tool's") }}
        <code class="text-xs">{{ READ_NOTES_OPERATION }}</code> / <code class="text-xs">{{ WRITE_NOTES_OPERATION }}</code> {{ t('operations.') }}
      </p>
    </div>
    <div class="flex flex-col gap-1.5">
      <label
        :for="notesId"
        class="sr-only"
      >{{ t('Notes') }}</label>
      <MarkdownEditor
        :id="notesId"
        v-model="form.notes"
        :rows="12"
        :disabled="readOnly"
        :placeholder="t('Markdown notes (headings, lists, links)…')"
      />
    </div>
    <div class="flex items-center justify-between">
      <p
        v-if="error"
        role="alert"
        data-testid="notes-error"
        class="text-xs text-destructive"
      >
        {{ error }}
      </p>
      <span
        v-else-if="saved.value"
        data-testid="notes-saved"
        class="text-xs text-green-600 dark:text-green-400"
      >{{ t('Saved!') }}</span>
      <span v-else />
      <button
        data-testid="save-notes"
        @click="save"
        :disabled="readOnly || saving"
        class="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
        type="button"
      >
        {{ saving ? t('Saving…') : t('Save Notes') }}
      </button>
    </div>
  </section>
</template>
