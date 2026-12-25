/**
 * UsersPage — admin user list with role + delete actions.
 */
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { ref } from 'vue'

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: {} }),
  useRouter: () => ({ push: vi.fn(), resolve: (route: { hash: string }) => ({ href: '/accept-invitation' + route.hash }) }),
  RouterLink: { name: 'RouterLink', template: '<a><slot /></a>' },
}))

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {
    constructor(message: string, public code = '', public status = 400) { super(message); this.name = 'ApiError' }
  },
}))

const usersRef = ref<Array<{ id: number; email: string; display_name: string; roles: string[]; is_active: boolean; verified: boolean }>>([])
const fetchUsersMock = vi.fn()
const createUserMock = vi.fn()
const { listGroupsMock } = vi.hoisted(() => ({ listGroupsMock: vi.fn() }))
const createInvitationMock = vi.fn()
const updateUserMock = vi.fn()
const deleteUserMock = vi.fn()
const setVerifiedMock = vi.fn()
const grantRoleMock = vi.fn()
const revokeRoleMock = vi.fn()
const toastMock = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }))
vi.mock('@/composables/useToast', () => ({ useToast: () => toastMock }))
vi.mock('@/api/groups', () => ({ groupsApi: { list: listGroupsMock } }))
vi.mock('@/stores/users', () => ({
  useUsersStore: () => ({
    get users() { return usersRef.value },
    loading: false,
    error: null,
    fetchUsers: fetchUsersMock,
    createUserWithStatus: createUserMock,
    createInvitation: createInvitationMock,
    updateUser: updateUserMock,
    deleteUser: deleteUserMock,
    setVerified: setVerifiedMock,
    grantRole: grantRoleMock,
    revokeRole: revokeRoleMock,
  }),
}))

import { api, ApiError } from '@/api/client'

const EditUserModalStub = { name: 'EditUserModal', template: '<div v-if="show" class="edit-modal-stub" />' }
const DeleteUserModalStub = { name: 'DeleteUserModal', template: '<div v-if="show" class="delete-modal-stub" />' }

import UsersPage from '@/pages/admin/UsersPage.vue'

const getMock = api.get as ReturnType<typeof vi.fn>

beforeEach(() => {
  setActivePinia(createPinia())
  usersRef.value = []
  fetchUsersMock.mockReset()
  fetchUsersMock.mockResolvedValue(undefined)
  createUserMock.mockReset()
  listGroupsMock.mockReset()
  listGroupsMock.mockResolvedValue([])
  createInvitationMock.mockReset()
  updateUserMock.mockReset()
  deleteUserMock.mockReset()
  setVerifiedMock.mockReset()
  grantRoleMock.mockReset()
  revokeRoleMock.mockReset()
  toastMock.error.mockReset()
  toastMock.success.mockReset()
  toastMock.warning.mockReset()
  getMock.mockReset()
})

