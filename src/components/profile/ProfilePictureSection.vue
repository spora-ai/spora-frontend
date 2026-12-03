<script setup lang="ts">
/**
 * ProfilePictureSection — operator-facing picker for a subject's
 * (agent, group, or user) profile picture. Two tabs:
 *
 *   • Avatar — pick one of 12 archetypes, cycle through 3 variants, and
 *     pick one of 10 colour palettes. All three controls are committed
 *     immediately (optimistic, with rollback on 4xx/5xx).
 *
 *   • Image — upload a single image (PNG / JPEG / WebP, ≤ 1 MiB). The
 *     uploaded asset replaces the archetype avatar; the operator can
 *     re-pick an archetype at any time to switch back. "Remove image"
 *     detaches the asset and reverts to the existing archetype.
 *
 *   • For the `user` subject the component is image-only — the Avatar
 *     tab is hidden via the `showArchetypeTab` prop because users have
 *     no archetype fallback.
 *
 * The component is **subject-agnostic** — the caller passes in
 * `subject` + the three store-backed callbacks (`commit`, `upload`,
 * `remove`). The shared `AgentProfilePictureSection.vue` thin-wraps
 * this for the agent pipeline; `GroupOverviewPage.vue` mounts it
 * directly with the group's store callbacks. State lives in this
 * component only as `pendingFile` / `saving` flags; every change goes
 * through the supplied callbacks so the caller's store owns the data.
 */
import { computed, ref, useId } from 'vue'
import { ApiError } from '@/api/client'
import { useToast } from '@/composables/useToast'
import { ARCHETYPES, VARIANTS, PALETTES, paletteFor } from '@spora-ai/components/lib'
import type { ArchetypeKey, VariantKey } from '@spora-ai/components/lib'
import { Avatar, ArchetypeIcon } from '@spora-ai/components/avatar'
import type { ProfilePicture } from '@/types/profilePicture'
import { Icon } from '@spora-ai/components/icons'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

type ProfilePictureSubject = 'agent' | 'group' | 'user'

type ProfilePicturePatch = {
  archetype?: string | null
  variant_key?: string | null
  palette_key?: string | null
}

// eslint-disable-next-line no-unused-vars
type CommitFn = (patch: ProfilePicturePatch) => Promise<void>
// eslint-disable-next-line no-unused-vars
type UploadFn = (file: File) => Promise<void>

const props = withDefaults(defineProps<{
  subject: ProfilePictureSubject
  /** Display name; the shared Avatar derives the initials fallback. */
  name: string
  profilePicture: ProfilePicture | null
  // commit / upload are required when showArchetypeTab is true (agent /
  // group pipeline), optional otherwise (user pipeline).
  commit?: CommitFn
  upload?: UploadFn
  remove: () => Promise<void>
  showArchetypeTab?: boolean
  /**
   * Read-only viewer: the editing tabs render nothing, so the picture
   * stays inspectable without offering any mutation.
   */
  readOnly?: boolean
}>(), {
  showArchetypeTab: true,
  readOnly: false,
  commit: undefined,
  upload: undefined,
})

const toast = useToast()

type Tab = 'avatar' | 'image'
// Initial tab follows the saved picture so the most recent edit is the
// one the operator wants to manage. The image tab is the only option
// when `showArchetypeTab` is false (user pipeline).
const activeTab = ref<Tab>(
  !props.showArchetypeTab || props.profilePicture?.kind === 'image' ? 'image' : 'avatar',
)

const scope = useId()
const fileInputId = `${scope}-picture-file`
const tabAvatarId = `${scope}-tab-avatar`
const tabImageId = `${scope}-tab-image`
const archetypeGroupId = `${scope}-archetype-group`
const paletteGroupId = `${scope}-palette-group`

const saving = ref<boolean>(false)
const uploading = ref<boolean>(false)
const removing = ref<boolean>(false)
const lastError = ref<string | null>(null)
const pendingFile = ref<File | null>(null)

