/**
 * AgentIdentitySection — identity form + save flow.
 */
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  // The real `ApiError` takes (message, code, status); a mock with the
  // arguments the other way round makes `e.message` the wrong field.
  ApiError: class ApiError extends Error {
    constructor(message: string, public code: string, public status: number) {
      super(message)
      this.name = 'ApiError'
    }
  },
  api: { patch: vi.fn(), get: vi.fn() },
}))

import { api } from '@/api/client'
import AgentIdentitySection from '@/components/agent/settings/AgentIdentitySection.vue'
import { cacheCapability, cachedCapability, clearAgentEffortCache } from '@/composables/agentEffortCache'

const patchMock = api.patch as ReturnType<typeof vi.fn>

const baseAgent = {
  id: 1,
  name: 'Test Agent',
  description: 'desc',
  system_prompt: 'be helpful',
  max_steps: 10,
  allow_followup: true,
  retry_after_minutes: 0,
  max_retries: 0,
  voice_message_retention_count: 5,
}

beforeEach(() => {
  patchMock.mockReset()
  vi.mocked(api.patch).mockReset()
  // The store's `updateAgent` reads the agent the PATCH answered with, so
  // the mock has to carry one.
  vi.mocked(api.patch).mockResolvedValue({ agent: baseAgent } as never)
  patchMock.mockResolvedValue({ agent: baseAgent } as never)
  vi.mocked(api.get).mockReset()
  // The effort capability is cached per agent id at module scope.
  clearAgentEffortCache()
})

