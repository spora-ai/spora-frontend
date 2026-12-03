/**
 * AgentToolsPage — thin shell that fetches the agent and renders
 * AgentToolsSection. Stubs the section and the layout so the suite only
 * covers the page's own wiring.
 *
 * Each test mounts its own wrapper. The page's `watch(currentAgent, ...)`
 * subscribes to the module-level `currentAgentRef`, so without explicit
 * unmount the previous test's component would still receive updates and
 * consume the next test's mock queue (pushMock/toastSuccessMock).
 */
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref, nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'

const route = { params: { id: '42' } }
const pushMock = vi.fn().mockResolvedValue(undefined)
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push: pushMock }),
}))

const fetchAgentsMock = vi.fn().mockResolvedValue(undefined)
const fetchAgentMock = vi.fn().mockResolvedValue(undefined)
type TestAgent = { id: number; name: string; principal?: { id: number; type: 'user'; name: string; user_id: number } | null }
const currentAgentRef = ref<TestAgent | null>(null)
vi.mock('@/stores/agent', () => ({
  useAgentStore: () => ({
    get currentAgent() { return currentAgentRef.value },
    fetchAgents: fetchAgentsMock,
    fetchAgent: fetchAgentMock,
  }),
}))

const ensureMock = vi.fn().mockResolvedValue(undefined)
vi.mock('@/stores/llmConfigs', () => ({
  useLlmConfigsStore: () => ({ ensure: ensureMock }),
}))

const toastSuccessMock = vi.fn()
vi.mock('@/composables/useToast', () => ({
  useToast: () => ({
    info: vi.fn(),
    error: vi.fn(),
    success: toastSuccessMock,
    warning: vi.fn(),
  }),
}))

const AgentLayoutStub = {
  name: 'AgentLayout',
  props: ['agentId'],
  template: '<div class="agent-layout-stub"><slot /></div>',
}

const ToolsStub = {
  name: 'AgentToolsSection',
  props: ['agent', 'agentId'],
  template: '<div class="tools-stub" :data-agent-id="agentId" />',
}

import AgentToolsPage from '@/pages/AgentToolsPage.vue'
import { useAuthStore } from '@/stores/auth'
import { useGroupDetailStore } from '@/stores/groupDetail'
import { useRuntimeConfigStore } from '@/stores/runtimeConfig'

let mountedWrappers: ReturnType<typeof mount>[] = []

beforeEach(() => {
  setActivePinia(createPinia())
  vi.spyOn(useGroupDetailStore(), 'fetchDetail').mockReset()
  currentAgentRef.value = null
  fetchAgentsMock.mockClear()
  fetchAgentMock.mockClear()
  ensureMock.mockClear()
  pushMock.mockReset()
  toastSuccessMock.mockReset()
  mountedWrappers = []
})

afterEach(() => {
  for (const w of mountedWrappers) w.unmount()
})

function mountPage() {
  const wrapper = mount(AgentToolsPage, {
    global: {
      stubs: {
        AgentLayout: AgentLayoutStub,
        AgentToolsSection: ToolsStub,
      },
    },
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

describe('AgentToolsPage', () => {
  it('shows the loading state until the agent is fetched', async () => {
    const wrapper = mountPage()
    expect(wrapper.text()).toContain('Loading')
    await flushPromises()
  })

  it('fetches the agent and the LLM configs in parallel on mount', async () => {
    mountPage()
    await flushPromises()
    expect(fetchAgentsMock).toHaveBeenCalledTimes(1)
    expect(fetchAgentMock).toHaveBeenCalledWith(42)
    expect(ensureMock).toHaveBeenCalledTimes(1)
  })

  it('parses the route id as a number and passes it down to the tools section', async () => {
    currentAgentRef.value = { id: 42, name: 'Loaded' }
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('.tools-stub').attributes('data-agent-id')).toBe('42')
  })

  it('renders AgentToolsSection once the agent is loaded', async () => {
    currentAgentRef.value = { id: 42, name: 'Loaded' }
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('.tools-stub').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Loading')
  })

  it('shows the edit notice for a viewer who cannot edit', async () => {
    currentAgentRef.value = { id: 42, name: 'Loaded' }
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('[data-testid="agent-edit-notice"]').exists()).toBe(true)
    // The tools section still renders (read-only), not a redirect.
    expect(wrapper.find('.tools-stub').exists()).toBe(true)
    expect(pushMock).not.toHaveBeenCalled()
  })

  it('hides the edit notice for the personal-agent owner', async () => {
    useAuthStore().user = { id: 7, email: 'owner@example.com', username: null, name: 'Owner', is_admin: false, roles: [], verified: true }
    currentAgentRef.value = { id: 42, name: 'Loaded', principal: { id: 1, type: 'user', name: 'Owner', user_id: 7 } }
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('[data-testid="agent-edit-notice"]').exists()).toBe(false)
    expect(wrapper.find('.tools-stub').exists()).toBe(true)
  })

  it('shows the global-disabled notice for the owner when editing is switched off', async () => {
    useRuntimeConfigStore().allowAgentEdit = false
    useAuthStore().user = { id: 7, email: 'owner@example.com', username: null, name: 'Owner', is_admin: false, roles: [], verified: true }
    currentAgentRef.value = { id: 42, name: 'Loaded', principal: { id: 1, type: 'user', name: 'Owner', user_id: 7 } }
    const wrapper = mountPage()
    await flushPromises()
    const notice = wrapper.find('[data-testid="agent-edit-notice"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('Agent editing is disabled.')
    expect(wrapper.find('.tools-stub').exists()).toBe(true)
  })

  it('shows the group-load error with a retry instead of a denial notice', async () => {
    const fetchSpy = vi.mocked(useGroupDetailStore().fetchDetail)
    fetchSpy.mockRejectedValueOnce(new Error('group boom'))
    currentAgentRef.value = {
      id: 42,
      name: 'Loaded',
      principal: { id: 1, type: 'group' as never, name: 'Team', user_id: 7, group_id: 3 },
    } as never
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('[data-testid="agent-permission-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="agent-edit-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="agent-permission-retry"]').exists()).toBe(true)
  })

  it('does not navigate away when currentAgent starts null on mount', async () => {
    mountPage()
    await flushPromises()
    await nextTick()
    expect(pushMock).not.toHaveBeenCalled()
    expect(toastSuccessMock).not.toHaveBeenCalled()
  })

  it('navigates to the dashboard with a success toast when the current agent is cleared', async () => {
    currentAgentRef.value = { id: 42, name: 'Loaded' }
    const wrapper = mountPage()
    await flushPromises()

    currentAgentRef.value = null
    await nextTick()
    await flushPromises()

    expect(toastSuccessMock).toHaveBeenCalledWith('Agent deleted')
    expect(pushMock).toHaveBeenCalledWith({ name: 'dashboard' })
    // "The wrapper exists" is true of every mounted component; what the page
    // owes the operator once the agent is gone is an empty tools area.
    expect(wrapper.find('.tools-stub').exists()).toBe(false)
  })
})
