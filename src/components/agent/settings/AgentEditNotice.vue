<script setup lang="ts">
/**
 * AgentEditNotice — read-only banner for viewers who may see the agent
 * settings but not change them. The settings stay reachable (the page is
 * not gated); the editing controls underneath render disabled instead, so
 * the only thing a non-editor gets is an explanation, not a redirect.
 */
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <div
    data-testid="agent-edit-notice"
    class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-800 dark:bg-amber-950/30"
  >
    <p class="text-sm font-semibold text-amber-800 dark:text-amber-200">
      {{ t('You do not have permission to edit this agent.') }}
    </p>
    <p class="mt-0.5 text-xs text-amber-700 dark:text-amber-300">
      {{ t('You can view this agent but not change its settings, notes, model or tools. Chat, sending tasks and uploads are unaffected.') }}
    </p>
  </div>
</template>
