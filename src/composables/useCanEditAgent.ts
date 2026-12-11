import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useGroupDetailStore } from '@/stores/groupDetail'
import { useRuntimeConfigStore } from '@/stores/runtimeConfig'
import type { Group } from '@/types/principal'

/** The slice of an agent the edit/delete permission depends on. */
export interface AgentEditPrincipal {
  principal?: { type?: 'user' | 'group'; user_id?: number; group_id?: number } | null
}

/** The slice of the signed-in user the edit/delete permission depends on. */
export interface AgentEditUser {
  id: number
  is_admin: boolean
}

/** Shared lifecycle of lazily loading the owning group for either grant. */
export interface AgentGroupLoad {
  /** `true` once the group loaded (or there is no group); `false` while a load failed. */
  groupLoadError: Ref<string | null>
  /** Re-runs the lookup for the current group even when the id is unchanged. */
  retryGroupLoad: () => Promise<void>
}

/**
 * Whether the signed-in user may mutate the agent: global admins always;
 * personal agents only their owner; group agents their group's owner/admin
 * plus ordinary members the group opted in via `allow_member_agent_edit`.
 * The server enforces the same split — this keeps the settings surfaces
 * read-only (but reachable) for everyone else.
 */
export function resolveAgentEditPermission(
  agent: AgentEditPrincipal | null,
  user: AgentEditUser | null,
  group: Group | null,
  globalEditAllowed = true,
): boolean {
  if (user === null) return false
  if (user.is_admin) return true
  // The switch mirrors the server's AdminMiddleware gate: off keeps
  // editing admin-only, so it only removes the non-admin grants below.
  if (!globalEditAllowed) return false
  const principal = agent?.principal ?? null
  if (principal === null) return false
  if (principal.type === 'user') {
    return principal.user_id !== undefined && principal.user_id === user.id
  }
  if (principal.type === 'group') {
    if (group === null || group.id !== principal.group_id) return false
    return group.my_role === 'owner'
      || group.my_role === 'admin'
      || group.allow_member_agent_edit === true
  }
  return false
}

/**
 * Whether the signed-in user may delete the agent. Mirrors GroupOverviewPage's
 * `canDeleteAgent` (admin, group owner/admin, or the group's
 * `allow_member_agent_deletion` opt-in) extended to personal agents, where
 * only the owner deletes — the edit grant does not imply deletion for group
 * members, so the two grants are resolved independently. The global
 * deletion switch applies the same admin-only rule as the server's
 * AdminMiddleware gate on DELETE, mirroring the edit grant above.
 */
export function resolveAgentDeletePermission(
  agent: AgentEditPrincipal | null,
  user: AgentEditUser | null,
  group: Group | null,
  globalDeleteAllowed = true,
): boolean {
  if (user === null) return false
  if (user.is_admin) return true
  if (!globalDeleteAllowed) return false
  const principal = agent?.principal ?? null
  if (principal === null) return false
  if (principal.type === 'user') {
    return principal.user_id !== undefined && principal.user_id === user.id
  }
  if (principal.type === 'group') {
    if (group === null || group.id !== principal.group_id) return false
    return group.my_role === 'owner'
      || group.my_role === 'admin'
      || group.allow_member_agent_deletion === true
  }
  return false
}

/**
 * Lazily loads the owning group's detail (idempotent in the store) so the
 * member opt-in and the caller's group role resolve. A failed lookup is kept
 * as an error and the next interaction retries it — without the retry the
 * agent would read as not editable until the group changed again.
 */
function useAgentGroupLoad(agentRef: Ref<AgentEditPrincipal | null>): AgentGroupLoad {
  const groupDetail = useGroupDetailStore()
  const groupId = computed<number | null>(() => {
    const principal = agentRef.value?.principal ?? null
    return principal?.type === 'group' ? (principal.group_id ?? null) : null
  })
  const groupLoadError = ref<string | null>(null)

  // The newest load owns the error state. A superseded request that
  // resolves later must neither clear a newer failure nor resurrect one.
  let latestLoad = 0

  async function load(id: number): Promise<void> {
    const request = ++latestLoad
    if (groupDetail.isLoadedFor(id)) {
      // A fetch for a group we have moved past can still be on the wire;
      // the revisit supersedes it so its late response cannot overwrite
      // this cached group.
      groupDetail.supersedePendingDetail()
      groupLoadError.value = null
      return
    }
    try {
      await groupDetail.fetchDetail(id)
      if (request === latestLoad) {
        groupLoadError.value = null
      }
    } catch (e) {
      if (request !== latestLoad) {
        return
      }
      // A failed load leaves the group unresolved, so the agent reads as not
      // editable until the retry succeeds — the server still enforces the
      // boundary either way, but the failure is surfaced instead of presented
      // as a confirmed denial.
      groupLoadError.value = e instanceof Error ? e.message : groupDetail.error
    }
  }

  watch(
    groupId,
    (id) => {
      if (id !== null) void load(id)
      else groupLoadError.value = null
    },
    { immediate: true },
  )

  async function retryGroupLoad(): Promise<void> {
    const id = groupId.value
    if (id !== null) await load(id)
  }

  return { groupLoadError, retryGroupLoad }
}

