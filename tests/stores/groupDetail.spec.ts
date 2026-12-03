/**
 * groupDetail store — per-group fetch/upsert/delete lifecycle.
 *
 * The store resets state when navigating away (called from GroupLayout's
 * onUnmounted hook); the tests below assume one Pinia instance per test
 * so the reset path is implicit.
 */
import { setActivePinia, createPinia } from 'pinia'
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/api/groups', () => ({
  groupsApi: {
    get: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    listMembers: vi.fn(),
    agents: vi.fn(),
    preferences: vi.fn(),
    upsertPreferences: vi.fn(),
    tools: vi.fn(),
    upsertTool: vi.fn(),
    deleteTool: vi.fn(),
    llmConfigs: vi.fn(),
    createLlmConfig: vi.fn(),
    updateLlmConfig: vi.fn(),
    deleteLlmConfig: vi.fn(),
    setDefaultLlmConfig: vi.fn(),
    patchProfilePicture: vi.fn(),
    uploadProfilePictureImage: vi.fn(),
    removeProfilePictureImage: vi.fn(),
    listLocations: vi.fn(),
    createLocation: vi.fn(),
    updateLocation: vi.fn(),
    deleteLocation: vi.fn(),
  },
}))

import { groupsApi } from '@/api/groups'
import { ApiError } from '@/api/client'
import { useGroupDetailStore } from '@/stores/groupDetail'

const mockGroup = {
  id: 1,
  name: 'Eng',
  description: 'Eng team',
  principal_id: 10,
  member_count: 3,
  agent_count: 2,
  llm_config_count: 1,
  tool_setting_count: 4,
  my_role: 'owner' as const,
}

const mockMember = {
  user_id: 42,
  email: 'a@example.com',
  name: 'Alice',
  role: 'member' as const,
  joined_at: '2026-01-01T00:00:00Z',
}

const mockAgent = { id: 5, name: 'Helper', principal_id: 10, created_at: '2026-01-02T00:00:00Z' }

const mockToolSetting = { tool_class: 'WeatherTool', settings: { api_key: 'k' } }

const mockLlmConfig = { id: 1, name: 'C', driver_class: 'D', is_default: true }

const mockLocation = { id: 7, name: 'HQ', address: 'Musterstraße 1', is_default: true }

