<script setup lang="ts">
/**
 * UsersPage — admin user management page.
 * Route: /settings/admin/users
 */
import { ref, computed, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUsersStore } from '@/stores/users'
import type { User } from '@/types/user'
import type { Group } from '@/types/principal'
import { ApiError } from '@/api/client'
import { groupsApi } from '@/api/groups'
import { useToast } from '@/composables/useToast'
import { Icon } from '@spora-ai/components/icons'
import Modal from '@/components/Modal.vue'
import DeleteUserModal from '@/components/admin/DeleteUserModal.vue'
import EditUserModal from '@/components/admin/EditUserModal.vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const auth = useAuthStore()
const usersStore = useUsersStore()
const toast = useToast()
const router = useRouter()


const deletingUser = ref<User | null>(null)

const isDeleteOpen = computed({
  get: () => deletingUser.value !== null,
  set: (val: boolean) => { if (!val) deletingUser.value = null },
})

function openDelete(user: User): void {
  deletingUser.value = user
}

const currentPage = ref(1)
const lastPage = ref(1)

onMounted(async () => {
  await loadPage(1)
})

async function loadPage(page: number): Promise<void> {
  try {
    const result = await usersStore.fetchUsers(page)
    currentPage.value = result.current_page
    lastPage.value = result.last_page
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : t('Failed to load users.'))
  }
}

// Create modal

const showCreate = ref(false)
const createForm = ref({ email: '', password: '', verified: false, groupIds: [] as number[] })
const creating = ref(false)
const createError = ref<string | null>(null)
const createGroups = ref<Group[]>([])
const groupsLoading = ref(false)
const groupsError = ref(false)
let groupsRequest = 0

async function loadCreateGroups(): Promise<void> {
  const request = ++groupsRequest
  groupsLoading.value = true
  groupsError.value = false
  try {
    const groups = await groupsApi.list()
    if (!Array.isArray(groups)) throw new Error('Invalid groups response')
    if (request === groupsRequest) createGroups.value = groups
  } catch {
    if (request === groupsRequest) groupsError.value = true
  } finally {
    if (request === groupsRequest) groupsLoading.value = false
  }
}

watch(showCreate, (open) => {
  if (open) {
    void loadCreateGroups()
  } else {
    groupsRequest++
    groupsLoading.value = false
    groupsError.value = false
    createGroups.value = []
    createForm.value = { email: '', password: '', verified: false, groupIds: [] }
    createError.value = null
  }
})

function updateCreateGroup(id: number, checked: boolean): void {
  const selected = createForm.value.groupIds
  if (checked && !selected.includes(id)) {
    createForm.value.groupIds = [...selected, id]
  } else if (!checked) {
    createForm.value.groupIds = selected.filter((groupId) => groupId !== id)
  }
}

async function createUser(): Promise<void> {
  if (creating.value || !createForm.value.email.trim() || createForm.value.password.length < 8) return
  createError.value = null
  creating.value = true
  try {
    const result = await usersStore.createUserWithStatus({
      email: createForm.value.email,
      password: createForm.value.password,
      ...(createForm.value.verified ? { verified: true } : {}),
      ...(createForm.value.groupIds.length ? { group_ids: [...createForm.value.groupIds] } : {}),
    })
    if (result.verification_email_sent === false) {
      toast.warning(t('User created. Confirmation email delivery failed.'))
    } else {
      toast.success(t('User created.'))
    }
    showCreate.value = false
  } catch (e) {
    if (showCreate.value) createError.value = e instanceof ApiError ? e.message : t('Failed to create user.')
  } finally {
    creating.value = false
  }
}

// Invitation links are shown only until the dialog is closed.
const showInvitation = ref(false)
const creatingInvitation = ref(false)
const isInvitationOpen = computed({
  get: () => showInvitation.value,
  set: (open: boolean) => {
    if (!open && creatingInvitation.value) return
    showInvitation.value = open
  },
})
const invitationEmail = ref('')
const invitationError = ref<string | null>(null)
const invitationLink = ref('')
const invitationExpiry = ref('')
const linkInput = ref<HTMLInputElement | null>(null)

