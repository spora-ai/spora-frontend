import { mount } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import AgentSidebar from '@/components/layout/AgentSidebar.vue'
import type { Agent } from '@/types/agent'
import type { Principal } from '@/types/principal'

const makeAgent = (id: number, name: string, overrides: Partial<Agent> = {}): Agent => ({
  id,
  name,
  description: null,
  system_prompt: null,
  principal_id: 1,
  principal: null,
  llm_driver_config_id: null,
  max_steps: 10,
  is_active: true,
  tools: [],
  ...overrides,
})

const mockAgentStore = {
  agents: [] as Agent[],
}

vi.mock('@/stores/agent', () => ({
  useAgentStore: () => mockAgentStore,
}))

const authState: { user: { id: number; is_admin?: boolean; roles?: string[] } | null } = { user: null }

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    get user() { return authState.user },
    get canCreateAgent() {
      return authState.user !== null
        && (authState.user.is_admin === true || (authState.user.roles ?? []).includes('CREATE_AGENT'))
    },
  }),
}))

vi.mock('@/stores/runtimeConfig', () => ({
  useRuntimeConfigStore: () => ({ allowAgentCreation: true }),
}))

const createDialogMock = { open: vi.fn() }

vi.mock('@/stores/createAgentDialog', () => ({
  useCreateAgentDialogStore: () => createDialogMock,
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn(),
  }),
  RouterLink: { name: 'RouterLink', props: ['to'], template: '<a><slot /></a>' },
}))

