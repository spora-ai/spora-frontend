/**
 * EditUserModal — admin user edit form (roles + display name).
 */
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, beforeEach, vi } from 'vitest'

const updateMock = vi.fn()
const grantMock = vi.fn()
const revokeMock = vi.fn()
const propsMock: { user: User; modelValue: boolean } = {
  user: { id: 1, email: 'a@b.com', username: 'a', name: 'A', is_admin: false, roles: ['USER'], verified: true },
  modelValue: true,
}

const storeUsers: User[] = []

vi.mock('@/stores/users', () => ({
  useUsersStore: () => ({
    users: storeUsers,
    updateUser: updateMock,
    grantRole: grantMock,
    revokeRole: revokeMock,
  }),
}))

const ModalStub = {
  name: 'Modal',
  props: ['modelValue', 'title', 'size'],
  emits: ['update:modelValue', 'close'],
  template: `
    <div v-if="modelValue" class="modal-stub">
      <div class="default-slot"><slot /></div>
      <div class="footer-slot"><slot name="footer" /></div>
    </div>
  `,
}

import EditUserModal from '@/components/admin/EditUserModal.vue'
import type { User } from '@/types/user'

beforeEach(() => {
  updateMock.mockReset()
  updateMock.mockResolvedValue(undefined)
  grantMock.mockReset()
  grantMock.mockResolvedValue(undefined)
  revokeMock.mockReset()
  revokeMock.mockResolvedValue(undefined)
  propsMock.user = { id: 1, email: 'a@b.com', username: 'a', name: 'A', is_admin: false, roles: ['USER'], verified: true }
  propsMock.modelValue = true
  storeUsers.splice(0, storeUsers.length)
})

describe('EditUserModal', () => {
  it('renders nothing when show is false', () => {
    const wrapper = mount(EditUserModal, {
      props: { ...propsMock, modelValue: false },
      global: { stubs: { Modal: ModalStub } },
    })
    expect(wrapper.find('.modal-stub').exists()).toBe(false)
  })

  it('renders the modal when show is true', () => {
    const wrapper = mount(EditUserModal, {
      props: propsMock,
      global: { stubs: { Modal: ModalStub } },
    })
    expect(wrapper.find('.modal-stub').exists()).toBe(true)
  })

  it('calls updateUser on save', async () => {
    const wrapper = mount(EditUserModal, {
      props: propsMock,
      global: { stubs: { Modal: ModalStub } },
    })
    // Find the save button (usually has data-testid or text)
    const buttons = wrapper.findAll('button')
    const saveButton = buttons.find((b) => b.text().toLowerCase().includes('save changes'))
    expect(saveButton).toBeDefined()
    await saveButton!.trigger('click')
    await flushPromises()
    expect(updateMock).toHaveBeenCalled()
    expect(updateMock).toHaveBeenCalledWith(1, expect.objectContaining({ email: 'a@b.com' }))
  })

  it('sends a changed email in the update payload', async () => {
    const wrapper = mount(EditUserModal, {
      props: propsMock,
      global: { stubs: { Modal: ModalStub } },
    })
    await wrapper.find('#edit-email').setValue('new@example.com')
    const saveButton = wrapper.findAll('button').find((b) => b.text().toLowerCase().includes('save changes'))
    await saveButton!.trigger('click')
    await flushPromises()
    expect(updateMock).toHaveBeenCalledWith(1, expect.objectContaining({ email: 'new@example.com' }))
  })

  it('grants CONSOLE / CREATE_GROUP / CREATE_AGENT when the new toggles are checked', async () => {
    const wrapper = mount(EditUserModal, {
      props: propsMock,
      global: { stubs: { Modal: ModalStub } },
    })
    await wrapper.find('#edit-console').setValue(true)
    await wrapper.find('#edit-create-group').setValue(true)
    await wrapper.find('#edit-create-agent').setValue(true)
    const saveButton = wrapper.findAll('button').find((b) => b.text().toLowerCase().includes('save changes'))
    await saveButton!.trigger('click')
    await flushPromises()
    expect(grantMock).toHaveBeenCalledWith(1, 'CONSOLE')
    expect(grantMock).toHaveBeenCalledWith(1, 'CREATE_GROUP')
    expect(grantMock).toHaveBeenCalledWith(1, 'CREATE_AGENT')
  })

  it('revokes CONSOLE when the toggle is cleared for a user who had it', async () => {
    propsMock.user = { id: 1, email: 'a@b.com', username: 'a', name: 'A', is_admin: false, roles: ['CONSOLE'], verified: true }
    const wrapper = mount(EditUserModal, {
      props: propsMock,
      global: { stubs: { Modal: ModalStub } },
    })
    // The checkbox starts checked from the CONSOLE role; clear it.
    const box = wrapper.find('#edit-console')
    expect((box.element as HTMLInputElement).checked).toBe(true)
    await box.setValue(false)
    const saveButton = wrapper.findAll('button').find((b) => b.text().toLowerCase().includes('save changes'))
    await saveButton!.trigger('click')
    await flushPromises()
    expect(revokeMock).toHaveBeenCalledWith(1, 'CONSOLE')
  })

  it('revokes a role granted by an earlier partial save on retry (stale props baseline)', async () => {
    const wrapper = mount(EditUserModal, {
      props: propsMock,
      global: { stubs: { Modal: ModalStub } },
    })
    // First save: grant CONSOLE, then fail on CREATE_GROUP so the modal stays open.
    await wrapper.find('#edit-console').setValue(true)
    await wrapper.find('#edit-create-group').setValue(true)
    grantMock.mockImplementation(async (_id: number, role: string) => {
      if (role === 'CONSOLE') {
        storeUsers.push({ ...propsMock.user, roles: ['CONSOLE'] })
      }
      if (role === 'CREATE_GROUP') {
        throw new Error('grant failed')
      }
    })
    const saveButton = wrapper.findAll('button').find((b) => b.text().toLowerCase().includes('save changes'))
    await saveButton!.trigger('click')
    await flushPromises()
    expect(grantMock).toHaveBeenCalledWith(1, 'CONSOLE')
    expect(wrapper.text()).toContain('Failed to update user.')
    // Retry with Console cleared: baseline must come from the store entry, not props.
    grantMock.mockReset()
    grantMock.mockResolvedValue(undefined)
    revokeMock.mockReset()
    revokeMock.mockResolvedValue(undefined)
    await wrapper.find('#edit-console').setValue(false)
    await wrapper.find('#edit-create-group').setValue(false)
    await saveButton!.trigger('click')
    await flushPromises()
    expect(revokeMock).toHaveBeenCalledWith(1, 'CONSOLE')
  })

  it('falls back to the catalogue sentence when the failure is not an ApiError', async () => {
    updateMock.mockRejectedValueOnce(new Error('network exploded'))
    const wrapper = mount(EditUserModal, {
      props: propsMock,
      global: { stubs: { Modal: ModalStub } },
    })
    const saveButton = wrapper.findAll('button').find((b) => (b.text() ?? '').trim() === 'Save Changes')
    await saveButton!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Failed to update user.')
  })
})