watch(showInvitation, (open) => {
  if (!open) {
    invitationEmail.value = ''
    invitationError.value = null
    invitationLink.value = ''
    invitationExpiry.value = ''
  }
})

async function createInvitation(): Promise<void> {
  const email = invitationEmail.value.trim()
  if (!email || creatingInvitation.value) return
  invitationError.value = null
  creatingInvitation.value = true
  try {
    const result = await usersStore.createInvitation(email)
    if (!showInvitation.value) return
    const hash = '#' + new URLSearchParams({ token: result.token }).toString()
    const path = router.resolve({ name: 'accept-invitation', hash }).href
    invitationLink.value = new URL(path, window.location.origin).href
    invitationExpiry.value = new Date(result.expires_at).toLocaleString()
  } catch (e) {
    if (!showInvitation.value) return
    invitationError.value = invitationErrorMessage(e)
  } finally {
    creatingInvitation.value = false
  }
}

function invitationErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'EMAIL_TAKEN') {
    return t('This email address is already in use.')
  }
  if (error instanceof ApiError && error.status !== 408 && error.status < 500 && error.code !== 'INVALID_JSON') {
    return error.message
  }
  return t('We could not confirm whether the invitation was created. Creating another link may invalidate a link already sent for this email.')
}

async function copyInvitation(): Promise<void> {
  try {
    if (!navigator.clipboard) throw new Error('Clipboard unavailable')
    await navigator.clipboard.writeText(invitationLink.value)
    toast.success(t('Invitation link copied.'))
  } catch {
    linkInput.value?.focus()
    linkInput.value?.select()
    toast.info(t('Select and copy the invitation link.'))
  }
}

// Edit modal

const editingUser = ref<User | null>(null)

const isEditingOpen = computed({
  get: () => editingUser.value !== null,
  set: (val: boolean) => { if (!val) editingUser.value = null },
})

function openEdit(user: User): void {
  editingUser.value = user
}

// Role changes happen in the edit dialog: the row badges are read-only so
// growing role sets stay legible instead of adding one shortcut per role.

// Verified toggling

const togglingVerified = ref<number | null>(null)

async function toggleVerified(user: User): Promise<void> {
  togglingVerified.value = user.id
  try {
    await usersStore.setVerified(user.id, !user.verified)
    toast.success(user.verified ? t('User marked as verified.') : t('User marked as unverified.'))
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : t('Failed to update verification status.'))
  } finally {
    togglingVerified.value = null
  }
}


function isOwnAccount(user: User): boolean {
  return auth.user?.id === user.id
}
</script>

