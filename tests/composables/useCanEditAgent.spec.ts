/**
 * resolveAgentEditPermission — the ownership-derived edit boundary for the
 * agent settings surfaces. Mirrors the server's split: admins always;
 * personal agents only their owner; group agents their group's owner/admin
 * plus opted-in members.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h, ref, type Ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('@/api/groups', () => ({
  groupsApi: { get: vi.fn() },
}))

import {
  resolveAgentEditPermission,
  resolveAgentDeletePermission,
  useCanEditAgent,
} from '@/composables/useCanEditAgent'
import { useAuthStore } from '@/stores/auth'
import { useGroupDetailStore } from '@/stores/groupDetail'
import { groupsApi } from '@/api/groups'
import type { Group } from '@/types/principal'

const member = { id: 7, is_admin: false }
const admin = { id: 7, is_admin: true }

function group(overrides: Partial<Group> = {}): Group {
  return {
    id: 3,
    name: 'Team',
    description: null,
    principal_id: 30,
    ...overrides,
  }
}

const personalAgent = { principal: { type: 'user' as const, user_id: 7 } }
const othersAgent = { principal: { type: 'user' as const, user_id: 9 } }
const groupAgent = { principal: { type: 'group' as const, group_id: 3 } }

describe('resolveAgentEditPermission', () => {
  it('keeps editing admin-only when the global edit switch is off', () => {
    // Mirrors the server: SPORA_ALLOW_AGENT_EDIT off puts AdminMiddleware
    // on the write routes, so non-admins lose the grant but admins keep it.
    expect(resolveAgentEditPermission(personalAgent, admin, null, false)).toBe(true)
    expect(resolveAgentEditPermission(groupAgent, admin, null, false)).toBe(true)
    expect(resolveAgentEditPermission(personalAgent, member, null, false)).toBe(false)
    expect(resolveAgentEditPermission(groupAgent, member, group({ my_role: 'owner' }), false)).toBe(false)
  })

  it('denies when nobody is signed in', () => {
    expect(resolveAgentEditPermission(groupAgent, null, group({ my_role: 'owner' }))).toBe(false)
    expect(resolveAgentEditPermission(personalAgent, null, null)).toBe(false)
  })

  it('lets a global admin edit any agent', () => {
    expect(resolveAgentEditPermission(groupAgent, admin, null)).toBe(true)
    expect(resolveAgentEditPermission(othersAgent, admin, null)).toBe(true)
    expect(resolveAgentEditPermission({ principal: null }, admin, null)).toBe(true)
  })

  it('lets a personal-agent owner edit their own agent', () => {
    expect(resolveAgentEditPermission(personalAgent, member, null)).toBe(true)
  })

  it('denies a personal agent owned by someone else', () => {
    expect(resolveAgentEditPermission(othersAgent, member, null)).toBe(false)
  })

  it('lets a group owner and a group admin edit', () => {
    expect(resolveAgentEditPermission(groupAgent, member, group({ my_role: 'owner' }))).toBe(true)
    expect(resolveAgentEditPermission(groupAgent, member, group({ my_role: 'admin' }))).toBe(true)
  })

  it('denies an ordinary member when the group did not opt in', () => {
    expect(resolveAgentEditPermission(groupAgent, member, group({ my_role: 'member' }))).toBe(false)
    expect(resolveAgentEditPermission(groupAgent, member, group({ my_role: 'member', allow_member_agent_edit: false }))).toBe(false)
  })

  it('lets an ordinary member edit when the group opted in', () => {
    expect(resolveAgentEditPermission(groupAgent, member, group({ my_role: 'member', allow_member_agent_edit: true }))).toBe(true)
  })

  it('denies when the group detail is unresolved or for another group', () => {
    expect(resolveAgentEditPermission(groupAgent, member, null)).toBe(false)
    expect(resolveAgentEditPermission(groupAgent, member, group({ id: 4, my_role: 'owner' }))).toBe(false)
  })

  it('denies a no-access principal', () => {
    expect(resolveAgentEditPermission({ principal: null }, member, null)).toBe(false)
    expect(resolveAgentEditPermission(null, member, null)).toBe(false)
    expect(resolveAgentEditPermission({ principal: { type: 'group' as const } }, member, group({ my_role: 'owner' }))).toBe(false)
  })
})

describe('resolveAgentDeletePermission', () => {
  it('lets a deletion-only member delete without edit', () => {
    const deletionOnly = group({ my_role: 'member', allow_member_agent_deletion: true })
    expect(resolveAgentDeletePermission(groupAgent, member, deletionOnly)).toBe(true)
    expect(resolveAgentEditPermission(groupAgent, member, deletionOnly)).toBe(false)
  })

  it('denies an edit-only member and a member with neither grant', () => {
    expect(resolveAgentDeletePermission(
      groupAgent,
      member,
      group({ my_role: 'member', allow_member_agent_edit: true }),
    )).toBe(false)
    expect(resolveAgentDeletePermission(groupAgent, member, group({ my_role: 'member' }))).toBe(false)
  })

  it('lets a group owner and a group admin delete', () => {
    expect(resolveAgentDeletePermission(groupAgent, member, group({ my_role: 'owner' }))).toBe(true)
    expect(resolveAgentDeletePermission(groupAgent, member, group({ my_role: 'admin' }))).toBe(true)
  })

  it('lets a personal-agent owner delete their own agent', () => {
    expect(resolveAgentDeletePermission(personalAgent, member, null)).toBe(true)
    expect(resolveAgentDeletePermission(othersAgent, member, null)).toBe(false)
  })

  it('lets a global admin delete any agent and denies nobody-signed-in', () => {
    expect(resolveAgentDeletePermission(groupAgent, admin, null)).toBe(true)
    expect(resolveAgentDeletePermission(groupAgent, null, group({ my_role: 'owner' }))).toBe(false)
  })

  it('keeps deletion admin-only when the global deletion switch is off', () => {
    // Mirrors the server: SPORA_ALLOW_AGENT_DELETION off puts
    // AdminMiddleware on the DELETE route.
    expect(resolveAgentDeletePermission(personalAgent, admin, null, false)).toBe(true)
    expect(resolveAgentDeletePermission(personalAgent, member, null, false)).toBe(false)
    expect(resolveAgentDeletePermission(groupAgent, member, group({ my_role: 'owner' }), false)).toBe(false)
  })

  it('denies when the group detail is unresolved or for another group', () => {
    expect(resolveAgentDeletePermission(groupAgent, member, null)).toBe(false)
    expect(resolveAgentDeletePermission(groupAgent, member, group({ id: 4, my_role: 'owner' }))).toBe(false)
  })
})

describe('useCanEditAgent group-load retry', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  function mountHook(agent: unknown) {
    let hook: ReturnType<typeof useCanEditAgent> | null = null
    const Harness = defineComponent({
      setup() {
        hook = useCanEditAgent(ref(agent as never))
        return () => h('div')
      },
    })
    const wrapper = mount(Harness)
    return { wrapper, hook: () => hook! }
  }

  it('exposes the load failure and retries the same group', async () => {
    useAuthStore().user = { id: 7, is_admin: false } as never
    const store = useGroupDetailStore()
    const fetch = vi.spyOn(store, 'fetchDetail')
    fetch.mockRejectedValueOnce(new Error('boom'))
    // The spy replaces the store, so it has to do the store's own job of
    // caching the group the resolver reads.
    fetch.mockImplementation(async (id: number) => {
      store.group = group({ id, my_role: 'member', allow_member_agent_edit: true })
      return store.group
    })

    const { wrapper, hook } = mountHook(groupAgent)
    await flushPromises()
    expect(fetch).toHaveBeenCalledWith(3)
    expect(hook().groupLoadError.value).toBeTruthy()
    expect(hook().canEdit.value).toBe(false)

    await hook().retryGroupLoad()
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(hook().groupLoadError.value).toBeNull()
    expect(hook().canEdit.value).toBe(true)
    wrapper.unmount()
  })

  function deferredApi() {
    const pending = new Map<number, Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }>>()
    vi.mocked(groupsApi.get).mockImplementation((id: number) => new Promise((resolve, reject) => {
      const list = pending.get(id) ?? []
      list.push({ resolve: resolve as (v: unknown) => void, reject })
      pending.set(id, list)
    }))
    return pending
  }

  function mountHookRef(agentRef: Ref<unknown>) {
    let hook: ReturnType<typeof useCanEditAgent> | null = null
    const Harness = defineComponent({
      setup() {
        hook = useCanEditAgent(agentRef as never)
        return () => h('div')
      },
    })
    const wrapper = mount(Harness)
    return { wrapper, hook: () => hook! }
  }

  it('a late success for a superseded group does not clear the newer failure', async () => {
    useAuthStore().user = { id: 7, is_admin: false } as never
    const pending = deferredApi()
    const agentRef = ref<{ principal: { type: 'group'; group_id: number } }>({ principal: { type: 'group', group_id: 9 } })
    const { wrapper, hook } = mountHookRef(agentRef)
    await flushPromises()

    agentRef.value = { principal: { type: 'group', group_id: 3 } }
    await flushPromises()

    pending.get(3)![0].reject(new Error('group B failed'))
    await flushPromises()
    expect(hook().groupLoadError.value).toBeTruthy()

    pending.get(9)![0].resolve(group({ id: 9 }))
    await flushPromises()
    expect(hook().groupLoadError.value).toBeTruthy()
    wrapper.unmount()
  })

  it('returning to a cached group supersedes a pending fetch for another group', async () => {
    useAuthStore().user = { id: 7, is_admin: false } as never
    const pending = deferredApi()
    const agentRef = ref<{ principal: { type: 'group'; group_id: number } }>({ principal: { type: 'group', group_id: 3 } })
    const { wrapper, hook } = mountHookRef(agentRef)
    await flushPromises()

    pending.get(3)![0].resolve(group({ id: 3, my_role: 'owner' }))
    await flushPromises()
    expect(useGroupDetailStore().group?.id).toBe(3)
    expect(hook().canEdit.value).toBe(true)

    agentRef.value = { principal: { type: 'group', group_id: 9 } }
    await flushPromises()
    agentRef.value = { principal: { type: 'group', group_id: 3 } }
    await flushPromises()

    pending.get(9)![0].resolve(group({ id: 9 }))
    await flushPromises()
    expect(useGroupDetailStore().group?.id).toBe(3)
    expect(hook().canEdit.value).toBe(true)
    wrapper.unmount()
  })
})