/** The current archetype avatar as the user sees it. Defaults to assistant/v0. */
const currentArchetype = computed<ArchetypeKey>(() => {
  const a = props.profilePicture?.archetype
  return (ARCHETYPES as readonly string[]).includes(a ?? '') ? (a as ArchetypeKey) : 'assistant'
})

const currentVariant = computed<VariantKey>(() => {
  const v = props.profilePicture?.variant_key
  return (VARIANTS as readonly string[]).includes(v ?? '') ? (v as VariantKey) : 'v0'
})

const currentPalette = computed<string>(() => {
  const p = props.profilePicture?.palette_key
  return typeof p === 'string' && p.length > 0 ? p : 'slate'
})

const isImageKind = computed<boolean>(
  () => props.profilePicture?.kind === 'image',
)

const previewProfilePicture = computed(() => props.profilePicture ?? null)

const sectionLabel = computed<string>(
  () => (props.subject === 'group' ? t('Group Picture') : t('Profile Picture')),
)

const helperCopy = computed<Record<ProfilePictureSubject, string>>(() => ({
  agent: t('Pictures are visible across the dashboard, sidebar, and agent header.'),
  group: t('Pictures appear in the group header, sidebar, and member views.'),
  user: t('Your picture is visible across the dashboard and navbar.'),
}))
const helperSubline = computed<string>(() => helperCopy.value[props.subject])

function nextVariant(v: VariantKey): VariantKey {
  const idx = VARIANTS.indexOf(v)
  return VARIANTS[(idx + 1) % VARIANTS.length] ?? 'v0'
}

async function pickArchetype(archetype: ArchetypeKey): Promise<void> {
  await commitPatch({ archetype })
}

async function cycleVariant(): Promise<void> {
  await commitPatch({ variant_key: nextVariant(currentVariant.value) })
}

async function pickPalette(palette: string): Promise<void> {
  await commitPatch({ palette_key: palette })
}

async function commitPatch(patch: ProfilePicturePatch): Promise<void> {
  if (props.readOnly) return
  if (props.commit === undefined) return
  saving.value = true
  lastError.value = null
  try {
    await props.commit(patch)
  } catch (e) {
    lastError.value = e instanceof ApiError ? e.message : t('Failed to update picture.')
    toast.error(lastError.value)
  } finally {
    saving.value = false
  }
}

function onFileChange(event: Event): void {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  const file = target.files?.[0] ?? null
  pendingFile.value = file
  lastError.value = null
}

async function uploadImage(): Promise<void> {
  if (props.readOnly) return
  const file = pendingFile.value
  if (file === null || props.upload === undefined) return
  uploading.value = true
  lastError.value = null
  try {
    await props.upload(file)
    pendingFile.value = null
    toast.success(`${sectionLabel.value} ${t('updated.')}`)
  } catch (e) {
    lastError.value = e instanceof ApiError ? e.message : t('Upload failed.')
    toast.error(lastError.value)
  } finally {
    uploading.value = false
  }
}

async function removeImage(): Promise<void> {
  if (props.readOnly) return
  removing.value = true
  lastError.value = null
  try {
    await props.remove()
    toast.success(props.showArchetypeTab ? t('Picture reverted to avatar.') : t('Profile picture removed.'))
  } catch (e) {
    lastError.value = e instanceof ApiError ? e.message : t('Failed to remove image.')
    toast.error(lastError.value)
  } finally {
    removing.value = false
  }
}

function clearPending(): void {
  pendingFile.value = null
  lastError.value = null
}

function paletteSwatchStyle(key: string): string {
  const swatch = paletteFor(key)
  return `background-color: ${swatch.background};`
}

const currentPaletteSwatch = computed(() => paletteFor(currentPalette.value))

function archetypeLabel(archetype: ArchetypeKey): string {
  return archetype.charAt(0).toUpperCase() + archetype.slice(1)
}
</script>