/**
 * The edit gate both hooks share: the ownership resolution plus the
 * global SPORA_ALLOW_AGENT_EDIT kill switch. One seam so the two hooks
 * cannot drift on what "editable" means (and so the identical wiring
 * does not count as duplicated code).
 */
function useAgentEditGate(agentRef: Ref<AgentEditPrincipal | null>): {
  canEdit: ComputedRef<boolean>
  globalEditDisabled: ComputedRef<boolean>
} {
  const auth = useAuthStore()
  const groupDetail = useGroupDetailStore()
  const runtimeConfig = useRuntimeConfigStore()
  return {
    canEdit: computed<boolean>(() => resolveAgentEditPermission(
      agentRef.value,
      auth.user,
      groupDetail.group,
      runtimeConfig.allowAgentEdit,
    )),
    globalEditDisabled: computed<boolean>(() => !runtimeConfig.allowAgentEdit),
  }
}

/**
 * `true` when the caller may edit the given agent, plus the load-error/retry
 * lifecycle for the owning group's lookup.
 */
export function useCanEditAgent(agentRef: Ref<AgentEditPrincipal | null>): {
  canEdit: ComputedRef<boolean>
  globalEditDisabled: ComputedRef<boolean>
  groupLoadError: Ref<string | null>
  retryGroupLoad: () => Promise<void>
} {
  const { canEdit, globalEditDisabled } = useAgentEditGate(agentRef)
  const { groupLoadError, retryGroupLoad } = useAgentGroupLoad(agentRef)
  return {
    canEdit,
    globalEditDisabled,
    groupLoadError,
    retryGroupLoad,
  }
}

/**
 * Both grants sharing one group lookup, for pages that gate mutations and
 * deletion independently (the settings page). One watcher, one retry, one
 * error — the two composables above each own a private watcher and would
 * fetch the same group twice on mount.
 */
export function useAgentPermissions(agentRef: Ref<AgentEditPrincipal | null>): {
  canEdit: ComputedRef<boolean>
  canDelete: ComputedRef<boolean>
  globalEditDisabled: ComputedRef<boolean>
  groupLoadError: Ref<string | null>
  retryGroupLoad: () => Promise<void>
} {
  const auth = useAuthStore()
  const groupDetail = useGroupDetailStore()
  const runtimeConfig = useRuntimeConfigStore()
  const { canEdit, globalEditDisabled } = useAgentEditGate(agentRef)
  const { groupLoadError, retryGroupLoad } = useAgentGroupLoad(agentRef)
  return {
    canEdit,
    globalEditDisabled,
    canDelete: computed<boolean>(() => resolveAgentDeletePermission(
      agentRef.value,
      auth.user,
      groupDetail.group,
      runtimeConfig.allowAgentDeletion,
    )),
    groupLoadError,
    retryGroupLoad,
  }
}

/**
 * `true` when the caller may delete the given agent, plus the load-error/retry
 * lifecycle for the owning group's lookup.
 */
export function useCanDeleteAgent(agentRef: Ref<AgentEditPrincipal | null>): {
  canDelete: ComputedRef<boolean>
  groupLoadError: Ref<string | null>
  retryGroupLoad: () => Promise<void>
} {
  const auth = useAuthStore()
  const groupDetail = useGroupDetailStore()
  const runtimeConfig = useRuntimeConfigStore()
  const { groupLoadError, retryGroupLoad } = useAgentGroupLoad(agentRef)
  return {
    canDelete: computed<boolean>(() => resolveAgentDeletePermission(
      agentRef.value,
      auth.user,
      groupDetail.group,
      runtimeConfig.allowAgentDeletion,
    )),
    groupLoadError,
    retryGroupLoad,
  }
}