<template>
  <div class="flex-1 min-w-0">
    <div class="flex items-center justify-between mb-6">
      <div>
        <h1 class="text-xl font-semibold">
          {{ t('Users') }}
        </h1>
        <p class="text-sm text-muted-foreground mt-0.5">
          {{ t('Manage user accounts and roles.') }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          @click="showInvitation = true"
          :disabled="creatingInvitation"
          class="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-background px-4 text-sm font-medium hover:bg-muted"
          type="button"
        >
          {{ t('Invite User') }}
        </button>
        <button
          @click="showCreate = true"
          :disabled="creating"
          class="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90"
          type="button"
        >
          <Icon
            name="plus"
            class="h-4 w-4 mr-1.5"
          />
          {{ t('Create User') }}
        </button>
      </div>
    </div>

    <div
      v-if="usersStore.loading && usersStore.users.length === 0"
      class="flex items-center justify-center py-12 text-sm text-muted-foreground"
    >
      {{ t('Loading…') }}
    </div>

    <div
      v-else-if="usersStore.error && usersStore.users.length === 0"
      class="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
    >
      {{ usersStore.error }}
    </div>

    <div
      v-else
      class="rounded-xl border border-border overflow-x-scroll"
    >
      <table class="w-full text-sm">
        <thead class="bg-muted/40">
          <tr>
            <th class="text-left px-4 py-3 font-medium text-muted-foreground">
              {{ t('ID') }}
            </th>
            <th class="text-left px-4 py-3 font-medium text-muted-foreground">
              {{ t('Email') }}
            </th>
            <th class="text-left px-4 py-3 font-medium text-muted-foreground">
              {{ t('Name') }}
            </th>
            <th class="text-left px-4 py-3 font-medium text-muted-foreground">
              {{ t('Roles') }}
            </th>
            <th class="text-left px-4 py-3 font-medium text-muted-foreground">
              {{ t('Status') }}
            </th>
            <th class="text-left px-4 py-3 font-medium text-muted-foreground">
              {{ t('Verified') }}
            </th>
            <th class="px-4 py-3" />
          </tr>
        </thead>
        <tbody class="divide-y divide-border">
          <tr
            v-for="user in usersStore.users"
            :key="user.id"
            class="hover:bg-muted/20 transition-colors"
          >
            <td class="px-4 py-3 text-muted-foreground font-mono">
              {{ user.id }}
            </td>
            <td class="px-4 py-3">
              {{ user.email }}
            </td>
            <td class="px-4 py-3">
              {{ user.name || '—' }}
            </td>
            <td class="px-4 py-3">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  v-if="user.roles.includes('ADMIN')"
                  class="inline-flex items-center rounded-full bg-primary/10 text-primary text-xs font-medium px-2 py-0.5"
                >{{ t('Admin') }}</span>
                <span
                  v-if="user.roles.includes('CONSOLE')"
                  class="inline-flex items-center rounded-full bg-primary/10 text-primary text-xs font-medium px-2 py-0.5"
                >{{ t('Console') }}</span>
                <span
                  v-if="user.roles.includes('CREATE_GROUP')"
                  class="inline-flex items-center rounded-full bg-muted text-muted-foreground text-xs font-medium px-2 py-0.5"
                >{{ t('Create group') }}</span>
                <span
                  v-if="user.roles.includes('CREATE_AGENT')"
                  class="inline-flex items-center rounded-full bg-muted text-muted-foreground text-xs font-medium px-2 py-0.5"
                >{{ t('Create agent') }}</span>
                <template
                  v-for="role in user.roles.filter(r => r !== 'ADMIN' && r !== 'SUSPENDED' && r !== 'CONSOLE' && r !== 'CREATE_GROUP' && r !== 'CREATE_AGENT')"
                  :key="role"
                >
                  <span class="inline-flex items-center rounded-full bg-muted text-muted-foreground text-xs font-medium px-2 py-0.5">
                    {{ role }}
                  </span>
                </template>
                <span
                  v-if="user.roles.includes('SUSPENDED')"
                  class="inline-flex items-center rounded-full bg-destructive/10 text-destructive text-xs font-medium px-2 py-0.5"
                >{{ t('Suspended') }}</span>
              </div>
            </td>
            <td class="px-4 py-3">
              <span
                v-if="user.roles.includes('SUSPENDED')"
                class="text-xs text-destructive"
              >{{ t('Suspended') }}</span>
              <span
                v-else
                class="text-xs text-green-600 dark:text-green-400"
              >{{ t('Active') }}</span>
            </td>
            <td class="px-4 py-3">
              <button
                @click="toggleVerified(user)"
                :disabled="togglingVerified === user.id"
                :title="user.verified ? t('Mark as unverified') : t('Mark as verified')"
                class="flex items-center justify-center h-7 w-7 rounded-lg transition-colors disabled:opacity-50"
                :class="user.verified ? 'text-green-600 hover:bg-green-600/10' : 'text-muted-foreground hover:bg-muted'"
                type="button"
              >
                <Icon
                  :name="user.verified ? 'check-circle' : 'x'"
                  class="h-4 w-4"
                />
              </button>
            </td>
            <td class="px-4 py-3">
              <div class="flex items-center gap-1 justify-end">
                <button
                  @click="openEdit(user)"
                  :title="t('Edit user')"
                  class="flex items-center justify-center h-7 w-7 rounded-lg text-foreground hover:bg-muted transition-colors"
                  type="button"
                >
                  <Icon
                    name="pencil"
                    class="h-4 w-4"
                  />
                </button>

                <button
                  @click="openDelete(user)"
                  :disabled="isOwnAccount(user)"
                  :title="isOwnAccount(user) ? t('Cannot delete your own account') : t('Delete user')"
                  class="flex items-center justify-center h-7 w-7 rounded-lg text-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                  type="button"
                >
                  <Icon
                    name="trash"
                    class="h-4 w-4"
                  />
                </button>
              </div>
            </td>
          </tr>
          <tr v-if="usersStore.users.length === 0">
            <td
              colspan="8"
              class="px-4 py-8 text-center text-muted-foreground"
            >
              {{ t('No users found.') }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div
      v-if="lastPage > 1"
      class="mt-4 flex items-center justify-between text-sm"
    >
      <span class="text-muted-foreground">{{ t('Page') }} {{ currentPage }} {{ t('of') }} {{ lastPage }}</span>
      <div class="flex gap-2">
        <button
          @click="loadPage(currentPage - 1)"
          :disabled="currentPage <= 1"
          class="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          type="button"
        >
          {{ t('Previous') }}
        </button>
        <button
          @click="loadPage(currentPage + 1)"
          :disabled="currentPage >= lastPage"
          class="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          type="button"
        >
          {{ t('Next') }}
        </button>
      </div>
    </div>
  </div>

  <Modal
    v-model="showCreate"
    :title="t('Create User')"
    size="sm"
    @close="showCreate = false"
  >
    <form
      @submit.prevent="createUser"
      class="flex flex-col gap-4"
    >
      <div class="flex flex-col gap-1.5">
        <label
          for="create-email"
          class="text-sm font-medium"
        >{{ t('Email') }}</label>
        <input
          id="create-email"
          v-model="createForm.email"
          type="email"
          required
          :placeholder="t('user\\@example.com')"
          class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
      </div>
      <div class="flex flex-col gap-1.5">
        <label
          for="create-password"
          class="text-sm font-medium"
        >{{ t('Password') }}</label>
        <input
          id="create-password"
          v-model="createForm.password"
          type="password"
          required
          :placeholder="t('Min. 8 characters')"
          class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
      </div>
      <div class="flex items-start gap-3">
        <input
          id="create-verified"
          v-model="createForm.verified"
          type="checkbox"
          aria-describedby="create-verified-description"
          :disabled="creating"
          class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring"
        >
        <div class="flex flex-col gap-1">
          <label
            for="create-verified"
            class="text-sm font-medium"
          >{{ t('Verified') }}</label>
          <p
            id="create-verified-description"
            class="text-xs text-muted-foreground"
          >
            {{ t('Mark the email address as verified to allow immediate sign-in.') }}
          </p>
        </div>
      </div>
      <fieldset class="flex flex-col gap-2">
        <legend class="text-sm font-medium">
          {{ t('Assign groups (optional)') }}
        </legend>
        <p class="text-xs text-muted-foreground">
          {{ t('Selected groups will be joined as a regular member.') }}
        </p>
        <output
          v-if="groupsLoading"
          class="block text-sm text-muted-foreground"
        >
          {{ t('Loading…') }}
        </output>
        <div
          v-else-if="groupsError"
          class="flex flex-wrap items-center gap-2"
        >
          <p
            role="alert"
            class="text-xs text-destructive"
          >
            {{ t('Failed to load groups.') }}
          </p>
          <button
            type="button"
            class="text-sm underline"
            @click="loadCreateGroups"
          >
            {{ t('Retry') }}
          </button>
        </div>
        <p
          v-else-if="createGroups.length === 0"
          class="text-sm text-muted-foreground"
        >
          {{ t('No groups found.') }}
        </p>
        <div
          v-else
          class="max-h-40 overflow-y-auto space-y-2"
        >
          <label
            v-for="group in createGroups"
            :key="group.id"
            class="flex items-start gap-2 text-sm"
          >
            <input
              type="checkbox"
              :checked="createForm.groupIds.includes(group.id)"
              :disabled="creating"
              class="mt-0.5 h-4 w-4 rounded border-border bg-background text-primary focus:ring-1 focus:ring-ring"
              @change="updateCreateGroup(group.id, ($event.target as HTMLInputElement).checked)"
            >
            {{ group.name }}
          </label>
        </div>
      </fieldset>
      <p
        v-if="createError"
        role="alert"
        class="text-xs text-destructive"
      >
        {{ createError }}
      </p>
    </form>
    <template #footer>
      <div class="flex justify-end gap-2">
        <button
          @click="showCreate = false"
          class="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-background px-4 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          type="button"
        >
          {{ t('Cancel') }}
        </button>
        <button
          @click="createUser"
          :disabled="creating || !createForm.email.trim() || createForm.password.length < 8"
          class="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
          type="button"
        >
          {{ creating ? t('Creating…') : t('Create User') }}
        </button>
      </div>
    </template>
  </Modal>

  <Modal
    v-model="isInvitationOpen"
    :title="t('Invite User')"
    :backdrop-closable="!creatingInvitation"
    size="sm"
  >
    <form
      v-if="!invitationLink"
      id="create-invitation-form"
      class="flex flex-col gap-3"
      :aria-busy="creatingInvitation"
      @submit.prevent="createInvitation"
    >
      <label
        for="invitation-email"
        class="text-sm font-medium"
      >{{ t('Email') }}</label>
      <input
        id="invitation-email"
        v-model="invitationEmail"
        type="email"
        required
        :disabled="creatingInvitation"
        class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      >
      <p
        v-if="invitationError"
        role="alert"
        class="text-xs text-destructive"
      >
        {{ invitationError }}
      </p>
    </form>
    <div
      v-else
      class="flex flex-col gap-3 text-sm"
    >
      <p>
        {{ t('Share this invitation link privately. Creating another link for the same email invalidates this one.') }}
      </p>
      <label
        for="invitation-link"
        class="font-medium"
      >{{ t('Invitation link') }}</label>
      <input
        id="invitation-link"
        ref="linkInput"
        :value="invitationLink"
        readonly
        class="w-full rounded-lg border border-border bg-background px-3 py-2"
        @focus="($event.target as HTMLInputElement).select()"
      >
      <p class="text-muted-foreground">
        {{ t('Expires') }} {{ invitationExpiry }}
      </p>
      <button
        type="button"
        class="self-start rounded-lg border border-border px-3 py-2 font-medium hover:bg-muted"
        @click="copyInvitation"
      >
        {{ t('Copy link') }}
      </button>
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <button
          type="button"
          class="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
          :disabled="creatingInvitation"
          @click="isInvitationOpen = false"
        >
          {{ invitationLink ? t('Close') : t('Cancel') }}
        </button>
        <button
          v-if="!invitationLink"
          type="submit"
          form="create-invitation-form"
          :disabled="creatingInvitation || !invitationEmail.trim()"
          class="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {{ creatingInvitation ? t('Creating…') : t('Create invitation link') }}
        </button>
      </div>
    </template>
  </Modal>

  <EditUserModal
    v-model="isEditingOpen"
    :user="editingUser"
  />

  <DeleteUserModal
    v-model="isDeleteOpen"
    :user="deletingUser"
  />
</template>
