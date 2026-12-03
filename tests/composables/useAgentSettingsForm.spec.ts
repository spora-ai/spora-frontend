/**
 * useAgentSettingsForm — pure helpers for AgentSettingsPage.
 */
import { describe, it, expect } from 'vitest'
import {
  formatLlmConfigLabel,
  buildInitialIdentityForm,
  buildInitialLlmSettings,
  buildIdentityPayload,
  buildLlmSettingsPayload,
  clampMaxSteps,
  resolveAgentSaveError,
} from '@/composables/useAgentSettingsForm'
import { ApiError } from '@/api/client'
import {
  categoryLabel,
  groupToolsByCategory,
  sortCategoryKeys,
} from '@/utils/toolCategories'

describe('useAgentSettingsForm', () => {
  describe('categoryLabel', () => {
    it('capitalizes the first character', () => {
      expect(categoryLabel('communication')).toBe('Communication')
    })

    it('handles an empty string', () => {
      expect(categoryLabel('')).toBe('')
    })

    it('handles a single character', () => {
      expect(categoryLabel('a')).toBe('A')
    })
  })

  describe('groupToolsByCategory', () => {
    it('groups tools by their category field', () => {
      const tools = [
        { tool_name: 't1', category: 'core' },
        { tool_name: 't2', category: 'core' },
        { tool_name: 't3', category: 'extras' },
      ] as never
      const grouped = groupToolsByCategory(tools)
      expect(Object.keys(grouped).sort()).toEqual(['core', 'extras'])
      expect(grouped.core).toHaveLength(2)
      expect(grouped.extras).toHaveLength(1)
    })

    it('defaults to "general" for tools without a category', () => {
      const tools = [{ tool_name: 't1' }] as never
      const grouped = groupToolsByCategory(tools)
      expect(grouped.general).toHaveLength(1)
    })
  })

  describe('sortCategoryKeys', () => {
    it('returns keys sorted by their human label', () => {
      const cats = { zebra: 1, apple: 1, mango: 1 }
      expect(sortCategoryKeys(cats)).toEqual(['apple', 'mango', 'zebra'])
    })

    it('returns [] for an empty object', () => {
      expect(sortCategoryKeys({})).toEqual([])
    })
  })

  describe('formatLlmConfigLabel', () => {
    it('adds "— Global" suffix when is_global is true', () => {
      const label = formatLlmConfigLabel({
        name: 'Prod',
        driver_display_name: 'OpenAI',
        is_global: true,
      })
      expect(label).toBe('Prod (OpenAI) — Global')
    })

    it('omits "— Global" when is_global is false', () => {
      const label = formatLlmConfigLabel({
        name: 'Personal',
        driver_display_name: 'Anthropic',
        is_global: false,
      })
      expect(label).toBe('Personal (Anthropic)')
    })
  })

  describe('buildInitialIdentityForm', () => {
    it('uses defaults when fields are null/undefined', () => {
      const out = buildInitialIdentityForm({ name: 'A' })
      expect(out).toEqual({
        name: 'A',
        description: '',
        system_prompt: '',
        notes: '',
        max_steps: 10,
        allow_followup: true,
        retry_after_minutes: 0,
        max_retries: 0,
        voice_message_retention_count: 5,
        default_effort: null,
      })
    })

    it('passes through provided values', () => {
      const out = buildInitialIdentityForm({
        name: 'Bot',
        description: 'A bot',
        system_prompt: 'You are helpful',
        notes: '# runbook\n\n- step 1',
        max_steps: 25,
        allow_followup: false,
        retry_after_minutes: 5,
        max_retries: 3,
        voice_message_retention_count: 20,
      })
      expect(out.description).toBe('A bot')
      expect(out.system_prompt).toBe('You are helpful')
      expect(out.notes).toBe('# runbook\n\n- step 1')
      expect(out.max_steps).toBe(25)
      expect(out.allow_followup).toBe(false)
      expect(out.retry_after_minutes).toBe(5)
      expect(out.max_retries).toBe(3)
      expect(out.voice_message_retention_count).toBe(20)
    })

    it('treats undefined allow_followup as true (only explicit false flips it)', () => {
      expect(buildInitialIdentityForm({ name: 'x' }).allow_followup).toBe(true)
      expect(buildInitialIdentityForm({ name: 'x', allow_followup: false }).allow_followup).toBe(false)
      expect(buildInitialIdentityForm({ name: 'x', allow_followup: true }).allow_followup).toBe(true)
    })

    it('defaults notes to an empty string when null/undefined', () => {
      expect(buildInitialIdentityForm({ name: 'x' }).notes).toBe('')
      expect(buildInitialIdentityForm({ name: 'x', notes: null }).notes).toBe('')
      expect(buildInitialIdentityForm({ name: 'x', notes: undefined }).notes).toBe('')
      expect(buildInitialIdentityForm({ name: 'x', notes: 'hello' }).notes).toBe('hello')
    })

    it('defaults voice_message_retention_count to 5 when null/undefined', () => {
      expect(buildInitialIdentityForm({ name: 'x' }).voice_message_retention_count).toBe(5)
      expect(buildInitialIdentityForm({ name: 'x', voice_message_retention_count: null }).voice_message_retention_count).toBe(5)
      expect(buildInitialIdentityForm({ name: 'x', voice_message_retention_count: 0 }).voice_message_retention_count).toBe(0)
      expect(buildInitialIdentityForm({ name: 'x', voice_message_retention_count: 42 }).voice_message_retention_count).toBe(42)
    })
  })

  describe('buildInitialLlmSettings', () => {
    it('uses null when llm_driver_config_id is missing', () => {
      expect(buildInitialLlmSettings({})).toEqual({ llm_driver_config_id: null })
    })

    it('passes through a numeric id', () => {
      expect(buildInitialLlmSettings({ llm_driver_config_id: 42 })).toEqual({
        llm_driver_config_id: 42,
      })
    })
  })

  describe('buildIdentityPayload', () => {
    it('returns null for empty strings (description/system_prompt/notes)', () => {
      const out = buildIdentityPayload({
        name: 'A',
        description: '',
        system_prompt: '',
        notes: '',
        max_steps: 5,
        allow_followup: true,
        retry_after_minutes: 0,
        max_retries: 0,
        voice_message_retention_count: 5,
        default_effort: null,
      })
      expect(out.description).toBeNull()
      expect(out.system_prompt).toBeNull()
      expect(out.notes).toBeNull()
    })

    it('keeps non-empty strings', () => {
      const out = buildIdentityPayload({
        name: 'A',
        description: 'desc',
        system_prompt: 'sp',
        notes: '# runbook',
        max_steps: 5,
        allow_followup: false,
        retry_after_minutes: 10,
        max_retries: 2,
        voice_message_retention_count: 25,
        default_effort: 'high',
      })
      expect(out.description).toBe('desc')
      expect(out.system_prompt).toBe('sp')
      expect(out.notes).toBe('# runbook')
      expect(out.max_steps).toBe(5)
      expect(out.allow_followup).toBe(false)
      expect(out.retry_after_minutes).toBe(10)
      expect(out.max_retries).toBe(2)
      expect(out.voice_message_retention_count).toBe(25)
    })

    it('passes voice_message_retention_count through verbatim (no coercion)', () => {
      const out = buildIdentityPayload({
        name: 'A',
        description: '',
        system_prompt: '',
        notes: '',
        max_steps: 5,
        allow_followup: true,
        retry_after_minutes: 0,
        max_retries: 0,
        voice_message_retention_count: 0,
        default_effort: null,
      })
      // 0 is a valid retention setting (manual cleanup only) and the
      // payload must preserve it instead of dropping to the default.
      expect(out.voice_message_retention_count).toBe(0)
    })
  })

  describe('buildLlmSettingsPayload', () => {
    it('wraps the id in a payload object', () => {
      expect(buildLlmSettingsPayload({ llm_driver_config_id: 7 })).toEqual({
        llm_driver_config_id: 7,
      })
      expect(buildLlmSettingsPayload({ llm_driver_config_id: null })).toEqual({
        llm_driver_config_id: null,
      })
    })
  })

  describe('clampMaxSteps', () => {
    it('leaves a cap inside the ceiling alone', () => {
      expect(clampMaxSteps(40, 50)).toBe(40)
    })

    it('lowers a cap above the ceiling to it', () => {
      expect(clampMaxSteps(100, 50)).toBe(50)
    })

    it('raises a cap below one to one', () => {
      expect(clampMaxSteps(0, 50)).toBe(1)
    })

    it('leaves the value alone when no ceiling is published', () => {
      expect(clampMaxSteps(100, undefined)).toBe(100)
      expect(clampMaxSteps(100, null)).toBe(100)
      expect(clampMaxSteps(100, 0)).toBe(100)
    })
  })

  describe('resolveAgentSaveError', () => {
    it('prefers the permission sentence on a 403', () => {
      expect(
        resolveAgentSaveError(new ApiError('raw', 'FORBIDDEN', 403), 'forbidden', 'fallback'),
      ).toBe('forbidden')
    })

    it('keeps the server message on a non-403 ApiError', () => {
      expect(
        resolveAgentSaveError(new ApiError('server said no', 'BAD', 400), 'forbidden', 'fallback'),
      ).toBe('server said no')
    })

    it('falls back for anything that is not an ApiError', () => {
      expect(resolveAgentSaveError(new Error('boom'), 'forbidden', 'fallback')).toBe('fallback')
      expect(resolveAgentSaveError('nope', 'forbidden', 'fallback')).toBe('fallback')
    })
  })

  describe('the ceiling reaches the cap', () => {
    it('seeds the form with a cap inside the ceiling', () => {
      const out = buildInitialIdentityForm({ name: 'A', max_steps: 100 }, 50)
      expect(out.max_steps).toBe(50)
    })

    it('seeds the form with the stored cap when it is inside the ceiling', () => {
      const out = buildInitialIdentityForm({ name: 'A', max_steps: 40 }, 50)
      expect(out.max_steps).toBe(40)
    })

    it('clamps the cap the payload carries', () => {
      const out = buildIdentityPayload(
        {
          name: 'A',
          description: '',
          system_prompt: '',
          notes: '',
          max_steps: 100,
          allow_followup: true,
          retry_after_minutes: 0,
          max_retries: 0,
          voice_message_retention_count: 5,
          default_effort: null,
        },
        50,
      )
      expect(out.max_steps).toBe(50)
    })

    it('carries the cap through when it is inside the ceiling', () => {
      const out = buildIdentityPayload(
        {
          name: 'A',
          description: '',
          system_prompt: '',
          notes: '',
          max_steps: 40,
          allow_followup: true,
          retry_after_minutes: 0,
          max_retries: 0,
          voice_message_retention_count: 5,
          default_effort: null,
        },
        50,
      )
      expect(out.max_steps).toBe(40)
    })
  })
})
