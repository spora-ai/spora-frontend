<script setup lang="ts">
/**
 * EditUserModal — dialog for editing user details.
 */
import { ref, watch } from 'vue'
import type { User } from '@/types/user'
import { ApiError } from '@/api/client'
import { useUsersStore } from '@/stores/users'
import { useToast } from '@/composables/useToast'
import Modal from '@/components/Modal.vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps<{
  user: User | null
  modelValue: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const usersStore = useUsersStore()
const toast = useToast()
const saving = ref(false)
const editError = ref<string | null>(null)

const form = ref({
  name: '',
  isAdmin: false,
  canConsole: false,
  canCreateGroup: false,
  canCreateAgent: false,
  suspended: false,
  verified: false,
})

watch(() => props.user, (user) => {
  if (user) {
    // Effective access mirrors `canAccessConsole` & friends: ADMIN implies
    // the three bits, so an admin shows them checked even without the
    // explicit role grant.
    const isAdmin = user.is_admin === true || user.roles.includes('ADMIN')
    form.value = {
      name: user.name ?? '',
      isAdmin,
      canConsole: isAdmin || user.roles.includes('CONSOLE'),
      canCreateGroup: isAdmin || user.roles.includes('CREATE_GROUP'),
      canCreateAgent: isAdmin || user.roles.includes('CREATE_AGENT'),
      suspended: user.roles.includes('SUSPENDED'),
      verified: user.verified,
    }
    editError.value = null
  }
}, { immediate: true })

async function save(): Promise<void> {
  if (!props.user) return
  saving.value = true
  editError.value = null
  try {
    // Baselines come from the live store entry, which already includes grants
    // accepted by an earlier partially failed save; props.user is the snapshot
    // from when the dialog opened and would miss a revoke on retry.
    const current = usersStore.users.find((u) => u.id === props.user.id) ?? props.user
    const wasAdmin = current.is_admin === true || current.roles.includes('ADMIN')
    const wasConsole = current.roles.includes('CONSOLE')
    const wasCreateGroup = current.roles.includes('CREATE_GROUP')
    const wasCreateAgent = current.roles.includes('CREATE_AGENT')
    const isAdmin = form.value.isAdmin

    await usersStore.updateUser(props.user.id, {
      name: form.value.name,
      suspended: form.value.suspended,
      verified: form.value.verified,
    })

    if (wasAdmin && !isAdmin) {
      await usersStore.revokeRole(props.user.id, 'ADMIN')
    } else if (!wasAdmin && isAdmin) {
      await usersStore.grantRole(props.user.id, 'ADMIN')
    }

    // ADMIN implies all three bits, so the explicit grants only matter once
    // the final state is not admin. Syncing them when the final state is
    // admin would grant roles that are already implied.
    if (!isAdmin) {
      if (form.value.canConsole && !wasConsole) {
        await usersStore.grantRole(props.user.id, 'CONSOLE')
      } else if (!form.value.canConsole && wasConsole) {
        await usersStore.revokeRole(props.user.id, 'CONSOLE')
      }
      if (form.value.canCreateGroup && !wasCreateGroup) {
        await usersStore.grantRole(props.user.id, 'CREATE_GROUP')
      } else if (!form.value.canCreateGroup && wasCreateGroup) {
        await usersStore.revokeRole(props.user.id, 'CREATE_GROUP')
      }
      if (form.value.canCreateAgent && !wasCreateAgent) {
        await usersStore.grantRole(props.user.id, 'CREATE_AGENT')
      } else if (!form.value.canCreateAgent && wasCreateAgent) {
        await usersStore.revokeRole(props.user.id, 'CREATE_AGENT')
      }
    }

    toast.success(t('User updated.'))
    emit('update:modelValue', false)
  } catch (e) {
    editError.value = e instanceof ApiError ? e.message : t('Failed to update user.')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Modal
    :model-value="modelValue"
    :title="t('Edit {email}', { email: user?.email ?? '' })"
    size="sm"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <form
      @submit.prevent="save"
      class="flex flex-col gap-4"
    >
      <div class="flex flex-col gap-1.5">
        <label
          for="edit-name"
          class="text-sm font-medium"
        >{{ t('Name') }}</label>
        <input
          id="edit-name"
          v-model="form.name"
          type="text"
          :placeholder="t('Display name (optional)')"
          class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
      </div>
      <div class="flex items-start gap-3">
        <input
          id="edit-admin"
          v-model="form.isAdmin"
          type="checkbox"
          class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring"
        >
        <div class="flex flex-col gap-1">
          <label
            for="edit-admin"
            class="text-sm font-medium"
          >{{ t('Admin') }}</label>
          <p class="text-xs text-muted-foreground">
            {{ t('Full administrative access.') }}
          </p>
        </div>
      </div>
      <div class="flex items-start gap-3">
        <input
          id="edit-console"
          v-model="form.canConsole"
          type="checkbox"
          class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring"
        >
        <div class="flex flex-col gap-1">
          <label
            for="edit-console"
            class="text-sm font-medium"
          >{{ t('Console') }}</label>
          <p class="text-xs text-muted-foreground">
            {{ t('Can open the Spora console. Implied by Admin.') }}
          </p>
        </div>
      </div>
      <div class="flex items-start gap-3">
        <input
          id="edit-create-group"
          v-model="form.canCreateGroup"
          type="checkbox"
          class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring"
        >
        <div class="flex flex-col gap-1">
          <label
            for="edit-create-group"
            class="text-sm font-medium"
          >{{ t('Create group') }}</label>
          <p class="text-xs text-muted-foreground">
            {{ t('Can create groups. Implied by Admin.') }}
          </p>
        </div>
      </div>
      <div class="flex items-start gap-3">
        <input
          id="edit-create-agent"
          v-model="form.canCreateAgent"
          type="checkbox"
          class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring"
        >
        <div class="flex flex-col gap-1">
          <label
            for="edit-create-agent"
            class="text-sm font-medium"
          >{{ t('Create agent') }}</label>
          <p class="text-xs text-muted-foreground">
            {{ t('Can create agents. Implied by Admin.') }}
          </p>
        </div>
      </div>
      <div class="flex items-start gap-3">
        <input
          id="edit-suspended"
          v-model="form.suspended"
          type="checkbox"
          class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring"
        >
        <div class="flex flex-col gap-1">
          <label
            for="edit-suspended"
            class="text-sm font-medium"
          >{{ t('Suspended') }}</label>
          <p class="text-xs text-muted-foreground">
            {{ t('Suspended users cannot log in.') }}
          </p>
        </div>
      </div>
      <div class="flex items-start gap-3">
        <input
          id="edit-verified"
          v-model="form.verified"
          type="checkbox"
          class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring"
        >
        <div class="flex flex-col gap-1">
          <label
            for="edit-verified"
            class="text-sm font-medium"
          >{{ t('Verified') }}</label>
          <p class="text-xs text-muted-foreground">
            {{ t('Verified users have confirmed their email.') }}
          </p>
        </div>
      </div>
      <p
        v-if="editError"
        role="alert"
        class="text-xs text-destructive"
      >
        {{ editError }}
      </p>
    </form>
    <template #footer>
      <div class="flex justify-end gap-2">
        <button
          @click="emit('update:modelValue', false)"
          class="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-background px-4 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          type="button"
        >
          {{ t('Cancel') }}
        </button>
        <button
          @click="save"
          :disabled="saving"
          class="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
          type="button"
        >
          {{ saving ? t('Saving…') : t('Save Changes') }}
        </button>
      </div>
    </template>
  </Modal>
</template>