<template>
  <section
    class="rounded-xl border border-border bg-card p-5 flex flex-col gap-4"
    data-testid="profile-picture-section"
  >
    <div class="flex items-center justify-between">
      <h2 class="text-base font-semibold">
        {{ sectionLabel }}
      </h2>
      <span
        v-if="saving || uploading || removing"
        class="text-xs text-muted-foreground"
        data-testid="picture-saving"
      >
        {{ t('Saving…') }}
      </span>
    </div>

    <div class="flex items-center gap-4">
      <Avatar
        :name="name"
        :profile-picture="previewProfilePicture"
        size="xl"
      />
      <div class="flex flex-col gap-1 text-sm text-muted-foreground">
        <p v-if="showArchetypeTab">
          {{ t('Operators can pick an archetype avatar or upload a custom image.') }}
        </p>
        <p v-else>
          {{ t('Upload a profile picture to show alongside your name across the app.') }}
        </p>
        <p class="text-xs">
          {{ t('PNG / JPEG / WebP — max 1 MiB.') }} {{ helperSubline }}
        </p>
      </div>
    </div>

    <div
      v-if="!readOnly && showArchetypeTab"
      role="tablist"
      class="flex items-center gap-1 border-b border-border"
    >
      <button
        :id="tabAvatarId"
        role="tab"
        :aria-selected="activeTab === 'avatar'"
        type="button"
        data-testid="tab-avatar"
        @click="activeTab = 'avatar'"
        :class="[
          'px-3 py-1.5 text-sm font-medium border-b-2 -mb-px',
          activeTab === 'avatar'
            ? 'border-primary text-foreground'
            : 'border-transparent text-muted-foreground hover:text-foreground',
        ]"
      >
        {{ t('Avatar') }}
      </button>
      <button
        :id="tabImageId"
        role="tab"
        :aria-selected="activeTab === 'image'"
        type="button"
        data-testid="tab-image"
        @click="activeTab = 'image'"
        :class="[
          'px-3 py-1.5 text-sm font-medium border-b-2 -mb-px',
          activeTab === 'image'
            ? 'border-primary text-foreground'
            : 'border-transparent text-muted-foreground hover:text-foreground',
        ]"
      >
        {{ t('Image') }}
      </button>
    </div>

    <div
      v-if="!readOnly && activeTab === 'avatar'"
      role="tabpanel"
      :aria-labelledby="tabAvatarId"
      class="flex flex-col gap-5"
      data-testid="panel-avatar"
    >
      <fieldset
        class="flex flex-col gap-2 border-0 p-0 m-0"
        :aria-labelledby="archetypeGroupId"
      >
        <legend
          :id="archetypeGroupId"
          class="text-sm font-medium"
        >
          {{ t('Archetype') }}
        </legend>
        <div
          class="grid grid-cols-4 gap-2"
          data-testid="archetype-grid"
        >
          <button
            v-for="archetype in ARCHETYPES"
            :key="archetype"
            type="button"
            :data-testid="`archetype-${archetype}`"
            :aria-pressed="currentArchetype === archetype"
            @click="pickArchetype(archetype)"
            :class="[
              'flex flex-col items-center gap-1 rounded-lg border p-2 text-xs font-medium transition-colors',
              currentArchetype === archetype
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border bg-background text-muted-foreground hover:text-foreground hover:bg-muted',
            ]"
          >
            <!-- `svg-class` wins here: the package sizes its <svg> from an
                 * `@layer components` rule, which Tailwind's later
                 * `@layer utilities` override beats. -->
            <span
              class="h-10 w-10 rounded-lg flex items-center justify-center"
              :style="{ backgroundColor: currentPaletteSwatch.background, color: currentPaletteSwatch.foreground }"
            >
              <ArchetypeIcon
                :archetype="archetype"
                :variant="currentVariant"
                svg-class="h-6 w-6"
              />
            </span>
            <span>{{ archetypeLabel(archetype) }}</span>
          </button>
        </div>
      </fieldset>

      <div class="flex items-center gap-3">
        <span class="text-sm font-medium">{{ t('Variant') }}</span>
        <button
          type="button"
          data-testid="variant-cycle"
          @click="cycleVariant"
          class="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 text-sm font-medium hover:bg-muted"
        >
          <Icon
            name="refresh"
            class="h-3.5 w-3.5"
          />
          <span>{{ currentVariant }}</span>
        </button>
        <span class="text-xs text-muted-foreground">{{ t('3 visual variants per archetype.') }}</span>
      </div>

      <fieldset
        class="flex flex-col gap-2 border-0 p-0 m-0"
        :aria-labelledby="paletteGroupId"
      >
        <legend
          :id="paletteGroupId"
          class="text-sm font-medium"
        >
          {{ t('Palette') }}
        </legend>
        <div
          class="flex flex-wrap gap-2"
          data-testid="palette-grid"
        >
          <button
            v-for="palette in PALETTES"
            :key="palette.key"
            type="button"
            :data-testid="`palette-${palette.key}`"
            :aria-label="t('Palette {name}', { name: palette.label })"
            :aria-pressed="currentPalette === palette.key"
            @click="pickPalette(palette.key)"
            :class="[
              'h-7 w-7 rounded-full border-2 transition-transform',
              currentPalette === palette.key
                ? 'border-foreground scale-110'
                : 'border-transparent hover:scale-105',
            ]"
            :style="paletteSwatchStyle(palette.key)"
          />
        </div>
      </fieldset>
    </div>

    <div
      v-else-if="!readOnly"
      role="tabpanel"
      :aria-labelledby="tabImageId"
      class="flex flex-col gap-3"
      data-testid="panel-image"
    >
      <p class="text-sm text-muted-foreground">
        <template v-if="showArchetypeTab">
          {{ t('Upload a square image for the best result. Replaces the archetype avatar until you re-pick one.') }}
        </template>
        <template v-else>
          {{ t('Upload a square image for the best result.') }}
        </template>
      </p>
      <div
        v-if="isImageKind"
        class="flex flex-col gap-2"
      >
        <div class="text-sm">
          <span class="font-medium">{{ t('Current image:') }}</span>
          <span class="text-muted-foreground"> {{ t('uploaded asset is shown in the preview above.') }}</span>
        </div>
        <button
          type="button"
          data-testid="remove-image"
          :disabled="removing"
          @click="removeImage"
          class="inline-flex h-9 w-fit items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
        >
          {{ removing ? t('Removing…') : (showArchetypeTab ? t('Remove image (revert to avatar)') : t('Remove image')) }}
        </button>
      </div>
      <div class="flex flex-col gap-2">
        <label
          :for="fileInputId"
          class="text-sm font-medium"
        >{{ t('Upload new image') }}</label>
        <input
          :id="fileInputId"
          data-testid="picture-file"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          @change="onFileChange"
          class="block w-full text-sm text-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-foreground hover:file:bg-primary/90"
        >
        <p class="text-xs text-muted-foreground">
          {{ t('PNG / JPEG / WebP, ≤ 1 MiB.') }}
        </p>
        <div
          v-if="pendingFile"
          class="flex items-center gap-2"
        >
          <span
            class="text-xs text-muted-foreground"
            data-testid="pending-file-name"
          >{{ pendingFile.name }}</span>
          <button
            type="button"
            data-testid="upload-image"
            :disabled="uploading"
            @click="uploadImage"
            class="inline-flex h-8 items-center justify-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
          >
            {{ uploading ? t('Uploading…') : t('Upload') }}
          </button>
          <button
            type="button"
            @click="clearPending"
            class="inline-flex h-8 items-center justify-center rounded-lg border border-border bg-background px-3 text-xs font-medium text-muted-foreground hover:bg-muted"
          >
            {{ t('Cancel') }}
          </button>
        </div>
      </div>
    </div>

    <p
      v-if="lastError"
      role="alert"
      data-testid="picture-error"
      class="text-xs text-destructive"
    >
      {{ lastError }}
    </p>
  </section>
</template>
