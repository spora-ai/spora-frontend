<script setup lang="ts">
/**
 * GroupSettingsPage — picture + name + description + information form +
 * locations + danger zone.
 *
 * Owner + admin can edit. Member-only sees a read-only view of the group name,
 * description, and picture. Danger zone (transfer + delete) is owner only —
 * see `<GroupDangerZone>` for the visibility check.
 *
 * Mirrors `AgentSettingsPage`: the picture picker is a sibling section above
 * the identity form, not a modal opened from the overview.
 */
import { computed, ref, watch } from 'vue'
import { useGroupDetailStore } from '@/stores/groupDetail'
import { useAuthStore } from '@/stores/auth'
import { useToast } from '@/composables/useToast'
import { ApiError } from '@/api/client'
import GroupDangerZone from '@/components/groups/GroupDangerZone.vue'
import GroupProfilePictureSection from '@/components/groups/GroupProfilePictureSection.vue'
import GroupApiKeysSection from '@/components/groups/GroupApiKeysSection.vue'
import LocationsSection from '@/components/shared/LocationsSection.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import type { LocationPayload } from '@/types/location'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const detailStore = useGroupDetailStore()
const authStore = useAuthStore()
const toast = useToast()

const canEdit = computed<boolean>(() => {
  if (authStore.user?.is_admin) return true
  return detailStore.group?.my_role === 'owner' || detailStore.group?.my_role === 'admin'
})

const groupId = computed<number>(() => detailStore.group?.id ?? 0)

const form = ref<{ name: string; description: string; information: string; allowMemberAgentCreation: boolean; allowMemberAgentDeletion: boolean; allowMemberAgentEdit: boolean }>({
  name: '',
  description: '',
  information: '',
  allowMemberAgentCreation: false,
  allowMemberAgentDeletion: false,
  allowMemberAgentEdit: false,
})
const saving = ref(false)
const savedFlash = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | null = null

watch(
  () => detailStore.group,
  (group) => {
    if (group !== null) {
      form.value = {
        name: group.name,
        description: group.description ?? '',
        information: group.information ?? '',
        allowMemberAgentCreation: group.allow_member_agent_creation ?? false,
        allowMemberAgentDeletion: group.allow_member_agent_deletion ?? false,
        allowMemberAgentEdit: group.allow_member_agent_edit ?? false,
      }
    }
  },
  { immediate: true },
)

async function submit(): Promise<void> {
  if (detailStore.group === null) return
  if (!dirty.value) return
  if (!form.value.name.trim()) return
  saving.value = true
  try {
    await detailStore.updateGroup(detailStore.group.id, {
      name: form.value.name.trim(),
      description: form.value.description || undefined,
      information: informationChange(),
      allow_member_agent_creation: memberCreationChange(),
      allow_member_agent_deletion: memberDeletionChange(),
      allow_member_agent_edit: memberEditChange(),
    })
    savedFlash.value = true
    if (flashTimer) clearTimeout(flashTimer)
    flashTimer = setTimeout(() => { savedFlash.value = false }, 2000)
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : t('Failed to update group.'))
  } finally {
    saving.value = false
  }
}

/**
 * The information block only when it changed. A field the payload does not
 * name is left alone by the server, so sending the block on every save
 * would revert a change another editor made in the meantime.
 */
function informationChange(): string | undefined {
  const stored = (detailStore.group?.information ?? '').trim()
  return form.value.information.trim() === stored ? undefined : form.value.information
}

/** A member toggle, only when it changed. */
function memberToggleChange(stored: boolean, current: boolean): boolean | undefined {
  return current === stored ? undefined : current
}

function memberCreationChange(): boolean | undefined {
  return memberToggleChange(detailStore.group?.allow_member_agent_creation ?? false, form.value.allowMemberAgentCreation)
}

function memberDeletionChange(): boolean | undefined {
  return memberToggleChange(detailStore.group?.allow_member_agent_deletion ?? false, form.value.allowMemberAgentDeletion)
}

function memberEditChange(): boolean | undefined {
  return memberToggleChange(detailStore.group?.allow_member_agent_edit ?? false, form.value.allowMemberAgentEdit)
}

const dirty = computed<boolean>(() => {
  const group = detailStore.group
  if (group === null) return false
  const formName = form.value.name.trim()
  const savedName = group.name.trim()
  const formDesc = form.value.description.trim() || null
  const savedDesc = (group.description ?? '').trim() || null
  const formInfo = form.value.information.trim() || null
  const savedInfo = (group.information ?? '').trim() || null
  const formMemberCreate = form.value.allowMemberAgentCreation
  const savedMemberCreate = group.allow_member_agent_creation ?? false
  const formMemberDelete = form.value.allowMemberAgentDeletion
  const savedMemberDelete = group.allow_member_agent_deletion ?? false
  const formMemberEdit = form.value.allowMemberAgentEdit
  const savedMemberEdit = group.allow_member_agent_edit ?? false
  return formName !== savedName || formDesc !== savedDesc || formInfo !== savedInfo || formMemberCreate !== savedMemberCreate || formMemberDelete !== savedMemberDelete || formMemberEdit !== savedMemberEdit
})

/**
 * The store records a location failure in `locationsError` and the section
 * renders it, so the page only has to keep the rejection from escaping.
 */
function ignoreFailure(failure: Promise<unknown>): void {
  void failure.catch(() => undefined)
}

/**
 * The locations load when the group id becomes known, not on mount.
 *
 * `GroupLayout` fetches the group detail in its own `onMounted`, and a child
 * component's `onMounted` runs first — so on the first entry into a group
 * the store has no group yet and the id is still 0. Watching the id catches
 * the group whenever it arrives, and a second navigation to another group
 * re-loads them.
 */
