import { computed, watch, type Ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useGroupDetailStore } from '@/stores/groupDetail'
import type { Group } from '@/types/principal'

/** The slice of an agent the edit permission depends on. */
export interface AgentEditPrincipal {
  principal?: { type?: 'user' | 'group'; user_id?: number; group_id?: number } | null
}

/** The slice of the signed-in user the edit permission depends on. */
export interface AgentEditUser {
  id: number
  is_admin: boolean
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
): boolean {
  if (user === null) return false
  if (user.is_admin) return true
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
 * `true` when the caller may edit the given agent. Lazily loads the owning
 * group's detail (idempotent in the store) so the member opt-in and the
 * caller's group role resolve; until then a group agent reads as not
 * editable.
 */
export function useCanEditAgent(agentRef: Ref<AgentEditPrincipal | null>) {
  const auth = useAuthStore()
  const groupDetail = useGroupDetailStore()
  const groupId = computed<number | null>(() => {
    const principal = agentRef.value?.principal ?? null
    return principal?.type === 'group' ? (principal.group_id ?? null) : null
  })

  watch(
    groupId,
    (id) => {
      if (id !== null && !groupDetail.isLoadedFor(id)) {
        void groupDetail.fetchDetail(id).catch(() => {
          // A failed load leaves the group unresolved, so the agent reads
          // as not editable and the notice renders — the server still
          // enforces the boundary either way.
        })
      }
    },
    { immediate: true },
  )

  return computed<boolean>(() => resolveAgentEditPermission(
    agentRef.value,
    auth.user,
    groupDetail.group,
  ))
}
