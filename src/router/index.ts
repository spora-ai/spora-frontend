import type { Component } from 'vue'
import type { RouteLocationNormalized, RouteRecordRaw } from 'vue-router'
import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useRuntimeConfigStore } from '@/stores/runtimeConfig'
import { useGroupsStore } from '@/stores/groups'
import { useAgentStore } from '@/stores/agent'
import { markDashboardStale } from '@/composables/useDashboardData'
import { isRegistrationEnabled } from '@/utils/auth'

/**
 * Build the most common route shape — an auth-gated page with a named route.
 * Centralised so the same `{ path, name, component, meta }` template doesn't
 * get copy-pasted across every entry in the routes array.
 */
const authRoute = (
  path: string,
  name: string,
  component: () => Promise<{ default: Component }>,
): RouteRecordRaw => ({
  path,
  name,
  component,
  meta: { requiresAuth: true },
})

/**
 * Mirror of {@link authRoute} for guest-only routes (login,
 * register, password reset). Used less often but kept symmetrical so
 * the helper pair lives next to each other.
 */
const guestRoute = (
  path: string,
  name: string,
  component: () => Promise<{ default: Component }>,
): RouteRecordRaw => ({
  path,
  name,
  component,
  meta: { requiresGuest: true },
})

const router = createRouter({
  history: createWebHistory('/spora/'),
  routes: [
    guestRoute('/login', 'login', () => import('@/pages/LoginPage.vue')),
    {
      path: '/register',
      name: 'register',
      component: () => import('@/pages/RegisterPage.vue'),
      meta: { requiresGuest: true },
      beforeEnter: async () => {
        if (!(await isRegistrationEnabled())) {
          return { name: 'login' }
        }
      },
    },
    guestRoute('/forgot-password', 'forgot-password', () => import('@/pages/ForgotPasswordPage.vue')),
    {
      path: '/invite',
      name: 'accept-invitation',
      component: () => import('@/pages/AcceptInvitationPage.vue'),
    },
    {
      // The route is logically public: the API authorizes via selector+token,
      // and the backend returns kind: 'signup'|'change' so the page can branch
      // the UI without a guest-only redirect (which previously blocked
      // email-change confirmation for already-signed-in users).
      path: '/auth/verify/:selector',
      name: 'verify-email',
      component: () => import('@/pages/VerifyEmailPage.vue'),
    },
    guestRoute('/auth/reset-password/:selector', 'reset-password', () => import('@/pages/ResetPasswordPage.vue')),
    {
      // No `requiresAuth`: a signed-in user without console access must be
      // able to reach this page (the guard below sends them here).
      // Unauthenticated visitors are sent to login by that same guard.
      path: '/no-access',
      name: 'no-access',
      component: () => import('@/pages/NoAccessPage.vue'),
    },
    authRoute('/', 'dashboard', () => import('@/pages/DashboardPage.vue')),
    authRoute('/account', 'account', () => import('@/pages/AccountPage.vue')),
    authRoute('/agents/:id', 'agent', () => import('@/pages/AgentPage.vue')),
    authRoute('/agents/:id/scheduled-runs', 'scheduled-runs', () => import('@/pages/ScheduledRunsPage.vue')),
    authRoute('/agents/:id/tools', 'agent-tools', () => import('@/pages/AgentToolsPage.vue')),
    authRoute('/agents/:id/settings', 'agent-settings', () => import('@/pages/AgentSettingsPage.vue')),
    // API keys moved into Settings as a section. Kept as a redirect so a
    // bookmarked link from before the move lands on the section rather than
    // a 404.
    {
      path: '/agents/:id/api-keys',
      name: 'agent-api-keys',
      // Typed by the route record, so the params are forwarded as-is
      // whatever vue-router declares them to be.
      redirect: (to) => ({
        name: 'agent-settings',
        params: to.params,
        hash: '#api-keys',
      }),
      meta: { requiresAuth: true },
    },
    authRoute('/profile', 'profile', () => import('@/pages/ProfileSettingsPage.vue')),
    authRoute('/groups', 'groups', () => import('@/pages/MyGroupsPage.vue')),
    {
      path: '/settings',
      component: () => import('@/pages/settings/GlobalSettingsLayout.vue'),
      meta: { requiresAuth: true },
      redirect: '/settings/overview',
      children: [
        { path: 'overview', name: 'settings-overview', component: () => import('@/pages/settings/SettingsOverviewPage.vue') },
        { path: 'tools', name: 'settings-tools', component: () => import('@/pages/settings/SettingsToolsPage.vue') },
        { path: 'llm', name: 'settings-llm', component: () => import('@/pages/settings/SettingsLLMPage.vue') },
        { path: 'speech', name: 'settings-speech', component: () => import('@/pages/settings/SpeechProviderConfigsPage.vue'), props: { scope: 'user' } },
        {
          path: 'admin/runtime',
          component: () => import('@/pages/admin/runtime/RuntimeSettingsLayout.vue'),
          redirect: { name: 'settings-admin-runtime-general' },
          children: [
            { path: 'general', name: 'settings-admin-runtime-general', component: () => import('@/pages/admin/runtime/RuntimeSettingsPage.vue'), props: { pageKey: 'general' } },
            { path: 'mail', name: 'settings-admin-runtime-mail', component: () => import('@/pages/admin/runtime/RuntimeSettingsPage.vue'), props: { pageKey: 'mail' } },
            { path: 'worker', name: 'settings-admin-runtime-worker', component: () => import('@/pages/admin/runtime/RuntimeSettingsPage.vue'), props: { pageKey: 'worker' } },
            { path: 'media', name: 'settings-admin-runtime-media', component: () => import('@/pages/admin/runtime/RuntimeSettingsPage.vue'), props: { pageKey: 'media' } },
            { path: 'system', name: 'settings-admin-runtime-system', component: () => import('@/pages/admin/runtime/SystemInfoPage.vue') },
          ],
        },
        { path: 'admin/users', name: 'settings-admin-users', component: () => import('@/pages/admin/UsersPage.vue') },
        { path: 'admin/groups', name: 'settings-admin-groups', component: () => import('@/pages/admin/GroupsPage.vue') },
        { path: 'admin/drivers', name: 'settings-admin-drivers', component: () => import('@/pages/admin/DriversSettingsPage.vue') },
        { path: 'admin/tools', name: 'settings-admin-tools', component: () => import('@/pages/admin/ToolsSettingsPage.vue') },
        { path: 'admin/mail-templates', name: 'settings-admin-mail-templates', component: () => import('@/pages/admin/MailTemplatesPage.vue') },
        { path: 'admin/speech-providers', name: 'settings-admin-speech-providers', component: () => import('@/pages/settings/SpeechProviderConfigsPage.vue'), props: { scope: 'global' } },
        { path: 'admin/global-api-keys', name: 'settings-admin-global-api-keys', component: () => import('@/pages/admin/GlobalApiKeysPage.vue') },
        { path: 'admin/plugins', name: 'settings-admin-plugins', component: () => import('@/pages/settings/SettingsPluginsPage.vue') },
      ],
    },
    authRoute('/tasks/:id', 'task', () => import('@/pages/TaskChatPage.vue')),
    {
      path: '/groups/:id',
      component: () => import('@/components/groups/GroupLayout.vue'),
      meta: { requiresAuth: true },
      children: [
        { path: '', name: 'group-overview', component: () => import('@/pages/groups/GroupOverviewPage.vue') },
        { path: 'members', name: 'group-members', component: () => import('@/pages/groups/GroupMembersPage.vue') },
        { path: 'agents', name: 'group-agents', component: () => import('@/pages/groups/GroupAgentsPage.vue') },
        { path: 'tools', name: 'group-tools', component: () => import('@/pages/groups/GroupToolsPage.vue') },
        { path: 'llm-drivers', name: 'group-llm-drivers', component: () => import('@/pages/groups/GroupLlmDriversPage.vue') },
        { path: 'speech', name: 'group-speech', component: () => import('@/pages/groups/GroupSpeechSettingsPage.vue') },
        { path: 'settings', name: 'group-settings', component: () => import('@/pages/groups/GroupSettingsPage.vue') },
      ],
    },
    {
      path: '/apps',
      meta: { requiresAuth: true },
      redirect: '/apps/plugins',
      children: [
        { path: 'plugins', name: 'plugins', component: () => import('@/apps/plugins/pages/PluginsPage.vue') },
        // Must stay after `plugins` so the router
        // resolves that first. `:rest*` lets the plugin own sub-paths.
        { path: ':appName/:rest*', name: 'plugin-app', component: () => import('@/apps/PluginAppPage.vue') },
      ],
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})

type AuthStore = ReturnType<typeof useAuthStore>
type GroupsStore = ReturnType<typeof useGroupsStore>
type AgentStore = ReturnType<typeof useAgentStore>

function markStaleCaches(auth: AuthStore, groups: GroupsStore, agents: AgentStore): void {
  // Each per-user store carries a `servedUserId` fingerprint. When the
  // auth user drifts away from it (or signs out) the cache must drop —
  // otherwise an admin's cached list leaks to a non-admin who signs in
  // next (groups / agents) or the dashboard short-circuits its fetch
  // and renders the previous user's view. The check fires *before* the
  // pre-fetch gates below so `length === 0` predicate trips cleanly.
  // The drift check must run before markStale(), which resets servedUserId.
  const drifted =
    auth.user === null ||
    (groups.servedUserId !== null && groups.servedUserId !== auth.user.id) ||
    (agents.servedUserId !== null && agents.servedUserId !== auth.user.id)

  if (auth.user === null || (groups.servedUserId !== null && groups.servedUserId !== auth.user.id)) {
    groups.markStale()
  }
  if (auth.user === null || (agents.servedUserId !== null && agents.servedUserId !== auth.user.id)) {
    agents.markStale()
  }
  if (drifted) {
    markDashboardStale()
  }
}

function prefetchGroups(auth: AuthStore, groups: GroupsStore): void {
  // Pre-fetch the groups list once auth is known so downstream UIs
  // (CreateAgentDialog owner step, GroupLayout, AgentsPage transfer dropdown)
  // don't show an empty spinner on first interaction. We only fire for
  // authenticated callers — /api/v1/groups returns 401 for guests, and the
  // existing router redirect would have already sent them to /login.
  if (auth.user !== null && groups.groups.length === 0 && !groups.loading) {
    groups.fetchGroups().then(() => {
      // Stamp the cache under the current user id so the next auth
      // change can detect staleness. `fetchGroups` itself can't reach
      // the auth store (circular import).
      groups.servedUserId = auth.user?.id ?? null
    }).catch(() => {
      // Non-fatal: pages that need groups re-fetch on mount (e.g.
      // GroupsPage), and the dialog owner step also re-fetches on mode
      // change. A failure here just means a brief empty state until the user
      // navigates somewhere that retries.
    })
  }
}

function guardTarget(to: RouteLocationNormalized, auth: AuthStore): { name: string } | undefined {
  if (to.name === 'no-access') {
    if (auth.user === null) return { name: 'login' }
    // Console granted after the denial page was reached (or a direct link):
    // leave for the console instead of showing a stale denial.
    if (auth.canAccessConsole) return { name: 'dashboard' }
    return undefined
  }
  // Console gate (UX half only): a signed-in user without console access
  // lands on the dedicated no-access page instead of rendering an empty
  // console and retrying every API call into 403s. The server middleware
  // is the boundary; this check reads the same `canAccessConsole`
  // derivation `/auth/me` feeds. `verify-email` stays exempt so an
  // email-change confirmation still works for a signed-in user without
  // console access.
  if (auth.user !== null && !auth.canAccessConsole && to.name !== 'verify-email' && to.name !== 'accept-invitation') {
    return { name: 'no-access' }
  }
  if (to.meta.requiresAuth && !auth.user) {
    return { name: 'login' }
  }
  if (to.meta.requiresGuest && auth.user) {
    return { name: 'dashboard' }
  }
  return undefined
}

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  const config = useRuntimeConfigStore()
  const groups = useGroupsStore()
  const agents = useAgentStore()

  // Both stores self-dedupe concurrent init() calls; the page-reload
  // guarantee comes from the browser recreating the JS heap on reload.
  const inits: Array<Promise<void>> = []
  if (!auth.initialized) {
    inits.push(auth.init())
  }
  if (!config.initialized) {
    inits.push(config.init())
  }
  await Promise.all(inits)

  markStaleCaches(auth, groups, agents)
  if (to.name !== 'accept-invitation') {
    prefetchGroups(auth, groups)
  }
  return guardTarget(to, auth)
})

export default router
