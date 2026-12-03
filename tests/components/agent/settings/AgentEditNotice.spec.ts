/**
 * AgentEditNotice — the read-only banner every editing surface renders when
 * the viewer may not edit. asserts the notice explains the lock, names the
 * controls it covers, and states the chat/tasks/upload exception.
 */
import { mount } from '@vue/test-utils'
import { describe, it, expect } from 'vitest'
import AgentEditNotice from '@/components/agent/settings/AgentEditNotice.vue'

describe('AgentEditNotice', () => {
  it('names the administrator switch when editing is globally disabled', () => {
    const wrapper = mount(AgentEditNotice, { props: { globallyDisabled: true } })
    const notice = wrapper.find('[data-testid="agent-edit-notice"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('Agent editing is disabled.')
    expect(notice.text()).toContain('administrator')
    expect(notice.text()).toContain('Chat')
  })

  it('explains the lock and lists what it covers', () => {
    const wrapper = mount(AgentEditNotice)
    const notice = wrapper.find('[data-testid="agent-edit-notice"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('You do not have permission to edit this agent.')
    expect(notice.text()).toContain('settings')
    expect(notice.text()).toContain('notes')
    expect(notice.text()).toContain('tools')
  })

  it('states that chat, tasks and uploads are unaffected', () => {
    const wrapper = mount(AgentEditNotice)
    const notice = wrapper.find('[data-testid="agent-edit-notice"]')
    expect(notice.text()).toContain('Chat')
    expect(notice.text()).toContain('tasks')
    expect(notice.text()).toContain('uploads')
  })
})