describe('AgentIdentitySection', () => {
  // Helpers: ids are now scoped via Vue's useId() so they vary per mount.
  // Find the input/textarea/contenteditable whose nearest ancestor (within
  // the section wrapper) contains the label text. We walk up until we hit a
  // form-field wrapper that holds a <label>, since the MarkdownEditor mock
  // introduces intermediate wrapper divs (md-editor-mock / md-editor-spora).
  const inputByLabel = (wrapper: ReturnType<typeof mount>, label: string): HTMLInputElement | HTMLTextAreaElement | HTMLElement => {
    const el = wrapper.findAll('input, textarea, [contenteditable="true"]').find((node) => {
      let parent: HTMLElement | null = (node.element as HTMLElement).parentElement
      while (parent) {
        const labelEl = parent.querySelector('label')
        if (labelEl?.textContent?.trim().startsWith(label) === true) return true
        parent = parent.parentElement
      }
      return false
    })
    if (!el) throw new Error(`no input for label "${label}"`)
    return el.element as HTMLInputElement | HTMLTextAreaElement | HTMLElement
  }
  const checkboxByLabel = (wrapper: ReturnType<typeof mount>, label: string): HTMLInputElement => {
    const el = wrapper.findAll('input[type="checkbox"]').find((node) => {
      // The checkbox's grandparent <div class="flex items-start gap-3"> wraps
      // the checkbox + a <div> with the label inside it.
      const grand = (node.element as HTMLElement).parentElement?.parentElement
      return grand?.textContent?.includes(label) === true
    })
    if (!el) throw new Error(`no checkbox for label "${label}"`)
    return el.element as HTMLInputElement
  }

  it('renders all identity fields with initial agent values', () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    expect((inputByLabel(wrapper, 'Name') as HTMLInputElement).value).toBe('Test Agent')
    expect((inputByLabel(wrapper, 'Description') as HTMLInputElement).value).toBe('desc')
    // System Prompt now uses MarkdownEditor (md-editor-v3) which renders a
    // contenteditable surface — read its textContent instead of `.value`.
    {
      const sysPromptEl = inputByLabel(wrapper, 'System Prompt')
      const value = (sysPromptEl as HTMLInputElement).value !== undefined
        ? (sysPromptEl as HTMLInputElement).value
        : (sysPromptEl as HTMLElement).textContent
      expect(value).toBe('be helpful')
    }
    expect((inputByLabel(wrapper, 'Max Steps') as HTMLInputElement).value).toBe('10')
    expect(checkboxByLabel(wrapper, 'Allow continuation').checked).toBe(true)
  })

  it('keeps the default when the agent is pointed at another configuration', async () => {
    // The cached capability describes the configuration the agent had
    // before. Reconciling the new default against it would drop a level
    // the *new* configuration offers — and the next save would clear the
    // agent's explicit default.
    // The configuration the agent had offers only 'low'.
    vi.mocked(api.get).mockResolvedValueOnce({
      supported: true,
      levels: [{ value: 'low', label: 'Low' }],
      default: 'low',
    })
    // The one it was pointed at offers 'high' as well.
    vi.mocked(api.get).mockResolvedValue({
      supported: true,
      levels: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }],
      default: 'high',
    })

    const wrapper = mount(AgentIdentitySection, {
      props: { agent: { ...baseAgent, default_effort: 'high' }, agentId: 1 },
    })
    await flushPromises()

    await wrapper.setProps({
      agent: { ...baseAgent, default_effort: 'high', llm_driver_config_id: 99 },
    })
    await flushPromises()

    // The default is not lost: the next save carries it.
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()

    expect(patchMock).toHaveBeenCalledWith('/agents/1', expect.objectContaining({ default_effort: 'high' }))
  })

  it('drops the cached effort capability when the default moves', async () => {
    // The save has to go through the store: the store is what drops the
    // cached capability, and a section that patches on its own would leave
    // the chat holding an answer about the old default.
    cacheCapability(42, { supported: true, levels: [], default: 'low' })

    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 42 },
    })
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()

    expect(cachedCapability(42)).toBeUndefined()
  })

  it('disables the save button when name is empty', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: { ...baseAgent, name: 'Test Agent' }, agentId: 1 },
    })
    const nameInput = wrapper.findAll('input[type="text"]')[0]
    await nameInput.setValue('')
    expect(wrapper.find('[data-testid="save-identity"]').attributes('disabled')).toBeDefined()
  })

  it('sends the right PATCH payload on save and shows Saved!', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 42 },
    })
    const descInput = wrapper.findAll('input[type="text"]').find((i) => i.attributes('placeholder') === 'What does this agent do?')!
    await descInput.setValue('new description')
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    // baseAgent has no `notes` field, so buildInitialIdentityForm seeds it to
// '' and buildIdentityPayload coerces the empty string to null — matches
// the same null-coercion contract as description/system_prompt.
expect(patchMock).toHaveBeenCalledWith('/agents/42', {
      name: 'Test Agent',
      description: 'new description',
      system_prompt: 'be helpful',
      notes: null,
      max_steps: 10,
allow_followup: true,
      retry_after_minutes: 0,
      max_retries: 0,
      voice_message_retention_count: 5,
      default_effort: null,
    })
    expect(wrapper.find('[data-testid="identity-saved"]').exists()).toBe(true)
  })

  it('shows the generic fallback message for non-ApiError rejections', async () => {
    patchMock.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="identity-error"]').text()).toBe('Failed to save.')
  })

  it('uses ApiError.message when an ApiError is thrown', async () => {
    const { ApiError } = await import('@/api/client')
    patchMock.mockRejectedValueOnce(new ApiError('duplicate name', 'CONFLICT', 409))
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="identity-error"]').text()).toBe('duplicate name')
  })

  it('coerces empty description / system_prompt to null in the payload', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: {
        agent: { ...baseAgent, description: '', system_prompt: '' },
        agentId: 1,
      },
    })
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    expect(patchMock).toHaveBeenCalledWith('/agents/1', expect.objectContaining({
      description: null,
      system_prompt: null,
      notes: null,
    }))
  })

  it('renders retry_after_minutes and max_retries with their initial values', () => {
    const wrapper = mount(AgentIdentitySection, {
      props: {
        agent: { ...baseAgent, retry_after_minutes: 5, max_retries: 3 },
        agentId: 1,
      },
    })
    const numInputs = wrapper.findAll('input[type="number"]')
    // Order: max-steps, voice-message-retention, retry-after-minutes, max-retries.
    expect((numInputs[0].element as HTMLInputElement).value).toBe('10')
    expect((numInputs[1].element as HTMLInputElement).value).toBe('5')
    expect((numInputs[2].element as HTMLInputElement).value).toBe('5')
    expect((numInputs[3].element as HTMLInputElement).value).toBe('3')
  })

  it('writes retry_after_minutes and max_retries changes to the PATCH payload', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    const numInputs = wrapper.findAll('input[type="number"]')
    await numInputs[2].setValue('10')
    await numInputs[3].setValue('2')
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    expect(patchMock).toHaveBeenCalledWith('/agents/1', expect.objectContaining({
      retry_after_minutes: 10,
      max_retries: 2,
    }))
  })

  it('renders the voice_message_retention_count input with its initial value', () => {
    const wrapper = mount(AgentIdentitySection, {
      props: {
        agent: { ...baseAgent, voice_message_retention_count: 25 },
        agentId: 1,
      },
    })
    const input = wrapper.find('[data-testid="voice-message-retention-input"]')
    expect(input.exists()).toBe(true)
    expect((input.element as HTMLInputElement).value).toBe('25')
  })

  it('writes voice_message_retention_count changes to the PATCH payload', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    const input = wrapper.find('[data-testid="voice-message-retention-input"]')
    await input.setValue('50')
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    expect(patchMock).toHaveBeenCalledWith('/agents/1', expect.objectContaining({
      voice_message_retention_count: 50,
    }))
  })

  it('treats voice_message_retention_count=0 as a valid manual-cleanup setting (does not drop to default)', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    const input = wrapper.find('[data-testid="voice-message-retention-input"]')
    await input.setValue('0')
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    expect(patchMock).toHaveBeenCalledWith('/agents/1', expect.objectContaining({
      voice_message_retention_count: 0,
    }))
  })

  it('falls back to the default retention count when the agent omits the field', () => {
    const agentWithoutRetention = { ...baseAgent }
    delete (agentWithoutRetention as { voice_message_retention_count?: number }).voice_message_retention_count
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: agentWithoutRetention, agentId: 1 },
    })
    const input = wrapper.find('[data-testid="voice-message-retention-input"]')
    // `?` placeholder shows when the underlying number is 0, but the
    // input is bound via v-model.number so a default of 5 surfaces as
    // the string '5' once mounted.
    expect((input.element as HTMLInputElement).value).toBe('5')
  })

  it('rebuilds the form when the agent prop changes', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    await wrapper.setProps({
      agent: { ...baseAgent, name: 'Renamed Agent', max_steps: 25 },
      agentId: 1,
    })
    const textInputs = wrapper.findAll('input[type="text"]')
    expect((textInputs[0].element as HTMLInputElement).value).toBe('Renamed Agent')
    expect((wrapper.findAll('input[type="number"]')[0].element as HTMLInputElement).value).toBe('25')
  })

  it('toggles allow_followup via the checkbox', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    const checkbox = wrapper.find('input[type="checkbox"]')
    expect((checkbox.element as HTMLInputElement).checked).toBe(true)
    await checkbox.setValue(false)
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    const patchArgs = patchMock.mock.calls[0]
    const payload = patchArgs[1] as Record<string, unknown>
    expect(payload).toEqual(expect.objectContaining({
      allow_followup: false,
    }))
    // Pin the bug fix: the old field name was silently dropped by the
    // operator-side PATCH allowlist, so the toggle has been no-op since
    // AgentResource renamed it. The payload must never carry it.
    expect(Object.keys(payload)).not.toContain('allow_continuation')
  })

  it('renders a control for the agent default effort and sends it', async () => {
    vi.mocked(api.get).mockResolvedValue({
      supported: true,
      levels: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }],
      default: 'high',
    })
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    await flushPromises()

    const select = wrapper.find('[data-testid="effort-select"]')
    expect(select.exists()).toBe(true)
    expect(wrapper.findAll('option').map(option => option.text())).toEqual([
      'Inherit',
      'Low',
      'High',
    ])

    await select.setValue('high')
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    expect(patchMock).toHaveBeenCalledWith('/agents/1', expect.objectContaining({
      default_effort: 'high',
    }))
  })

  it('sends inherit for an agent with no default effort of its own', async () => {
    const wrapper = mount(AgentIdentitySection, {
      props: { agent: baseAgent, agentId: 1 },
    })
    await wrapper.find('[data-testid="save-identity"]').trigger('click')
    await flushPromises()
    expect(patchMock).toHaveBeenCalledWith('/agents/1', expect.objectContaining({
      default_effort: null,
    }))
  })

  describe('read-only', () => {
    it('disables every identity control and the save button', () => {
      const wrapper = mount(AgentIdentitySection, {
        props: { agent: baseAgent, agentId: 1, readOnly: true },
      })
      const disabled = wrapper.findAll('input, select, textarea').every((el) => (el.element as HTMLInputElement).disabled === true)
      expect(disabled).toBe(true)
      expect(wrapper.find('[data-testid="save-identity"]').attributes('disabled')).toBeDefined()
      // The markdown surface reports its disabled state through contenteditable.
      const editor = wrapper.find('[contenteditable]')
      expect(editor.attributes('contenteditable')).toBe('false')
    })

    it('keeps the values visible rather than hiding the section', () => {
      const wrapper = mount(AgentIdentitySection, {
        props: { agent: baseAgent, agentId: 1, readOnly: true },
      })
      expect(wrapper.text()).toContain('Identity')
      expect((wrapper.findAll('input[type="text"]')[0].element as HTMLInputElement).value).toBe('Test Agent')
    })

    it('shows the notice text on a 403 rejection', async () => {
      const { ApiError } = await import('@/api/client')
      patchMock.mockRejectedValueOnce(new ApiError('Forbidden', 'FORBIDDEN', 403))
      const wrapper = mount(AgentIdentitySection, {
        props: { agent: baseAgent, agentId: 1 },
      })
      await wrapper.find('[data-testid="save-identity"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="identity-error"]').text()).toBe('You do not have permission to edit this agent.')
    })
  })
})