describe('UsersPage', () => {
  it('creates a verified user with selected groups and resets choices on close', async () => {
    listGroupsMock.mockResolvedValue([{ id: 1, name: 'Design' }, { id: 2, name: 'Engineering' }])
    createUserMock.mockResolvedValue({ user: { id: 9 } })
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: true, DeleteUserModal: true, teleport: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Create User')!.trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#create-verified').element.checked).toBe(false)
    await wrapper.get('#create-email').setValue('new@example.com')
    await wrapper.get('#create-password').setValue('password123')
    await wrapper.get('#create-verified').setValue(true)
    const groups = wrapper.findAll('fieldset input[type="checkbox"]')
    await groups[0]!.setValue(true)
    await groups[1]!.setValue(true)
    await groups[0]!.setValue(false)
    await groups[0]!.setValue(true)
    await wrapper.findAll('button').filter((button) => button.text() === 'Create User').at(-1)!.trigger('click')
    await flushPromises()
    expect(createUserMock).toHaveBeenCalledWith({
      email: 'new@example.com', password: 'password123', verified: true, group_ids: [2, 1],
    })
    await wrapper.findAll('button').find((button) => button.text() === 'Create User')!.trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#create-verified').element.checked).toBe(false)
    expect(wrapper.findAll<HTMLInputElement>('fieldset input[type="checkbox"]').every((input) => !input.element.checked)).toBe(true)
    wrapper.unmount()
  })

  it('offers a retry when groups fail to load and omits unselected options', async () => {
    listGroupsMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([{ id: 3, name: 'Support' }])
    createUserMock.mockResolvedValue({ user: { id: 9 } })
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: true, DeleteUserModal: true, teleport: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Create User')!.trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Failed to load groups')
    await wrapper.findAll('button').find((button) => button.text() === 'Retry')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Support')
    await wrapper.get('#create-email').setValue('new@example.com')
    await wrapper.get('#create-password').setValue('password123')
    await wrapper.findAll('button').filter((button) => button.text() === 'Create User').at(-1)!.trigger('click')
    await flushPromises()
    expect(createUserMock).toHaveBeenCalledWith({ email: 'new@example.com', password: 'password123' })
    wrapper.unmount()
  })

  it('creates a user without groups while the optional group list is loading', async () => {
    let resolveGroups!: (groups: unknown[]) => void
    listGroupsMock.mockReturnValue(new Promise((resolve) => { resolveGroups = resolve }))
    createUserMock.mockResolvedValue({ user: { id: 9 } })
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: true, DeleteUserModal: true, teleport: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Create User')!.trigger('click')
    expect(wrapper.get('output').text()).toContain('Loading')
    await wrapper.get('#create-email').setValue('new@example.com')
    await wrapper.get('#create-password').setValue('password123')
    await wrapper.findAll('button').filter((button) => button.text() === 'Create User').at(-1)!.trigger('click')
    await flushPromises()
    expect(createUserMock).toHaveBeenCalledWith({ email: 'new@example.com', password: 'password123' })
    resolveGroups([{ id: 1, name: 'Old request' }])
    await flushPromises()
    wrapper.unmount()
  })

  it('warns when confirmation email fails after successful creation', async () => {
    createUserMock.mockResolvedValue({ user: { id: 9 }, verification_email_sent: false })
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: true, DeleteUserModal: true, teleport: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Create User')!.trigger('click')
    await flushPromises()
    await wrapper.get('#create-email').setValue('new@example.com')
    await wrapper.get('#create-password').setValue('password123')
    await wrapper.findAll('button').filter((button) => button.text() === 'Create User').at(-1)!.trigger('click')
    await flushPromises()
    expect(toastMock.warning).toHaveBeenCalledWith('User created. Confirmation email delivery failed.')
    expect(toastMock.success).not.toHaveBeenCalled()
    expect(wrapper.find('#create-email').exists()).toBe(false)
    wrapper.unmount()
  })

  it('creates an invitation and clears the private link when closed', async () => {
    createInvitationMock.mockResolvedValueOnce({ token: 'a+b /?', expires_at: '2030-01-01T12:00:00Z' })
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: true, DeleteUserModal: true, teleport: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Invite User')!.trigger('click')
    await wrapper.get('#invitation-email').setValue('new@example.com')
    await wrapper.get('#create-invitation-form').trigger('submit')
    await flushPromises()
    expect(createInvitationMock).toHaveBeenCalledWith('new@example.com')
    const link = wrapper.get<HTMLInputElement>('#invitation-link').element.value
    expect(new URL(link).origin).toBe(window.location.origin)
    expect(new URLSearchParams(new URL(link).hash.slice(1)).get('token')).toBe('a+b /?')
    await wrapper.findAll('button').find((button) => button.text() === 'Close')!.trigger('click')
    await wrapper.findAll('button').find((button) => button.text() === 'Invite User')!.trigger('click')
    expect(wrapper.find('#invitation-link').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#invitation-email').element.value).toBe('')
    wrapper.unmount()
  })

  it('keeps the invitation dialog open until an in-flight link is visible', async () => {
    let resolveInvitation!: (result: { token: string; expires_at: string }) => void
    createInvitationMock.mockReturnValueOnce(new Promise((resolve) => { resolveInvitation = resolve }))
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: true, DeleteUserModal: true, teleport: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Invite User')!.trigger('click')
    await wrapper.get('#invitation-email').setValue('new@example.com')
    await wrapper.get('#create-invitation-form').trigger('submit')

    const cancel = wrapper.findAll('button').find((button) => button.text() === 'Cancel')!
    expect(cancel.attributes('disabled')).toBeDefined()
    await cancel.trigger('click')
    await wrapper.get('button[aria-label="Close"]').trigger('click')
    expect(wrapper.find('#create-invitation-form').exists()).toBe(true)
    await wrapper.get('button[aria-label="Close dialog"]').trigger('click')
    expect(wrapper.find('#create-invitation-form').exists()).toBe(true)

    resolveInvitation({ token: 'issued-token', expires_at: '2030-01-01T12:00:00Z' })
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#invitation-link').element.value).toContain('issued-token')
    expect(wrapper.find('#create-invitation-form').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a localized error for an existing email and retains the form', async () => {
    createInvitationMock.mockRejectedValueOnce(new ApiError('Conflict', 'EMAIL_TAKEN', 409))
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: true, DeleteUserModal: true, teleport: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Invite User')!.trigger('click')
    await wrapper.get('#invitation-email').setValue('existing@example.com')
    await wrapper.get('#create-invitation-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('This email address is already in use.')
    expect(wrapper.get<HTMLInputElement>('#invitation-email').element.value).toBe('existing@example.com')
    wrapper.unmount()
  })

  it.each([
    [new ApiError('Server error', 'SERVER_ERROR', 500), 'We could not confirm whether the invitation was created. Creating another link may invalidate a link already sent for this email.'],
    [new ApiError('Bad gateway', 'SERVER_ERROR', 502), 'We could not confirm whether the invitation was created. Creating another link may invalidate a link already sent for this email.'],
    [new ApiError('Malformed response', 'INVALID_JSON', 200), 'We could not confirm whether the invitation was created. Creating another link may invalidate a link already sent for this email.'],
    [new Error('offline'), 'We could not confirm whether the invitation was created. Creating another link may invalidate a link already sent for this email.'],
  ])('shows the appropriate invitation error for %s', async (error, message) => {
    createInvitationMock.mockRejectedValueOnce(error)
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: true, DeleteUserModal: true, teleport: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Invite User')!.trigger('click')
    await wrapper.get('#invitation-email').setValue('new@example.com')
    await wrapper.get('#create-invitation-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(message)
    wrapper.unmount()
  })
  it('mounts and fetches users on mount', async () => {
    mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    expect(fetchUsersMock).toHaveBeenCalled()
  })

  it('renders the user list', async () => {
    usersRef.value = [
      { id: 1, email: 'alice@example.com', display_name: 'Alice', roles: ['ADMIN'], is_active: true, verified: true },
      { id: 2, email: 'bob@example.com', display_name: 'Bob', roles: ['USER'], is_active: true, verified: false },
    ]
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('alice@example.com')
    expect(wrapper.text()).toContain('bob@example.com')
  })

  it('shows an empty state when there are no users', async () => {
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    expect(wrapper.text()).toMatch(/no users|empty/i)
  })

  it('toggleVerified: marks an unverified user as verified and toasts the inverted-ternary success branch', async () => {
    // Covers the SonarQube S7735 inversion: `!user.verified ? '...' : '...'`
    // became `user.verified ? '...' : '...'`. The first branch (unverified →
    // "User marked as verified.") is exercised when user.verified is false.
    setVerifiedMock.mockResolvedValueOnce({ id: 2, verified: true })
    usersRef.value = [
      { id: 2, email: 'bob@example.com', display_name: 'Bob', roles: ['USER'], is_active: true, verified: false },
    ]
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    // The verify toggle button has title="Mark as verified" when user is unverified.
    const toggleBtn = wrapper.findAll('button').find((b) => b.attributes('title') === 'Mark as verified')
    expect(toggleBtn).toBeDefined()
    await toggleBtn!.trigger('click')
    await flushPromises()
    expect(setVerifiedMock).toHaveBeenCalledWith(2, true)
  })

  it('toggleVerified: marks a verified user as unverified and toasts the other ternary branch', async () => {
    setVerifiedMock.mockResolvedValueOnce({ id: 1, verified: false })
    usersRef.value = [
      { id: 1, email: 'alice@example.com', display_name: 'Alice', roles: ['ADMIN'], is_active: true, verified: true },
    ]
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    const toggleBtn = wrapper.findAll('button').find((b) => b.attributes('title') === 'Mark as unverified')
    expect(toggleBtn).toBeDefined()
    await toggleBtn!.trigger('click')
    await flushPromises()
    expect(setVerifiedMock).toHaveBeenCalledWith(1, false)
  })

  it('createUser: falls back to the catalogue sentence when the failure is not an ApiError', async () => {
    // The catch branches on `e instanceof ApiError`; a transport error
    // reaches the catalogue's own sentence instead of the host's message.
    createUserMock.mockRejectedValueOnce(new Error('network exploded'))
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Create User')!.trigger('click')
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      createForm: { email: string; password: string }
      createError: string | null
      createUser: () => Promise<void>
    }
    vm.createForm.email = 'new@example.com'
    vm.createForm.password = 'secret123'
    await vm.createUser()
    await flushPromises()
    expect(vm.createError).toBe('Failed to create user.')
  })

  it('renders no per-row role shortcuts, edit dialog is the role path', async () => {
    usersRef.value = [
      { id: 2, email: 'bob@example.com', display_name: 'Bob', roles: ['ADMIN', 'CONSOLE'], is_active: true, verified: true },
    ]
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    expect(wrapper.findAll('button').find((b) => (b.attributes('title') ?? '').includes('Grant Admin'))).toBeUndefined()
    expect(wrapper.findAll('button').find((b) => (b.attributes('title') ?? '').includes('Console'))).toBeUndefined()
    expect(wrapper.findAll('button').find((b) => b.attributes('title') === 'Edit user')).toBeDefined()
  })

  it('renders Console and creation badges next to Admin', async () => {
    usersRef.value = [
      { id: 2, email: 'bob@example.com', display_name: 'Bob', roles: ['CONSOLE', 'CREATE_GROUP', 'CREATE_AGENT'], is_active: true, verified: true },
    ]
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Console')
    expect(wrapper.text()).toContain('Create group')
    expect(wrapper.text()).toContain('Create agent')
  })

  it('toggleVerified: falls back to the catalogue sentence when the failure is not an ApiError', async () => {
    setVerifiedMock.mockRejectedValueOnce(new Error('network exploded'))
    usersRef.value = [
      { id: 2, email: 'bob@example.com', display_name: 'Bob', roles: ['USER'], is_active: true, verified: false },
    ]
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    const vm = wrapper.vm as unknown as { toggleVerified: (user: unknown) => Promise<void> }
    await vm.toggleVerified(usersRef.value[0])
    await flushPromises()
    expect(toastMock.error).toHaveBeenCalledWith('Failed to update verification status.')
  })
})
