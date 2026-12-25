/**
 * router/index — verifies the route table shape and the guards' redirect logic.
 *
 * We don't navigate end-to-end because that would lazy-load every page chunk
 * during a test run; instead we mock `vue-router` to capture the route table
 * + guard function, then call the guard directly with synthetic `to` and
 * `auth.user` states.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const beforeEachSpy = vi.fn()
let capturedRoutes: unknown[] = []

vi.mock('vue-router', () => ({
  createRouter: (opts: { routes: unknown[] }) => {
    capturedRoutes = opts.routes
    return { beforeEach: beforeEachSpy }
  },
  createWebHistory: vi.fn(() => ({})),
}))

const authInit = vi.fn().mockResolvedValue(undefined)
const authState = {
  initialized: true,
  user: null as { id: number } | null,
  // Mirrors `canAccessConsole` in the real store: ADMIN/CONSOLE implies
  // access. Default-true for a bare signed-in fixture keeps the existing
  // guard tests (which only set an id) on the allowed path; console-gate
  // tests set it explicitly below.
  canAccessConsole: true,
  init: authInit,
}

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => authState,
}))

const configInit = vi.fn().mockResolvedValue(undefined)
const configState = {
  initialized: true,
  init: configInit,
}

vi.mock('@/stores/runtimeConfig', () => ({
  useRuntimeConfigStore: () => configState,
}))

const groupsFetchMock = vi.fn().mockResolvedValue(undefined)
const groupsState = {
  groups: [] as Array<unknown>,
  loading: false,
  servedUserId: null as number | null,
  markStale: vi.fn(() => {
    groupsState.groups = []
    groupsState.servedUserId = null
  }),
  fetchGroups: groupsFetchMock,
}
vi.mock('@/stores/groups', () => ({
  useGroupsStore: () => groupsState,
}))

const agentsFetchMock = vi.fn().mockResolvedValue(undefined)
const agentsState = {
  agents: [] as Array<unknown>,
  loading: false,
  servedUserId: null as number | null,
  markStale: vi.fn(() => {
    agentsState.agents = []
    agentsState.servedUserId = null
  }),
  fetchAgents: agentsFetchMock,
}
vi.mock('@/stores/agent', () => ({
  useAgentStore: () => agentsState,
}))

const markDashboardStaleMock = vi.fn()
vi.mock('@/composables/useDashboardData', () => ({
  markDashboardStale: () => markDashboardStaleMock(),
  useDashboardData: () => ({}),
}))

const isRegistrationEnabledMock = vi.fn().mockResolvedValue(true)
vi.mock('@/utils/auth', () => ({
  isRegistrationEnabled: () => isRegistrationEnabledMock(),
}))

describe('router/index', () => {
  beforeEach(async () => {
    authInit.mockClear()
    configInit.mockClear()
    groupsFetchMock.mockClear()
    groupsState.markStale.mockClear()
    agentsFetchMock.mockClear()
    agentsState.markStale.mockClear()
    markDashboardStaleMock.mockClear()
    isRegistrationEnabledMock.mockReset().mockResolvedValue(true)
    authState.initialized = true
    authState.user = null
    authState.canAccessConsole = true
    configState.initialized = true
    groupsState.servedUserId = null
    groupsState.groups = []
    agentsState.servedUserId = null
    agentsState.agents = []
    beforeEachSpy.mockReset()
    // Re-import so the router module is freshly evaluated for each test
    vi.resetModules()
    await import('@/router/index')
  })

  it('registers a non-empty route table with named routes', () => {
    expect(capturedRoutes.length).toBeGreaterThan(0)
    const names = capturedRoutes
      .map((r) => (r as { name?: string }).name)
      .filter(Boolean)
    expect(names).toContain('login')
    expect(names).toContain('dashboard')
    expect(names).toContain('agent')
    expect(names).toContain('task')
  })

  it('configures auth-guarded routes', () => {
    const dashboard = capturedRoutes.find(
      (r) => (r as { name?: string }).name === 'dashboard',
    ) as { meta: { requiresAuth: boolean } }
    expect(dashboard.meta.requiresAuth).toBe(true)
  })

  it('configures guest-only routes', () => {
    const login = capturedRoutes.find(
      (r) => (r as { name?: string }).name === 'login',
    ) as { meta: { requiresGuest: boolean } }
    expect(login.meta.requiresGuest).toBe(true)
  })

  it('exposes a wildcard route redirecting to /', () => {
    const wildcard = capturedRoutes.find(
      (r) => (r as { path?: string }).path === '/:pathMatch(.*)*',
    ) as { redirect?: string }
    expect(wildcard.redirect).toBe('/')
  })

  it('plugin app loader accepts sub-paths under /apps/:appName', () => {
    const appsRoute = capturedRoutes.find(
      (r) => (r as { path?: string }).path === '/apps',
    ) as { children?: Array<{ path?: string; name?: string }> } | undefined
    expect(appsRoute).toBeDefined()
    const loader = (appsRoute?.children ?? []).find(
      (c) => c.name === 'plugin-app',
    ) as { path?: string } | undefined
    expect(loader).toBeDefined()
    expect(loader?.path).toBe(':appName/:rest*')
  })

  it('registers the Plugins settings tab inside the admin area', () => {
    const settings = capturedRoutes.find(
      (r) => (r as { path?: string }).path === '/settings',
    ) as { children?: Array<{ name?: string; path?: string; meta?: unknown }> } | undefined
    const children = settings?.children ?? []

    const plugins = children.find((c) => c.name === 'settings-admin-plugins')
    expect(plugins).toBeDefined()

    // The admin surfaces are the ones under `admin/`, and the Plugins tab is
    // one of them: a plugin's settings are install-wide, and some of them are
    // the OAuth client secrets of the installation.
    const adminChildren = children.filter((c) => (c.name ?? '').startsWith('settings-admin-'))
    expect(adminChildren.length).toBeGreaterThan(0)
    for (const child of adminChildren) {
      expect(child.path?.startsWith('admin/')).toBe(true)
    }
  })

  it('gives the Plugins tab the same guard as the other admin routes', () => {
    const settings = capturedRoutes.find(
      (r) => (r as { path?: string }).path === '/settings',
    ) as { children?: Array<{ name?: string; path?: string; meta?: unknown }> } | undefined
    const children = settings?.children ?? []

    const plugins = children.find((c) => c.name === 'settings-admin-plugins')
    expect(plugins).toBeDefined()

    // The admin check lives in the page, not in a route guard. The Plugins
    // tab must not be the one route that invents a guard of its own.
    for (const child of children.filter((c) => (c.name ?? '').startsWith('settings-admin-'))) {
      expect(child.meta).toEqual(plugins?.meta)
    }
    expect(plugins?.meta).toBeUndefined()
  })

  it('register beforeEnter redirects to login when registration is disabled', async () => {
    isRegistrationEnabledMock.mockResolvedValueOnce(false)
    const register = capturedRoutes.find(
      (r) => (r as { name?: string }).name === 'register',
    ) as { beforeEnter: () => Promise<unknown> }
    const result = await register.beforeEnter()
    expect(result).toEqual({ name: 'login' })
  })

  it('register beforeEnter passes through when registration is enabled', async () => {
    isRegistrationEnabledMock.mockResolvedValueOnce(true)
    const register = capturedRoutes.find(
      (r) => (r as { name?: string }).name === 'register',
    ) as { beforeEnter: () => Promise<unknown> }
    const result = await register.beforeEnter()
    expect(result).toBeUndefined()
  })

  describe('global beforeEach guard', () => {
    function getGuard() {
      // beforeEach() was invoked once during module init
      return beforeEachSpy.mock.calls[0][0] as (
        to: { meta: Record<string, unknown>; name?: string },
      ) => Promise<unknown>
    }

    it('calls auth.init() when not initialized', async () => {
      authState.initialized = false
      const guard = getGuard()
      await guard({ meta: {} })
      expect(authInit).toHaveBeenCalledTimes(1)
    })

    it('calls config.init() when not initialized', async () => {
      configState.initialized = false
      const guard = getGuard()
      await guard({ meta: {} })
      expect(configInit).toHaveBeenCalledTimes(1)
    })

    it('pre-fetches groups for an authenticated caller with empty cache', async () => {
      authState.user = { id: 1 }
      groupsState.groups = []
      groupsState.loading = false
      const guard = getGuard()
      await guard({ meta: {} })
      expect(groupsFetchMock).toHaveBeenCalledTimes(1)
    })

    it('marks the groups cache stale when the auth user id drifts', async () => {
      // Simulate the bug scenario: the admin already populated the cache.
      // servedUserId is the admin's id (1), the cache contains groups.
      authState.user = { id: 1 }
      groupsState.servedUserId = 1
      groupsState.groups = [{ id: 1, name: 'AdminGroup', principal_id: 5 }]
      groupsFetchMock.mockClear()
      groupsState.markStale.mockClear()
      const guard = getGuard()

      // Second navigation as user 2 — the cache should be invalidated so
      // the next groups.list() re-fetches under the new session.
      authState.user = { id: 2 }
      await guard({ meta: {} })
      expect(groupsState.markStale).toHaveBeenCalledTimes(1)
    })

    it('marks the groups cache stale when the user signs out', async () => {
      authState.user = { id: 1 }
      groupsState.servedUserId = 1
      groupsState.markStale.mockClear()
      const guard = getGuard()
      authState.user = null
      await guard({ meta: {} })
      expect(groupsState.markStale).toHaveBeenCalled()
    })

    it('does not mark the groups cache stale when the auth user id matches', async () => {
      authState.user = { id: 5 }
      groupsState.servedUserId = 5
      groupsState.markStale.mockClear()
      const guard = getGuard()
      await guard({ meta: {} })
      expect(groupsState.markStale).not.toHaveBeenCalled()
    })

    it('marks the agents cache stale when the auth user id drifts (regression for stale-cache-group bug)', async () => {
      // Same scenario as the groups drift test but for the agents store:
      // admin populated the cache, non-admin signs in, dashboard must
      // not render the previous user's view.
      authState.user = { id: 1 }
      agentsState.servedUserId = 1
      agentsState.agents = [{ id: 1, name: 'AdminAgent' }]
      agentsState.markStale.mockClear()
      markDashboardStaleMock.mockClear()
      const guard = getGuard()

      authState.user = { id: 2 }
      await guard({ meta: {} })
      expect(agentsState.markStale).toHaveBeenCalledTimes(1)
      expect(markDashboardStaleMock).toHaveBeenCalledTimes(1)
    })

    it('marks the agents cache stale when the user signs out', async () => {
      authState.user = { id: 1 }
      agentsState.servedUserId = 1
      agentsState.markStale.mockClear()
      const guard = getGuard()
      authState.user = null
      await guard({ meta: {} })
      expect(agentsState.markStale).toHaveBeenCalled()
    })

    it('does not mark the agents cache stale when the auth user id matches', async () => {
      authState.user = { id: 5 }
      agentsState.servedUserId = 5
      agentsState.markStale.mockClear()
      const guard = getGuard()
      await guard({ meta: {} })
      expect(agentsState.markStale).not.toHaveBeenCalled()
    })

    it('skips the groups pre-fetch when the caller is unauthenticated', async () => {
      authState.user = null
      groupsState.groups = []
      const guard = getGuard()
      await guard({ meta: {} })
      expect(groupsFetchMock).not.toHaveBeenCalled()
    })

    it('skips the groups pre-fetch when the cache is already populated', async () => {
      authState.user = { id: 1 }
      groupsState.groups = [{ id: 1, name: 'Existing', principal_id: 5 }]
      const guard = getGuard()
      await guard({ meta: {} })
      expect(groupsFetchMock).not.toHaveBeenCalled()
    })

    it('skips the groups pre-fetch when one is already in flight', async () => {
      authState.user = { id: 1 }
      groupsState.groups = []
      groupsState.loading = true
      const guard = getGuard()
      await guard({ meta: {} })
      expect(groupsFetchMock).not.toHaveBeenCalled()
    })

    it('redirects unauthenticated users from auth-required routes', async () => {
      authState.user = null
      const guard = getGuard()
      const result = await guard({ meta: { requiresAuth: true } })
      expect(result).toEqual({ name: 'login' })
    })

    it('allows authenticated users through auth-required routes', async () => {
      authState.user = { id: 1 }
      const guard = getGuard()
      const result = await guard({ meta: { requiresAuth: true } })
      expect(result).toBeUndefined()
    })

    it('redirects authenticated users away from guest-only routes', async () => {
      authState.user = { id: 1 }
      const guard = getGuard()
      const result = await guard({ meta: { requiresGuest: true } })
      expect(result).toEqual({ name: 'dashboard' })
    })

    it('allows unauthenticated users to access guest-only routes', async () => {
      authState.user = null
      const guard = getGuard()
      const result = await guard({ meta: { requiresGuest: true } })
      expect(result).toBeUndefined()
    })

    it('allows everyone through routes with no meta guards', async () => {
      authState.user = null
      const guard = getGuard()
      const result = await guard({ meta: {} })
      expect(result).toBeUndefined()
    })

    it('redirects signed-in users without console access to no-access', async () => {
      authState.user = { id: 2 }
      authState.canAccessConsole = false
      const guard = getGuard()
      const result = await guard({ meta: { requiresAuth: true }, name: 'dashboard' })
      expect(result).toEqual({ name: 'no-access' })
    })

    it('lets signed-in users without console access stay on no-access', async () => {
      authState.user = { id: 2 }
      authState.canAccessConsole = false
      const guard = getGuard()
      const result = await guard({ meta: {}, name: 'no-access' })
      expect(result).toBeUndefined()
    })

    it('redirects console-enabled users away from no-access to dashboard', async () => {
      authState.user = { id: 2 }
      authState.canAccessConsole = true
      const guard = getGuard()
      const result = await guard({ meta: {}, name: 'no-access' })
      expect(result).toEqual({ name: 'dashboard' })
    })

    it('sends unauthenticated users away from no-access to login', async () => {
      authState.user = null
      authState.canAccessConsole = false
      const guard = getGuard()
      const result = await guard({ meta: {}, name: 'no-access' })
      expect(result).toEqual({ name: 'login' })
    })

    it('keeps verify-email reachable for signed-in users without console access', async () => {
      authState.user = { id: 2 }
      authState.canAccessConsole = false
      const guard = getGuard()
      const result = await guard({ meta: {}, name: 'verify-email' })
      expect(result).toBeUndefined()
    })

    it('keeps invitation acceptance public for signed-in users without console access', async () => {
      authState.user = { id: 2 }
      authState.canAccessConsole = false
      const guard = getGuard()
      expect(await guard({ meta: {}, name: 'accept-invitation' })).toBeUndefined()
      authState.user = null
      expect(await guard({ meta: {}, name: 'accept-invitation' })).toBeUndefined()
    })

    it('does not prefetch the signed-in user’s groups for an invitation', async () => {
      authState.user = { id: 2 }
      const guard = getGuard()
      expect(await guard({ meta: {}, name: 'accept-invitation' })).toBeUndefined()
      expect(groupsFetchMock).not.toHaveBeenCalled()
    })
  })
})