watch(
  groupId,
  (id) => {
    if (id === 0) return
    ignoreFailure(detailStore.fetchLocations(id))
  },
  { immediate: true },
)

async function createLocation(payload: LocationPayload): Promise<void> {
  await detailStore.createLocation(groupId.value, payload)
}

async function updateLocation(locationId: number, payload: LocationPayload): Promise<void> {
  await detailStore.updateLocation(groupId.value, locationId, payload)
}

function deleteLocation(locationId: number): void {
  ignoreFailure(detailStore.deleteLocation(groupId.value, locationId))
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <div>
      <h1 class="text-lg font-semibold">
        {{ t('Settings') }}
      </h1>
      <p class="text-sm text-muted-foreground mt-0.5">
        {{ t('Update the group\'s metadata or perform destructive actions.') }}
      </p>
    </div>

    <div
      v-if="savedFlash"
      role="alert"
      class="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700"
    >
      {{ t('Group settings saved.') }}
    </div>

    <section v-if="detailStore.group">
      <h2 class="text-sm font-semibold mb-3">
        {{ t('Picture') }}
      </h2>
      <div class="rounded-xl border border-border bg-card p-5">
        <GroupProfilePictureSection
          :group="detailStore.group"
          :group-id="detailStore.group.id"
        />
      </div>
    </section>

    <section>
      <h2 class="text-sm font-semibold mb-3">
        {{ t('Profile') }}
      </h2>
      <form
        @submit.prevent="submit"
        class="rounded-xl border border-border bg-card p-5 flex flex-col gap-4"
      >
        <div class="flex flex-col gap-1.5">
          <label
            for="group-settings-name"
            class="text-sm font-medium"
          >{{ t('Name') }}</label>
          <input
            id="group-settings-name"
            v-model="form.name"
            type="text"
            required
            :disabled="!canEdit"
            class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
          >
        </div>
        <div class="flex flex-col gap-1.5">
          <label
            for="group-settings-description"
            class="text-sm font-medium"
          >{{ t('Description') }}</label>
          <textarea
            id="group-settings-description"
            v-model="form.description"
            rows="3"
            :disabled="!canEdit"
            :placeholder="t('Optional')"
            class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <label
            for="group-settings-information"
            class="text-sm font-medium"
          >{{ t('Group Information') }}</label>
          <MarkdownEditor
            id="group-settings-information"
            v-model="form.information"
            mode="full"
            :rows="6"
            :disabled="!canEdit"
            :placeholder="t('Anything your agents should know about this group — its address, how to reach it, its opening hours. Markdown is supported.')"
          />
        </div>
        <div class="flex items-start gap-3">
          <input
            id="group-settings-member-agent-edit"
            v-model="form.allowMemberAgentEdit"
            :disabled="!canEdit"
            type="checkbox"
            class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring disabled:opacity-60"
          >
          <div class="flex flex-col gap-1">
            <label
              for="group-settings-member-agent-edit"
              class="text-sm font-medium"
            >{{ t('Members may edit agents') }}</label>
            <p class="text-xs text-muted-foreground">
              {{ t('Let ordinary members edit agents in this group. Owners and admins always can.') }}
            </p>
          </div>
        </div>
        <div class="flex items-start gap-3">
          <input
            id="group-settings-member-agent-deletion"
            v-model="form.allowMemberAgentDeletion"
            :disabled="!canEdit"
            type="checkbox"
            class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring disabled:opacity-60"
          >
          <div class="flex flex-col gap-1">
            <label
              for="group-settings-member-agent-deletion"
              class="text-sm font-medium"
            >{{ t('Members may delete agents') }}</label>
            <p class="text-xs text-muted-foreground">
              {{ t('Let ordinary members delete agents in this group. Owners and admins always can.') }}
            </p>
          </div>
        </div>
        <div class="flex items-start gap-3">
          <input
            id="group-settings-member-agent-creation"
            v-model="form.allowMemberAgentCreation"
            :disabled="!canEdit"
            type="checkbox"
            class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring disabled:opacity-60"
          >
          <div class="flex flex-col gap-1">
            <label
              for="group-settings-member-agent-creation"
              class="text-sm font-medium"
            >{{ t('Members may create agents') }}</label>
            <p class="text-xs text-muted-foreground">
              {{ t('Let ordinary members create agents in this group. Owners and admins always can.') }}
            </p>
          </div>
        </div>
        <div class="flex items-center justify-end gap-2">
          <span
            v-if="!canEdit"
            class="text-xs text-muted-foreground mr-auto"
          >
            {{ t('You need owner or admin role to edit this group.') }}
          </span>
          <button
            type="submit"
            :disabled="!canEdit || saving || !dirty"
            class="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90 disabled:opacity-50 disabled:pointer-events-none"
          >
            {{ saving ? t('Saving…') : t('Save Changes') }}
          </button>
        </div>
      </form>
    </section>

    <LocationsSection
      v-if="detailStore.group"
      :locations="detailStore.locations"
      :can-edit="canEdit"
      :loading="detailStore.locationsLoading"
      :error="detailStore.locationsError"
      :create-location="createLocation"
      :update-location="updateLocation"
      @delete="deleteLocation"
    />

    <section v-if="detailStore.group && canEdit">
      <h2 class="text-sm font-semibold mb-3">
        {{ t('Developer access') }}
      </h2>
      <GroupApiKeysSection :group-id="detailStore.group.id" />
    </section>

    <section v-if="detailStore.group">
      <h2 class="text-sm font-semibold mb-3">
        {{ t('Danger zone') }}
      </h2>
      <GroupDangerZone :group="detailStore.group" />
    </section>
  </div>
</template>