describe('useGroupDetailStore', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    setActivePinia(createPinia())
  })

  it('fetchDetail populates the group and tracks loadedId', async () => {
    vi.mocked(groupsApi.get).mockResolvedValueOnce(mockGroup)
    const store = useGroupDetailStore()
    const group = await store.fetchDetail(1)
    expect(group).toBe(mockGroup)
    expect(store.group).toStrictEqual(mockGroup)
    expect(store.isLoadedFor(1)).toBe(true)
    expect(store.isLoadedFor(2)).toBe(false)
  })

  it('fetchDetail records errors and rethrows', async () => {
    vi.mocked(groupsApi.get).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.fetchDetail(1)).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('a late response for a superseded request does not replace the newest group', async () => {
    const slow = { ...mockGroup, id: 1, name: 'Slow' }
    const fast = { ...mockGroup, id: 2, name: 'Fast' }
    let resolveSlow: (g: typeof slow) => void = () => {}
    vi.mocked(groupsApi.get).mockReturnValueOnce(
      new Promise((resolve) => { resolveSlow = resolve }),
    )
    vi.mocked(groupsApi.get).mockResolvedValueOnce(fast)
    const store = useGroupDetailStore()
    const first = store.fetchDetail(1)
    await store.fetchDetail(2)
    resolveSlow(slow)
    const firstResult = await first
    // The superseded caller still gets its own detail, but the cache keeps
    // the newest group.
    expect(firstResult).toEqual(slow)
    expect(store.group).toEqual(fast)
    expect(store.isLoadedFor(2)).toBe(true)
    expect(store.isLoadedFor(1)).toBe(false)
  })

  it('a superseded failure does not clobber the newest load', async () => {
    let rejectSlow: (e: Error) => void = () => {}
    vi.mocked(groupsApi.get).mockReturnValueOnce(
      new Promise((_resolve, reject) => { rejectSlow = reject }),
    )
    vi.mocked(groupsApi.get).mockResolvedValueOnce(mockGroup)
    const store = useGroupDetailStore()
    const first = store.fetchDetail(1)
    first.catch(() => {})
    await store.fetchDetail(2)
    rejectSlow(new Error('late boom'))
    await expect(first).rejects.toThrow('late boom')
    expect(store.group).toEqual(mockGroup)
    expect(store.error).toBeNull()
  })

  it('fetchMembers delegates to the API and caches the list', async () => {
    vi.mocked(groupsApi.listMembers).mockResolvedValueOnce([mockMember])
    const store = useGroupDetailStore()
    const members = await store.fetchMembers(1)
    expect(members).toEqual([mockMember])
    expect(store.members).toEqual([mockMember])
  })

  it('fetchAgents caches the agent list', async () => {
    vi.mocked(groupsApi.agents).mockResolvedValueOnce({ agents: [mockAgent] })
    const store = useGroupDetailStore()
    const agents = await store.fetchAgents(1)
    expect(agents).toEqual([mockAgent])
    expect(store.agents).toEqual([mockAgent])
  })

  it('fetchPreferences returns null on 404', async () => {
    vi.mocked(groupsApi.preferences).mockRejectedValueOnce(new ApiError('nf', 'NF', 404))
    const store = useGroupDetailStore()
    const prefs = await store.fetchPreferences(1)
    expect(prefs).toBeNull()
    expect(store.preferences).toBeNull()
  })

  it('fetchPreferences records non-404 errors', async () => {
    vi.mocked(groupsApi.preferences).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.fetchPreferences(1)).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('upsertPreferences persists the payload', async () => {
    vi.mocked(groupsApi.upsertPreferences).mockResolvedValueOnce({
      principal_id: 10,
      preferred_llm_config_id: 7,
    })
    const store = useGroupDetailStore()
    const prefs = await store.upsertPreferences(1, { preferred_llm_config_id: 7 })
    expect(prefs.preferred_llm_config_id).toBe(7)
    expect(store.preferences).toEqual({ principal_id: 10, preferred_llm_config_id: 7 })
  })

  it('upsertPreferences records errors and rethrows', async () => {
    vi.mocked(groupsApi.upsertPreferences).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.upsertPreferences(1, { preferred_llm_config_id: null })).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('fetchTools caches the list', async () => {
    vi.mocked(groupsApi.tools).mockResolvedValueOnce([mockToolSetting])
    const store = useGroupDetailStore()
    const tools = await store.fetchTools(1)
    expect(tools).toEqual([mockToolSetting])
    expect(store.toolSettings).toEqual([mockToolSetting])
  })

  it('upsertTool appends when the tool_class is new', async () => {
    vi.mocked(groupsApi.upsertTool).mockResolvedValueOnce({ tool_class: 'NewTool', settings: { k: 'v' } })
    const store = useGroupDetailStore()
    const updated = await store.upsertTool(1, 'NewTool', { k: 'v' })
    expect(updated.tool_class).toBe('NewTool')
    expect(store.toolSettings).toHaveLength(1)
  })

  it('upsertTool replaces an existing entry by tool_class', async () => {
    vi.mocked(groupsApi.upsertTool)
      .mockResolvedValueOnce(mockToolSetting)
      .mockResolvedValueOnce({ tool_class: 'WeatherTool', settings: { api_key: 'k2' } })
    const store = useGroupDetailStore()
    await store.upsertTool(1, 'WeatherTool', { api_key: 'k' })
    await store.upsertTool(1, 'WeatherTool', { api_key: 'k2' })
    expect(store.toolSettings).toHaveLength(1)
    expect(store.toolSettings[0].settings.api_key).toBe('k2')
  })

  it('deleteTool removes the entry from the cache', async () => {
    vi.mocked(groupsApi.tools).mockResolvedValueOnce([mockToolSetting])
    vi.mocked(groupsApi.deleteTool).mockResolvedValueOnce(undefined)
    const store = useGroupDetailStore()
    await store.fetchTools(1)
    await store.deleteTool(1, 'WeatherTool')
    expect(store.toolSettings).toHaveLength(0)
  })

  it('fetchLlmConfigs caches the list', async () => {
    vi.mocked(groupsApi.llmConfigs).mockResolvedValueOnce([mockLlmConfig])
    const store = useGroupDetailStore()
    const configs = await store.fetchLlmConfigs(1)
    expect(configs).toEqual([mockLlmConfig])
    expect(store.llmConfigs).toEqual([mockLlmConfig])
  })

  it('createLlmConfig appends to the cached list', async () => {
    vi.mocked(groupsApi.createLlmConfig).mockResolvedValueOnce(mockLlmConfig)
    const store = useGroupDetailStore()
    await store.createLlmConfig(1, { name: 'C', driver_class: 'D', settings: {} })
    expect(store.llmConfigs).toHaveLength(1)
  })

  it('updateLlmConfig replaces by id', async () => {
    vi.mocked(groupsApi.updateLlmConfig).mockResolvedValueOnce({ ...mockLlmConfig, name: 'Updated' })
    const store = useGroupDetailStore()
    store.llmConfigs = [mockLlmConfig, { id: 2, name: 'Other', driver_class: 'X' }]
    await store.updateLlmConfig(1, 1, { name: 'Updated' })
    expect(store.llmConfigs[0]).toMatchObject({ name: 'Updated' })
    expect(store.llmConfigs[1]).toMatchObject({ id: 2 })
  })

  it('deleteLlmConfig removes the entry by id', async () => {
    vi.mocked(groupsApi.deleteLlmConfig).mockResolvedValueOnce(undefined)
    const store = useGroupDetailStore()
    store.llmConfigs = [mockLlmConfig, { id: 2, name: 'Other', driver_class: 'X' }]
    await store.deleteLlmConfig(1, 1)
    expect(store.llmConfigs.map((c) => c.id)).toEqual([2])
  })

  it('setDefaultLlmConfig marks only the target as default', async () => {
    vi.mocked(groupsApi.setDefaultLlmConfig).mockResolvedValueOnce({ ...mockLlmConfig, is_default: true })
    const store = useGroupDetailStore()
    store.llmConfigs = [mockLlmConfig, { id: 2, name: 'Other', driver_class: 'X', is_default: true }]
    await store.setDefaultLlmConfig(1, 1)
    expect(store.llmConfigs.find((c) => Number(c.id) === 1)?.is_default).toBe(true)
    expect(store.llmConfigs.find((c) => Number(c.id) === 2)?.is_default).toBe(false)
  })

  it('updateGroup replaces the cached entry', async () => {
    vi.mocked(groupsApi.update).mockResolvedValueOnce({ ...mockGroup, name: 'Renamed' })
    const store = useGroupDetailStore()
    store.group = mockGroup
    const updated = await store.updateGroup(1, { name: 'Renamed' })
    expect(updated.name).toBe('Renamed')
    expect(store.group?.name).toBe('Renamed')
  })

  it('updateGroup no-ops the cache when the id differs', async () => {
    vi.mocked(groupsApi.update).mockResolvedValueOnce({ ...mockGroup, id: 2, name: 'Other' })
    const store = useGroupDetailStore()
    store.group = mockGroup
    await store.updateGroup(2, { name: 'Other' })
    expect(store.group?.name).toBe('Eng')
  })

  it('deleteGroup records errors and rethrows', async () => {
    vi.mocked(groupsApi.remove).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.deleteGroup(1)).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('reset() clears every cached slice', () => {
    const store = useGroupDetailStore()
    store.group = mockGroup
    store.members = [mockMember]
    store.agents = [mockAgent]
    store.preferences = { principal_id: 10, preferred_llm_config_id: 7 }
    store.toolSettings = [mockToolSetting]
    store.llmConfigs = [mockLlmConfig]
    store.locations = [mockLocation]
    store.locationsError = 'boom'
    store.reset()
    expect(store.group).toBeNull()
    expect(store.members).toEqual([])
    expect(store.agents).toEqual([])
    expect(store.preferences).toBeNull()
    expect(store.toolSettings).toEqual([])
    expect(store.llmConfigs).toEqual([])
    expect(store.locations).toEqual([])
    expect(store.locationsError).toBeNull()
    expect(store.isLoadedFor(1)).toBe(false)
  })

  it('deleteGroup success path completes without throwing', async () => {
    vi.mocked(groupsApi.remove).mockResolvedValueOnce(undefined)
    const store = useGroupDetailStore()
    await expect(store.deleteGroup(1)).resolves.toBeUndefined()
  })

  it('upsertTool error path records store.error and rethrows', async () => {
    vi.mocked(groupsApi.upsertTool).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.upsertTool(1, 'NewTool', { k: 'v' })).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('deleteTool error path records store.error and rethrows', async () => {
    vi.mocked(groupsApi.deleteTool).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.deleteTool(1, 'WeatherTool')).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('createLlmConfig error path records store.error and rethrows', async () => {
    vi.mocked(groupsApi.createLlmConfig).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.createLlmConfig(1, { name: 'C', driver_class: 'D', settings: {} })).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('updateLlmConfig error path records store.error and rethrows', async () => {
    vi.mocked(groupsApi.updateLlmConfig).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.updateLlmConfig(1, 1, { name: 'X' })).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('deleteLlmConfig error path records store.error and rethrows', async () => {
    vi.mocked(groupsApi.deleteLlmConfig).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.deleteLlmConfig(1, 1)).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('setDefaultLlmConfig error path records store.error and rethrows', async () => {
    vi.mocked(groupsApi.setDefaultLlmConfig).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.setDefaultLlmConfig(1, 1)).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('updateGroup error path records store.error and rethrows', async () => {
    vi.mocked(groupsApi.update).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.updateGroup(1, { name: 'X' })).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('fetchAgents tolerates a missing agents array in the wire response', async () => {
    vi.mocked(groupsApi.agents).mockResolvedValueOnce({} as never)
    const store = useGroupDetailStore()
    const agents = await store.fetchAgents(1)
    expect(agents).toEqual([])
    expect(store.agents).toEqual([])
  })

  it('updateProfilePicture patches /groups/{id} and updates the cached group', async () => {
    vi.mocked(groupsApi.patchProfilePicture).mockResolvedValueOnce({
      ...mockGroup,
      profile_picture: { kind: 'avatar', archetype: 'researcher', variant_key: null, palette_key: null, fg_color: null, bg_color: null, image_url: null, image_updated_at: null },
    })
    const store = useGroupDetailStore()
    store.group = mockGroup
    const updated = await store.updateProfilePicture(1, { archetype: 'researcher' })
    expect(updated.profile_picture?.archetype).toBe('researcher')
    expect(store.group?.profile_picture?.archetype).toBe('researcher')
  })

  it('updateProfilePicture error path records store.error and rethrows', async () => {
    vi.mocked(groupsApi.patchProfilePicture).mockRejectedValueOnce(new Error('boom'))
    const store = useGroupDetailStore()
    await expect(store.updateProfilePicture(1, { archetype: 'researcher' })).rejects.toThrow('boom')
    expect(store.error).toBe('boom')
  })

  it('uploadProfilePictureImage sends multipart and updates the cached group', async () => {
    vi.mocked(groupsApi.uploadProfilePictureImage).mockResolvedValueOnce({
      ...mockGroup,
      profile_picture: {
          kind: 'image',
          archetype: null,
          variant_key: null,
          palette_key: null,
          fg_color: null,
          bg_color: null,
          image_url: '/media/x.png',
          image_updated_at: null,
        },
    })
    const store = useGroupDetailStore()
    store.group = mockGroup
    const file = new File(['x'], 'p.png', { type: 'image/png' })
    const updated = await store.uploadProfilePictureImage(1, file)
    expect(groupsApi.uploadProfilePictureImage).toHaveBeenCalledWith(1, file)
    expect(updated.profile_picture?.kind).toBe('image')
    expect(store.group?.profile_picture?.kind).toBe('image')
  })

  it('deleteProfilePictureImage clears the image and preserves the cached group', async () => {
    vi.mocked(groupsApi.removeProfilePictureImage).mockResolvedValueOnce(mockGroup)
    const store = useGroupDetailStore()
    store.group = mockGroup
    const updated = await store.deleteProfilePictureImage(1)
    expect(groupsApi.removeProfilePictureImage).toHaveBeenCalledWith(1)
    expect(updated).toEqual(mockGroup)
    expect(store.group).toEqual(mockGroup)
  })

  it('uploadProfilePictureImage falls back to the catalogue sentence when the failure is not an Error', async () => {
    // The catch branches on `e instanceof Error`; a rejection that is not
    // an Error is what reaches the catalogue's own sentence.
    vi.mocked(groupsApi.uploadProfilePictureImage).mockRejectedValueOnce('not an error')
    const store = useGroupDetailStore()
    store.group = mockGroup
    const file = new File(['x'], 'p.png', { type: 'image/png' })
    await expect(store.uploadProfilePictureImage(1, file)).rejects.toBe('not an error')
    expect(store.error).toBe('Failed to upload picture.')
  })

  it('deleteProfilePictureImage falls back to the catalogue sentence when the failure is not an Error', async () => {
    vi.mocked(groupsApi.removeProfilePictureImage).mockRejectedValueOnce('not an error')
    const store = useGroupDetailStore()
    store.group = mockGroup
    await expect(store.deleteProfilePictureImage(1)).rejects.toBe('not an error')
    expect(store.error).toBe('Failed to remove picture.')
  })

  describe('locations', () => {
    it('fetchLocations caches the list', async () => {
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation])
      const store = useGroupDetailStore()
      const locations = await store.fetchLocations(1)
      expect(locations).toEqual([mockLocation])
      expect(store.locations).toEqual([mockLocation])
      expect(store.locationsLoading).toBe(false)
    })

    it('fetchLocations records the failure in locationsError and rethrows', async () => {
      vi.mocked(groupsApi.listLocations).mockRejectedValueOnce(new Error('boom'))
      const store = useGroupDetailStore()
      await expect(store.fetchLocations(1)).rejects.toThrow('boom')
      expect(store.locationsError).toBe('boom')
      expect(store.locationsLoading).toBe(false)
    })

    it('createLocation appends to the cached list', async () => {
      const created = { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: false }
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation])
      vi.mocked(groupsApi.createLocation).mockResolvedValueOnce(created)
      const store = useGroupDetailStore()
      await store.fetchLocations(1)
      await store.createLocation(1, { name: 'Berlin', address: 'Alexanderplatz 1', is_default: false })
      expect(store.locations).toEqual([mockLocation, created])
    })

    it('updateLocation replaces the entry by id', async () => {
      const updated = { id: 7, name: 'Headquarters', address: 'Musterstraße 1', is_default: true }
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation])
      vi.mocked(groupsApi.updateLocation).mockResolvedValueOnce(updated)
      const store = useGroupDetailStore()
      await store.fetchLocations(1)
      await store.updateLocation(1, 7, { name: 'Headquarters', address: 'Musterstraße 1', is_default: true })
      expect(store.locations).toEqual([updated])
    })

    it('deleteLocation removes the entry by id', async () => {
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation, { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: false }])
      vi.mocked(groupsApi.deleteLocation).mockResolvedValueOnce(undefined)
      const store = useGroupDetailStore()
      await store.fetchLocations(1)
      await store.deleteLocation(1, 7)
      expect(store.locations.map((l) => l.id)).toEqual([8])
    })

    it('deleteLocation records the failure in locationsError and rethrows', async () => {
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation])
      vi.mocked(groupsApi.deleteLocation).mockRejectedValueOnce(new Error('boom'))
      const store = useGroupDetailStore()
      await store.fetchLocations(1)
      await expect(store.deleteLocation(1, 7)).rejects.toThrow('boom')
      expect(store.locationsError).toBe('boom')
    })

    it('createLocation demotes the previous default, as the server does', async () => {
      const created = { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: true }
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation])
      vi.mocked(groupsApi.createLocation).mockResolvedValueOnce(created)
      const store = useGroupDetailStore()
      await store.fetchLocations(1)
      await store.createLocation(1, { name: 'Berlin', address: 'Alexanderplatz 1', is_default: true })
      expect(store.locations.map((l) => l.is_default)).toEqual([false, true])
    })

    it('updateLocation demotes the other defaults when it promotes one', async () => {
      const updated = { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: true }
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation, { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: false }])
      vi.mocked(groupsApi.updateLocation).mockResolvedValueOnce(updated)
      const store = useGroupDetailStore()
      await store.fetchLocations(1)
      await store.updateLocation(1, 8, { name: 'Berlin', address: 'Alexanderplatz 1', is_default: true })
      expect(store.locations.map((l) => l.is_default)).toEqual([false, true])
    })

    it('a load that was on the wire when a write landed does not drop the write', async () => {
      const created = { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: false }
      vi.mocked(groupsApi.createLocation).mockResolvedValueOnce(created)
      let resolveList: (locations: typeof mockLocation[]) => void = () => {}
      vi.mocked(groupsApi.listLocations).mockReturnValueOnce(new Promise((resolve) => {
        resolveList = resolve
      }))
      const store = useGroupDetailStore()

      const loading = store.fetchLocations(1)
      await store.createLocation(1, { name: 'Berlin', address: 'Alexanderplatz 1', is_default: false })
      resolveList([mockLocation])
      await loading

      expect(store.locations.map((l) => l.id)).toEqual([7, 8])
    })

    it('a load that was on the wire when a write landed keeps the other locations', async () => {
      const created = { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: false }
      vi.mocked(groupsApi.createLocation).mockResolvedValueOnce(created)
      let resolveList: (locations: typeof mockLocation[]) => void = () => {}
      vi.mocked(groupsApi.listLocations).mockReturnValueOnce(new Promise((resolve) => {
        resolveList = resolve
      }))
      const store = useGroupDetailStore()

      const loading = store.fetchLocations(1)
      await store.createLocation(1, { name: 'Berlin', address: 'Alexanderplatz 1', is_default: false })
      // The server's list was read before the write landed, so it does not
      // carry the new row — but it does carry the group's other locations.
      resolveList([mockLocation, { id: 9, name: 'Branch', address: 'Sideweg 2', is_default: false }])
      await loading

      expect(store.locations.map((l) => l.id)).toEqual([7, 8, 9])
    })

    it('a row the server already returns is not listed twice', async () => {
      const created = { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: false }
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation, created])
      vi.mocked(groupsApi.createLocation).mockResolvedValueOnce(created)
      const store = useGroupDetailStore()

      await store.fetchLocations(1)
      await store.createLocation(1, { name: 'Berlin', address: 'Alexanderplatz 1', is_default: false })

      expect(store.locations.map((l) => l.id)).toEqual([7, 8])
    })

    it('a write for another group does not land in the cached list', async () => {
      const created = { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: false }
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation])
      vi.mocked(groupsApi.createLocation).mockResolvedValueOnce(created)
      const store = useGroupDetailStore()

      await store.fetchLocations(1)
      await store.createLocation(2, { name: 'Berlin', address: 'Alexanderplatz 1', is_default: false })

      expect(store.locations).toEqual([mockLocation])
    })

    it('a load that resolves after a reset does not repopulate the store', async () => {
      let resolveList: (locations: typeof mockLocation[]) => void = () => {}
      vi.mocked(groupsApi.listLocations).mockReturnValueOnce(new Promise((resolve) => {
        resolveList = resolve
      }))
      const store = useGroupDetailStore()

      const loading = store.fetchLocations(1)
      store.reset()
      resolveList([mockLocation])
      await loading

      expect(store.locations).toEqual([])
    })

    it('an older load that resolves after a newer one does not overwrite it', async () => {
      const created = { id: 8, name: 'Berlin', address: 'Alexanderplatz 1', is_default: false }
      vi.mocked(groupsApi.createLocation).mockResolvedValueOnce(created)
      let resolveOlder: (locations: typeof mockLocation[]) => void = () => {}
      let resolveNewer: (locations: typeof mockLocation[]) => void = () => {}
      vi.mocked(groupsApi.listLocations)
        .mockReturnValueOnce(new Promise((resolve) => { resolveOlder = resolve }))
        .mockReturnValueOnce(new Promise((resolve) => { resolveNewer = resolve }))
      const store = useGroupDetailStore()

      const older = store.fetchLocations(1)
      const newer = store.fetchLocations(1)
      await store.createLocation(1, { name: 'Berlin', address: 'Alexanderplatz 1', is_default: false })
      resolveNewer([mockLocation, created])
      await newer
      resolveOlder([mockLocation])
      await older

      expect(store.locations.map((l) => l.id)).toEqual([7, 8])
    })

    it('a write that lands after a delete does not bring the row back', async () => {
      const updated = { id: 7, name: 'Headquarters', address: 'Musterstraße 1', is_default: true }
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([mockLocation])
      vi.mocked(groupsApi.deleteLocation).mockResolvedValueOnce(undefined)
      let resolveUpdate: (location: typeof updated) => void = () => {}
      vi.mocked(groupsApi.updateLocation).mockReturnValueOnce(new Promise((resolve) => {
        resolveUpdate = resolve
      }))
      const store = useGroupDetailStore()

      await store.fetchLocations(1)
      // The update is on the wire; the user deletes the row before it
      // comes back.
      const updating = store.updateLocation(1, 7, { name: 'Headquarters', address: 'Musterstraße 1', is_default: true })
      await store.deleteLocation(1, 7)
      resolveUpdate(updated)
      await updating

      expect(store.locations.map((l) => l.id)).toEqual([])
    })

    it('the sibling defaults follow the dispatch order, not the arrival order', async () => {
      const a = { id: 7, name: 'A', address: 'Sideweg 1', is_default: false }
      const b = { id: 9, name: 'B', address: 'Sideweg 2', is_default: true }
      const updated = { ...a, is_default: true }
      vi.mocked(groupsApi.listLocations).mockResolvedValueOnce([a, b])
      vi.mocked(groupsApi.deleteLocation).mockResolvedValueOnce(undefined)
      let resolveUpdate: (location: typeof updated) => void = () => {}
      vi.mocked(groupsApi.updateLocation).mockReturnValueOnce(new Promise((resolve) => {
        resolveUpdate = resolve
      }))
      const store = useGroupDetailStore()

      await store.fetchLocations(1)
      // The update is dispatched first and the delete second, but the
      // delete's response comes back first.
      const updating = store.updateLocation(1, 7, { name: 'A', address: 'Sideweg 1', is_default: true })
      await store.deleteLocation(1, 7)
      resolveUpdate(updated)
      await updating

      // The server demoted the sibling when it promoted the row the
      // delete then removed.
      expect(store.locations.map((l) => l.id)).toEqual([9])
      expect(store.locations.map((l) => l.is_default)).toEqual([false])
    })
  })
})