describe('AgentSidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAgentStore.agents = []
    authState.user = null
    createDialogMock.open.mockClear()
  })

  it('renders agents list from store', () => {
    mockAgentStore.agents = [makeAgent(1, 'Agent One'), makeAgent(2, 'Agent Two')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
    })

    expect(wrapper.text()).toContain('Agent One')
    expect(wrapper.text()).toContain('Agent Two')
  })

  it('highlights the active agent', () => {
    mockAgentStore.agents = [makeAgent(1, 'Agent One'), makeAgent(2, 'Agent Two')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 2 },
    })

    // SonarQube Web:S6819: rows are native <button>s, not <li>s with
    // role="button". The <li> becomes a layout-only container.
    const agentButtons = wrapper.findAll('[aria-label^="Open agent "]')
    expect(agentButtons[1].classes()).toContain('bg-primary/10')
  })

  it('does not highlight inactive agents when agentId does not match', () => {
    mockAgentStore.agents = [makeAgent(1, 'Agent One'), makeAgent(2, 'Agent Two')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 99 },
    })

    const agentButtons = wrapper.findAll('[aria-label^="Open agent "]')
    for (const btn of agentButtons) {
      expect(btn.classes()).not.toContain('bg-primary/10')
    }
  })

  it('shows two-letter agent initials in the avatar circle', () => {
    mockAgentStore.agents = [makeAgent(1, 'My Agent')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
    })

    const avatars = wrapper.findAll('[data-testid="avatar-initials"]')
    expect(avatars[0].text()).toBe('MA')
  })

  it('emits close when an agent is clicked', async () => {
    mockAgentStore.agents = [makeAgent(1, 'Agent One')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 2 },
    })

    // Click handler now lives on the inner <button>; clicking the
    // <li> wrapper no longer fires the navigation handler.
    const agentButtons = wrapper.findAll('[aria-label^="Open agent "]')
    await agentButtons[0].trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('renders extra slot content', () => {
    const wrapper = mount(AgentSidebar, {
      props: { agentId: 0 },
      slots: {
        extra: '<button data-testid="extra-btn">Extra</button>',
      },
    })

    expect(wrapper.find('[data-testid="extra-btn"]').exists()).toBe(true)
  })

  it('has hidden lg:flex class by default (desktop behavior)', () => {
    mockAgentStore.agents = [makeAgent(1, 'Agent')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
    })

    const aside = wrapper.find('aside')
    expect(aside.classes()).toContain('hidden')
    expect(aside.classes()).toContain('lg:flex')
  })

  it('removes hidden class when mobileOpen=true', () => {
    mockAgentStore.agents = [makeAgent(1, 'Agent')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1, mobileOpen: true },
    })

    expect(wrapper.classes()).not.toContain('hidden')
  })

  it('emits close when the mobile backdrop is clicked', async () => {
    mockAgentStore.agents = [makeAgent(1, 'Agent')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1, mobileOpen: true },
    })

    const backdrop = wrapper.find('.bg-black\\/50')
    expect(backdrop.exists()).toBe(true)
    await backdrop.trigger('click')

    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('emits close when the mobile Close button is clicked', async () => {
    mockAgentStore.agents = [makeAgent(1, 'Agent')]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1, mobileOpen: true },
    })

    const closeBtn = wrapper.findAll('button').find((b) => b.attributes('title') === 'Close')
    expect(closeBtn).toBeDefined()
    await closeBtn!.trigger('click')

    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('renders the "My Agents" bucket when caller owns the principal', () => {
    authState.user = { id: 7 }
    mockAgentStore.agents = [
      makeAgent(1, 'Mine', { principal_id: 100, principal: { id: 100, type: 'user', name: 'Me', user_id: 7 } }),
      makeAgent(2, 'Group Bot', { principal_id: 200, principal: { id: 200, type: 'group', name: 'Eng', group_id: 5 } }),
    ]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true } },
    })
    expect(wrapper.text()).toContain('My Agents')
    expect(wrapper.text()).toContain('Eng')
  })

  it('pins the active group bucket at the top and demotes other groups to "Other agents"', () => {
    mockAgentStore.agents = [
      makeAgent(1, 'B Bot', { principal_id: 200, principal: { id: 200, type: 'group', name: 'Beta', group_id: 9 } }),
      makeAgent(2, 'A Bot', { principal_id: 100, principal: { id: 100, type: 'group', name: 'Alpha', group_id: 7 } }),
    ]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true } },
    })
    expect(wrapper.find('[data-testid="pinned-bucket-label"]').text()).toBe('Beta')
    const otherLabels = wrapper.findAll('[data-testid="other-bucket-label"]').map((el) => el.text())
    expect(otherLabels).toEqual(['Alpha'])
    expect(wrapper.find('[data-testid="other-agents-summary"]').text()).toBe('Other agents (1)')
  })

  it('renders "Unfiled" inside the "Other agents" panel for agents with no principal', () => {
    mockAgentStore.agents = [
      makeAgent(1, 'Legacy', { principal: null, principal_id: 0 }),
      makeAgent(2, 'Also Legacy', { principal: null, principal_id: 0 }),
    ]
    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true } },
    })
    // Unfiled is a fallback, not a focal section — it lives inside the
    // "Other agents" panel rather than being pinned at the top.
    expect(wrapper.find('[data-testid="pinned-bucket"]').exists()).toBe(false)
    const panel = wrapper.find('[data-testid="other-agents-panel"]')
    expect(panel.exists()).toBe(true)
    expect(panel.find('[data-testid="other-bucket-label"]').text()).toBe('Unfiled')
    expect(panel.find('[data-testid="other-agents-summary"]').text()).toBe('Other agents (2)')
  })

  it('uses agent.principal.name for the group bucket label, even when the principals store is empty', () => {
    // Sourcing the label from `agent.principal.name` means the sidebar
    // works on first paint — before the operator has visited a page
    // that warms the principals store (`/groups/:id/agents`,
    // `/agents/:id/settings`, the dashboard).
    mockAgentStore.agents = [
      makeAgent(1, 'A', { principal_id: 200, principal: { id: 200, type: 'group', name: 'Engineering', group_id: 9 } }),
    ]
    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true } },
    })
    expect(wrapper.text()).toContain('Engineering')
  })

  it('falls back to "#N" when the agent payload has no principal name', () => {
    // Legacy-fixture regression: an agent whose principal block carries
    // no `name` should still produce a usable bucket heading.
    mockAgentStore.agents = [
      // A legacy payload without a principal name — the sidebar falls back
      // to "#<group id>", so the fixture stays nameless.
      makeAgent(1, 'A', { principal_id: 200, principal: { id: 200, type: 'group', group_id: 9 } as unknown as Principal }),
    ]
    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true } },
    })
    expect(wrapper.text()).toContain('#9')
  })

  it('renders an Open link per group bucket pointing to /groups/:id', () => {
    mockAgentStore.agents = [
      makeAgent(1, 'A', { principal_id: 200, principal: { id: 200, type: 'group', name: 'Eng', group_id: 7 } }),
    ]
    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true, RouterLink: { name: 'RouterLink', props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } },
    })
    const openLink = wrapper.find('a')
    expect(openLink.text()).toBe('Open')
  })

  it('clicking the New Agent (+) button opens the create dialog', async () => {
    authState.user = { id: 7, is_admin: false, roles: ['CREATE_AGENT'] }
    const wrapper = mount(AgentSidebar, {
      props: { agentId: 0 },
      global: { stubs: { Icon: true, Avatar: true } },
    })
    const newBtn = wrapper.findAll('button').find((b) => b.attributes('title') === 'New Agent')
    await newBtn!.trigger('click')
    expect(createDialogMock.open).toHaveBeenCalledWith('choice')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('pins "My Agents" when the active agent belongs to the caller', () => {
    authState.user = { id: 7 }
    mockAgentStore.agents = [
      makeAgent(1, 'Mine', { principal_id: 100, principal: { id: 100, type: 'user', name: 'Me', user_id: 7 } }),
      makeAgent(2, 'Group Bot', { principal_id: 200, principal: { id: 200, type: 'group', name: 'Eng', group_id: 5 } }),
    ]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true } },
    })
    const pinned = wrapper.find('[data-testid="pinned-bucket"]')
    expect(pinned.exists()).toBe(true)
    expect(pinned.find('[data-testid="pinned-bucket-label"]').text()).toBe('My Agents')
    expect(pinned.text()).toContain('Mine')

    const panel = wrapper.find('[data-testid="other-agents-panel"]')
    expect(panel.exists()).toBe(true)
    expect(panel.find('[data-testid="other-agents-summary"]').text()).toBe('Other agents (1)')
  })

  it('does not render a pinned section when the active agentId matches no agent', () => {
    authState.user = { id: 7 }
    mockAgentStore.agents = [
      makeAgent(1, 'Mine', { principal_id: 100, principal: { id: 100, type: 'user', name: 'Me', user_id: 7 } }),
      makeAgent(2, 'Group Bot', { principal_id: 200, principal: { id: 200, type: 'group', name: 'Eng', group_id: 5 } }),
    ]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 999 },
      global: { stubs: { Icon: true, Avatar: true } },
    })
    expect(wrapper.find('[data-testid="pinned-bucket"]').exists()).toBe(false)
    const panel = wrapper.find('[data-testid="other-agents-panel"]')
    expect(panel.exists()).toBe(true)
    expect(panel.find('[data-testid="other-agents-summary"]').text()).toBe('Other agents (2)')
    // "My Agents" itself becomes a label inside the panel when it isn't
    // the focus.
    expect(panel.text()).toContain('My Agents')
    expect(panel.text()).toContain('Eng')
  })

  it('swaps the pinned section when agentId prop changes between groups', async () => {
    mockAgentStore.agents = [
      makeAgent(1, 'Eng Bot', { principal_id: 200, principal: { id: 200, type: 'group', name: 'Eng', group_id: 7 } }),
      makeAgent(2, 'Sales Bot', { principal_id: 300, principal: { id: 300, type: 'group', name: 'Sales', group_id: 9 } }),
    ]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true } },
    })

    let pinned = wrapper.find('[data-testid="pinned-bucket"]')
    expect(pinned.exists()).toBe(true)
    expect(pinned.find('[data-testid="pinned-bucket-label"]').text()).toBe('Eng')
    expect(pinned.text()).toContain('Eng Bot')
    expect(pinned.text()).not.toContain('Sales Bot')

    await wrapper.setProps({ agentId: 2 })

    pinned = wrapper.find('[data-testid="pinned-bucket"]')
    expect(pinned.exists()).toBe(true)
    expect(pinned.find('[data-testid="pinned-bucket-label"]').text()).toBe('Sales')
    expect(pinned.text()).toContain('Sales Bot')
    expect(pinned.text()).not.toContain('Eng Bot')
  })

  // Reload regression: `/agents/:id` and `/tasks/:id` never warm
  // `principalsStore`, so bucketing must work from `agent.principal.user_id`
  // alone.
  it('pins "My Agents" on first paint with no principals store loaded', () => {
    authState.user = { id: 7 }
    mockAgentStore.agents = [
      makeAgent(1, 'Mine', { principal_id: 100, principal: { id: 100, type: 'user', name: 'Me', user_id: 7 } }),
      makeAgent(2, 'Mine Too', { principal_id: 100, principal: { id: 100, type: 'user', name: 'Me', user_id: 7 } }),
      makeAgent(3, 'Other User', { principal_id: 200, principal: { id: 200, type: 'user', name: 'Not Me', user_id: 99 } }),
      makeAgent(4, 'Group Bot', { principal_id: 300, principal: { id: 300, type: 'group', name: 'Eng', group_id: 5 } }),
    ]

    const wrapper = mount(AgentSidebar, {
      props: { agentId: 1 },
      global: { stubs: { Icon: true, Avatar: true } },
    })

    const pinned = wrapper.find('[data-testid="pinned-bucket"]')
    expect(pinned.exists()).toBe(true)
    expect(pinned.find('[data-testid="pinned-bucket-label"]').text()).toBe('My Agents')
    expect(pinned.text()).toContain('Mine')
    expect(pinned.text()).toContain('Mine Too')
    expect(pinned.text()).not.toContain('Other User')
    const panel = wrapper.find('[data-testid="other-agents-panel"]')
    expect(panel.exists()).toBe(true)
    expect(panel.find('[data-testid="other-agents-summary"]').text()).toBe('Other agents (2)')
  })
})
