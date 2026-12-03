<script setup lang="ts">
/**
 * AgentToolsPage — per-agent tool configuration. Route: /agents/:id/tools.
 *
 * Mirrors AgentSettingsPage: renders AgentToolsSection (the tool registry)
 * inside the shared AgentLayout chrome, fetches the agent + LLM config on
 * mount, and watches `currentAgent` so a delete from inside a future danger
 * element here still bounces the user back to the dashboard. The data-load and
 * post-delete wiring is shared with AgentSettingsPage so a future sub-section
 * can drop in without re-implementing it.
 */
import { computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAgentStore } from '@/stores/agent'
import { useLlmConfigsStore } from '@/stores/llmConfigs'
import { useCanEditAgent } from '@/composables/useCanEditAgent'
import { useToast } from '@/composables/useToast'
import AgentLayout from '@/components/layout/AgentLayout.vue'
import AgentEditNotice from '@/components/agent/settings/AgentEditNotice.vue'
import AgentToolsSection from '@/components/agent/settings/AgentToolsSection.vue'

const route = useRoute()
const { t } = useI18n()
const router = useRouter()
const agentStore = useAgentStore()
const llmConfigsStore = useLlmConfigsStore()
const toast = useToast()

const agentId = computed(() => Number(route.params.id))

/**
 * Same contract as AgentSettingsPage: reachable for every viewer, read-only
 * with a notice for viewers who may not edit.
 */
const { canEdit, globalEditDisabled, groupLoadError, retryGroupLoad } = useCanEditAgent(computed(() => agentStore.currentAgent))
const readOnly = computed(() => !canEdit.value)

onMounted(async () => {
  await Promise.all([
    agentStore.fetchAgents(),
    agentStore.fetchAgent(agentId.value),
    llmConfigsStore.ensure(),
  ])
})

watch(
  () => agentStore.currentAgent,
  (newAgent, oldAgent) => {
    if (oldAgent !== null && newAgent === null) {
      toast.success(t('Agent deleted'))
      void router.push({ name: 'dashboard' })
    }
  },
)
</script>

<template>
  <AgentLayout :agent-id="agentId">
    <div
      v-if="!agentStore.currentAgent"
      class="flex-1 flex items-center justify-center text-sm text-muted-foreground"
    >
      {{ t('Loading…') }}
    </div>

    <main
      v-else
      class="flex-1 py-8 px-6 flex flex-col gap-8"
    >
      <!-- A failed group lookup is not a confirmed denial: surface the error
           and let the operator retry instead of reading as read-only. -->
      <div
        v-if="groupLoadError"
        role="alert"
        data-testid="agent-permission-error"
        class="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 flex items-center justify-between gap-3"
      >
        <p class="text-sm text-destructive">
          {{ groupLoadError }}
        </p>
        <button
          type="button"
          data-testid="agent-permission-retry"
          class="shrink-0 inline-flex h-8 items-center rounded-lg border border-border bg-background px-3 text-sm font-medium"
          @click="retryGroupLoad"
        >
          {{ t('Retry') }}
        </button>
      </div>
      <AgentEditNotice
        v-else-if="readOnly"
        :globally-disabled="globalEditDisabled"
      />
      <AgentToolsSection
        :agent="agentStore.currentAgent"
        :agent-id="agentId"
        :read-only="readOnly"
      />
    </main>
  </AgentLayout>
</template>
