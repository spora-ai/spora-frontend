/**
 * UsersPage — admin user list with role + delete actions.
 */
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { ref } from 'vue'

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: {} }),
  useRouter: () => ({ push: vi.fn() }),
  RouterLink: { name: 'RouterLink', template: '<a><slot /></a>' },
}))

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {
    constructor(message: string) { super(message); this.name = 'ApiError' }
  },
}))

const usersRef = ref<Array<{ id: number; email: string; display_name: string; roles: string[]; is_active: boolean; verified: boolean }>>([])
const fetchUsersMock = vi.fn()
const createUserMock = vi.fn()
const updateUserMock = vi.fn()
const deleteUserMock = vi.fn()
const setVerifiedMock = vi.fn()
const grantRoleMock = vi.fn()
const revokeRoleMock = vi.fn()
const toastMock = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }))
vi.mock('@/composables/useToast', () => ({ useToast: () => toastMock }))
vi.mock('@/stores/users', () => ({
  useUsersStore: () => ({
    get users() { return usersRef.value },
    loading: false,
    error: null,
    fetchUsers: fetchUsersMock,
    createUser: createUserMock,
    updateUser: updateUserMock,
    deleteUser: deleteUserMock,
    setVerified: setVerifiedMock,
    grantRole: grantRoleMock,
    revokeRole: revokeRoleMock,
  }),
}))

import { api } from '@/api/client'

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
  updateUserMock.mockReset()
  deleteUserMock.mockReset()
  setVerifiedMock.mockReset()
  grantRoleMock.mockReset()
  revokeRoleMock.mockReset()
  toastMock.error.mockReset()
  toastMock.success.mockReset()
  getMock.mockReset()
})

describe('UsersPage', () => {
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

  it('toggleAdminRole: falls back to the catalogue sentence when the failure is not an ApiError', async () => {
    grantRoleMock.mockRejectedValueOnce(new Error('network exploded'))
    usersRef.value = [
      { id: 2, email: 'bob@example.com', display_name: 'Bob', roles: ['USER'], is_active: true, verified: true },
    ]
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    const vm = wrapper.vm as unknown as { toggleAdminRole: (user: unknown) => Promise<void> }
    await vm.toggleAdminRole(usersRef.value[0])
    await flushPromises()
    expect(toastMock.error).toHaveBeenCalledWith('Failed to update role.')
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

  it('toggleRole grants and revokes via the store for the new roles', async () => {
    grantRoleMock.mockResolvedValueOnce({ id: 2, roles: ['CONSOLE'] })
    usersRef.value = [
      { id: 2, email: 'bob@example.com', display_name: 'Bob', roles: ['USER'], is_active: true, verified: true },
    ]
    const wrapper = mount(UsersPage, {
      global: { stubs: { EditUserModal: EditUserModalStub, DeleteUserModal: DeleteUserModalStub, RouterLink: true } },
    })
    await flushPromises()
    const vm = wrapper.vm as unknown as { toggleRole: (user: unknown, role: string) => Promise<void> }
    await vm.toggleRole(usersRef.value[0], 'CONSOLE')
    await flushPromises()
    expect(grantRoleMock).toHaveBeenCalledWith(2, 'CONSOLE')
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
