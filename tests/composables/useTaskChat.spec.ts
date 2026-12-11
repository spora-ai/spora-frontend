/**
 * useTaskChat — pure helpers for TaskChatPage.
 *
 * These helpers stay pure (no Vue lifecycle, no DOM access) so we can test
 * them with plain inputs / outputs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  RETRYABLE_ERROR_CODES,
  NON_RETRYABLE_ERROR_CODES,
  formatCountdown,
  truncateText,
  isTruncated,
  computeRetryState,
  buildChatMessages,
  buildChatBlocks,
  thinkingBlocks,
  reasoningForChatMessage,
  isSubAgentToolResult,
  isTodoWriteToolResult,
  formatErrorCode,
  makeInFlightMaps,
  findToolCallId,
  parseSystemMarker,
} from '@/composables/useTaskChat'
import type { HistoryEntry, TaskDetail, TaskErrorCode, ToolCall } from '@/types/task'
import type { ContentBlock } from '@/types/usage'

describe('useTaskChat helpers', () => {
  describe('error-code lists', () => {
    it('exposes the retryable error codes', () => {
      expect(RETRYABLE_ERROR_CODES).toContain('RATE_LIMIT')
      expect(RETRYABLE_ERROR_CODES).toContain('SERVER_ERROR')
    })

    it('treats a task whose worker vanished as retryable', () => {
      // The core writes WORKER_DISCONNECTED when it reaps a task whose
      // worker stopped, and in server-worker mode it arms a retry for it
      // — in client-worker mode nothing would pick that row up, so no
      // retry is armed there. Either way the code is one the operator can
      // act on. ORPHANED is the name it had before the rename and no code
      // path emits it any more.
      expect(RETRYABLE_ERROR_CODES).toContain('WORKER_DISCONNECTED')
    })

    it('exposes the non-retryable error codes', () => {
      expect(NON_RETRYABLE_ERROR_CODES).toContain('NO_LLM_CONFIGURATION')
      expect(NON_RETRYABLE_ERROR_CODES).toContain('UNKNOWN')
    })

    it('treats the codes the core writes for a terminal failure as terminal', () => {
      // The core writes these into `tasks.error_code` for failures no
      // retry can fix — a usage decision a retry would only spend, a
      // prompt that does not fit the model's context window, and the two
      // bookkeeping failures of a rejection and a resume. A code in
      // neither list shows no banner at all.
      for (const code of [
        'USAGE_LIMIT_REACHED',
        'CONTEXT_WINDOW_FIRST_TURN',
        'REJECT_FAILED',
        'RESUME_FAILED',
      ]) {
        expect(NON_RETRYABLE_ERROR_CODES).toContain(code)
        expect(RETRYABLE_ERROR_CODES).not.toContain(code)
      }
    })

    it('treats a request the provider refused as terminal', () => {
      // The core answers a 400 from the provider with BAD_REQUEST, which
      // its retryable list does not name — so it is terminal, and it was
      // in neither list here: no banner at all for the failure.
      expect(NON_RETRYABLE_ERROR_CODES).toContain('BAD_REQUEST')
      expect(RETRYABLE_ERROR_CODES).not.toContain('BAD_REQUEST')
    })

    it('keeps the error-code lists inside the union the task rows carry', () => {
      // The lists and the union must stay in step: a code the core writes
      // that the union does not name cannot be assigned to a task row.
      // The type-checker is what enforces this — the assignments below
      // fail the build when a code is added to a list without the union.
      const retryable: TaskErrorCode[] = [...RETRYABLE_ERROR_CODES]
      const terminal: TaskErrorCode[] = [...NON_RETRYABLE_ERROR_CODES]
      expect(retryable).toContain('RATE_LIMIT')
      expect(terminal).toContain('NO_LLM_CONFIGURATION')
    })
  })

  describe('formatCountdown', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('returns empty string for null/undefined input', () => {
      expect(formatCountdown(null)).toBe('')
      expect(formatCountdown(undefined)).toBe('')
    })

    it('returns "0:00" when the timestamp is in the past', () => {
      expect(formatCountdown('2025-01-01T00:00:00Z')).toBe('0:00')
    })

    it('formats the ms-until-retry as "m:ss"', () => {
      // 2 minutes 30 seconds in the future
      const target = new Date('2026-01-01T00:02:30Z').toISOString()
      expect(formatCountdown(target)).toBe('2:30')
    })

    it('zero-pads seconds < 10', () => {
      const target = new Date('2026-01-01T00:00:05Z').toISOString()
      expect(formatCountdown(target)).toBe('0:05')
    })
  })

  describe('truncateText', () => {
    it('returns "(empty)" for null', () => {
      expect(truncateText(null)).toBe('(empty)')
    })

    it('returns the text unchanged when shorter than max', () => {
      expect(truncateText('hi')).toBe('hi')
    })

    it('truncates and adds an ellipsis when longer than max', () => {
      const long = 'x'.repeat(400)
      const out = truncateText(long)
      expect(out.length).toBe(301)
      expect(out.endsWith('…')).toBe(true)
    })

    it('supports a custom max', () => {
      expect(truncateText('hello', 3)).toBe('hel…')
    })
  })

  describe('isTruncated', () => {
    it('returns false for null', () => {
      expect(isTruncated(null)).toBe(false)
    })

    it('returns false when below max', () => {
      expect(isTruncated('hi', 5)).toBe(false)
    })

    it('returns true when over max', () => {
      expect(isTruncated('xxxxxx', 5)).toBe(true)
    })
  })

  describe('computeRetryState', () => {
    it('marks a retry task when retry_of_task_id is set', () => {
      // The core arms a retry on the failed row itself, so the chain
      // marker travels with the agent's budget — the two are not
      // alternatives, and a row that carried the marker used to carry no
      // budget at all.
      const s = computeRetryState(7, 3, 1)
      expect(s.isRetryTask).toBe(true)
      expect(s.autoRetryConfigured).toBe(true)
      expect(s.maxRetryAttempts).toBe(4)
    })

    it('reports autoRetryConfigured when max_retries > 0', () => {
      const s = computeRetryState(null, 3, 0)
      expect(s.autoRetryConfigured).toBe(true)
      // The budget counts retries; the task gets one run more than that.
      expect(s.maxRetryAttempts).toBe(4)
    })

    it('canAutoRetry true while the budget has room for the pending retry', () => {
      const s = computeRetryState(null, 3, 1)
      expect(s.canAutoRetry).toBe(true)
      expect(s.retriesExhausted).toBe(false)
      expect(s.retryAttempt).toBe(2) // 1-indexed
    })

    it('canAutoRetry true for the last retry the budget allows', () => {
      // The third retry of three is still within the budget, and it is
      // the one that is pending.
      const s = computeRetryState(null, 2, 2)
      expect(s.canAutoRetry).toBe(true)
      expect(s.retriesExhausted).toBe(false)
      expect(s.retryAttempt).toBe(3)
      expect(s.maxRetryAttempts).toBe(3)
    })

    it('retriesExhausted true once the budget is spent', () => {
      const s = computeRetryState(null, 2, 3)
      expect(s.canAutoRetry).toBe(false)
      expect(s.retriesExhausted).toBe(true)
    })

    it('autoRetryDisabled true when max_retries is 0', () => {
      const s = computeRetryState(null, 0, null)
      expect(s.autoRetryDisabled).toBe(true)
      // No budget, so the countdown has no attempt counter to show.
      expect(s.maxRetryAttempts).toBe(0)
    })

    it('handles null/undefined inputs', () => {
      const s = computeRetryState(undefined, undefined, undefined)
      expect(s.isRetryTask).toBe(false)
      expect(s.maxRetryAttempts).toBe(0)
      expect(s.retryAttempt).toBe(1)
    })
  })

  describe('buildChatMessages', () => {
    const userEntry: HistoryEntry = { sequence: 0, role: 'user', content: 'Hi', tool_call_id: null, tool_name: null }
    const assistantEntry: HistoryEntry = { sequence: 1, role: 'assistant', content: 'Hello', tool_call_id: null, tool_name: null }
    const toolEntry: HistoryEntry = { sequence: 2, role: 'tool', content: 'result', tool_call_id: 'c1', tool_name: 't' }

    it('returns [] when history is null/undefined', () => {
      expect(buildChatMessages(null, null)).toEqual([])
      expect(buildChatMessages(undefined, null)).toEqual([])
    })

    it('maps user/assistant/tool roles', () => {
      const out = buildChatMessages([userEntry, assistantEntry, toolEntry], null)
      expect(out).toHaveLength(3)
      expect(out[0].kind).toBe('user')
      expect(out[1].kind).toBe('assistant')
      expect(out[2].kind).toBe('tool-result')
    })

    it('folds an attachment row into the user turn it belongs to', () => {
      // The shape the server actually sends: the orchestrator writes the
      // refs on a synthetic `role: "attachment"` row beside the turn, not
      // on the turn itself. Dropping that row drops the files.
      const attachmentEntry: HistoryEntry = {
        sequence: 1,
        role: 'attachment',
        content: '',
        attachments: [{ media_id: 'att-1', kind: 'image' }],
        tool_call_id: null,
        tool_name: null,
      }
      const out = buildChatMessages([userEntry, attachmentEntry], null)

      expect(out.map((m) => m.kind)).toEqual(['user'])
      expect(out[0].kind === 'user' && out[0].entry.attachments).toEqual([
        { media_id: 'att-1', kind: 'image' },
      ])
    })

    it('folds an attachment row that precedes the turn it belongs to', () => {
      // "Beside" is not an order: the row can land before the turn.
      const attachmentEntry: HistoryEntry = {
        sequence: 0,
        role: 'attachment',
        content: '',
        attachments: [{ media_id: 'att-1', kind: 'text' }],
        tool_call_id: null,
        tool_name: null,
      }
      const out = buildChatMessages([attachmentEntry, { ...userEntry, sequence: 1 }], null)

      expect(out.map((m) => m.kind)).toEqual(['user'])
      expect(out[0].kind === 'user' && out[0].entry.attachments).toEqual([
        { media_id: 'att-1', kind: 'text' },
      ])
    })

    it('lists a file once when the turn and the attachment row both name it', () => {
      const userWithAttachment: HistoryEntry = {
        ...userEntry,
        attachments: [{ media_id: 'att-1', kind: 'image' }],
      }
      const attachmentEntry: HistoryEntry = {
        sequence: 1,
        role: 'attachment',
        content: '',
        attachments: [
          { media_id: 'att-1', kind: 'image' },
          { media_id: 'att-2', kind: 'text' },
        ],
        tool_call_id: null,
        tool_name: null,
      }
      const out = buildChatMessages([userWithAttachment, attachmentEntry], null)

      expect(out[0].kind === 'user' && out[0].entry.attachments).toEqual([
        { media_id: 'att-1', kind: 'image' },
        { media_id: 'att-2', kind: 'text' },
      ])
    })

    it('surfaces an attachment row that has no turn to join', () => {
      // Losing the file is the one outcome the operator cannot work
      // around: they attached it, and the chat is where they look for it.
      const attachmentEntry: HistoryEntry = {
        sequence: 4,
        role: 'attachment',
        content: '',
        attachments: [{ media_id: 'att-1', kind: 'text' }],
        tool_call_id: null,
        tool_name: null,
      }
      const out = buildChatMessages([attachmentEntry], null)

      expect(out).toHaveLength(1)
      expect(out[0].kind === 'user' && out[0].entry.attachments).toEqual([
        { media_id: 'att-1', kind: 'text' },
      ])
    })

    it('skips assistant entries with no content blocks or text content', () => {
      const empty: HistoryEntry = { ...assistantEntry, content: null }
      const out = buildChatMessages([userEntry, empty], null)
      expect(out).toHaveLength(1)
      expect(out[0].kind).toBe('user')
    })

    it('drops the trailing assistant message when it matches finalResponse', () => {
      const out = buildChatMessages([userEntry, assistantEntry], 'Hello')
      expect(out).toHaveLength(1)
      expect(out[0].kind).toBe('user')
    })

    it('drops the final response when a compaction marker follows it', () => {
      // A compaction appends its summary row after the last turn, so the
      // final response is not the last message any more — without looking
      // past the marker it would be rendered twice.
      const summaryEntry: HistoryEntry = {
        sequence: 2,
        role: 'summary',
        content: 'A summary.',
        summarized_sequence_range: '0-1',
        tool_call_id: null,
        tool_name: null,
      }
      const out = buildChatMessages([userEntry, assistantEntry, summaryEntry], 'Hello')
      expect(out.map((m) => m.kind)).toEqual(['user', 'summary'])
    })

    it('keeps the trailing assistant when it does not match finalResponse', () => {
      const out = buildChatMessages([userEntry, assistantEntry], 'Different')
      expect(out).toHaveLength(2)
    })

    it('collapses duplicate tool-result entries with the same tool_call_id (keeps the latest)', () => {
      // sub_agent writes two `role: tool` rows per call: an immediate
      // placeholder ("Sub-agent task #N starts…") and a later resume
      // payload ("Sub-agent task #N completed: …"). The chat UI must
      // render only the resume payload.
      const starts: HistoryEntry = {
        sequence: 2,
        role: 'tool',
        content: 'Sub-agent task #15 starts on agent #1. [Task #15](/tasks/15).',
        tool_call_id: 'pc_sub',
        tool_name: 'handover',
      }
      const completes: HistoryEntry = {
        sequence: 5,
        role: 'tool',
        content: 'Sub-agent task #15 completed:\n\nFull result.',
        tool_call_id: 'pc_sub',
        tool_name: 'handover',
      }
      const out = buildChatMessages([userEntry, assistantEntry, starts, completes], null)
      const toolResults = out.filter((m) => m.kind === 'tool-result')
      expect(toolResults).toHaveLength(1)
      expect((toolResults[0] as { entry: HistoryEntry }).entry.content).toBe(
        'Sub-agent task #15 completed:\n\nFull result.',
      )
      expect((toolResults[0] as { entry: HistoryEntry }).entry.sequence).toBe(5)
    })

    it('does not collapse tool-result entries that belong to different calls', () => {
      const toolA: HistoryEntry = { sequence: 2, role: 'tool', content: 'A', tool_call_id: 'pc_a', tool_name: 't' }
      const toolB: HistoryEntry = { sequence: 3, role: 'tool', content: 'B', tool_call_id: 'pc_b', tool_name: 't' }
      const out = buildChatMessages([userEntry, toolA, toolB], null)
      expect(out.filter((m) => m.kind === 'tool-result')).toHaveLength(2)
    })

    it('does not collapse tool-result entries without a tool_call_id (orphan rows)', () => {
      const orphan1: HistoryEntry = { sequence: 2, role: 'tool', content: 'A', tool_call_id: null, tool_name: 't' }
      const orphan2: HistoryEntry = { sequence: 3, role: 'tool', content: 'B', tool_call_id: null, tool_name: 't' }
      const out = buildChatMessages([userEntry, orphan1, orphan2], null)
      expect(out.filter((m) => m.kind === 'tool-result')).toHaveLength(2)
    })
  })

  describe('thinkingBlocks', () => {
    it('collects the text of a thinking block', () => {
      expect(thinkingBlocks([{ type: 'thinking', text: 'Because I thought about it' }])).toEqual([
        'Because I thought about it',
      ])
    })

    it('collects the text of a reasoning block', () => {
      // The OpenAI Responses driver persists the model's reasoning as a
      // `reasoning` block; it is the sibling of Anthropic's `thinking`.
      expect(thinkingBlocks([{ type: 'reasoning', text: 'Because I reasoned about it' }])).toEqual([
        'Because I reasoned about it',
      ])
    })

    it('keeps the blocks in the order the model produced them', () => {
      const blocks: ContentBlock[] = [
        { type: 'thinking', text: 'first' },
        { type: 'reasoning', text: 'second' },
        { type: 'thinking', text: 'third' },
      ]
      expect(thinkingBlocks(blocks)).toEqual(['first', 'second', 'third'])
    })

    it('skips a reasoning block whose text is empty', () => {
      // The Responses API's `summary` array can be empty when no summary
      // was requested.
      const blocks: ContentBlock[] = [
        { type: 'reasoning', text: '' },
        { type: 'reasoning', text: 'kept' },
      ]
      expect(thinkingBlocks(blocks)).toEqual(['kept'])
    })

    it('skips a reasoning block whose text is not a string', () => {
      const blocks: ContentBlock[] = [
        { type: 'reasoning', text: null },
        { type: 'reasoning', text: 'kept' },
      ]
      expect(thinkingBlocks(blocks)).toEqual(['kept'])
    })

    it('ignores the block types that carry no reasoning', () => {
      const blocks: ContentBlock[] = [
        { type: 'text', text: 'the answer' },
        { type: 'redacted_thinking' },
        { type: 'tool_use', toolName: 'web_search' },
      ]
      expect(thinkingBlocks(blocks)).toEqual([])
    })

    it('returns nothing when the message carries no blocks', () => {
      expect(thinkingBlocks(null)).toEqual([])
    })
  })

  describe('reasoningForChatMessage', () => {
    const assistantWithThinking: HistoryEntry = {
      sequence: 1,
      role: 'assistant',
      content: 'Answer',
      content_blocks: [
        { type: 'thinking', text: 'Because I thought about it' },
      ],
      tool_call_id: null,
      tool_name: null,
    }

    it('returns null for non-assistant messages', () => {
      const user: HistoryEntry = { ...assistantWithThinking, role: 'user' }
      expect(reasoningForChatMessage({ kind: 'user', entry: user })).toBeNull()
      const tool: HistoryEntry = { ...assistantWithThinking, role: 'tool' }
      expect(reasoningForChatMessage({ kind: 'tool-result', entry: tool })).toBeNull()
    })

    it('returns the thinking text for an assistant message with a single thinking block', () => {
      expect(reasoningForChatMessage({ kind: 'assistant', entry: assistantWithThinking })).toBe(
        'Because I thought about it',
      )
    })

    it('returns null when the assistant message has no thinking block', () => {
      const assistantWithoutThinking: HistoryEntry = {
        ...assistantWithThinking,
        content_blocks: null,
      }
      expect(reasoningForChatMessage({ kind: 'assistant', entry: assistantWithoutThinking })).toBeNull()
    })

    it('returns null when the only thinking block is redacted', () => {
      const assistantWithRedactedThinking: HistoryEntry = {
        ...assistantWithThinking,
        content_blocks: [{ type: 'redacted_thinking' }],
      }
      expect(reasoningForChatMessage({ kind: 'assistant', entry: assistantWithRedactedThinking })).toBeNull()
    })

    it('concatenates multiple thinking blocks with a blank line between them', () => {
      const multiThinking: HistoryEntry = {
        ...assistantWithThinking,
        content_blocks: [
          { type: 'thinking', text: 'first thought' },
          { type: 'thinking', text: 'second thought' },
        ],
      }
      expect(reasoningForChatMessage({ kind: 'assistant', entry: multiThinking })).toBe('first thought\n\nsecond thought')
    })

    it('skips redacted/empty thinking blocks when concatenating', () => {
      const mixedThinking: HistoryEntry = {
        ...assistantWithThinking,
        content_blocks: [
          { type: 'thinking', text: 'first' },
          { type: 'redacted_thinking' },
          { type: 'thinking', text: '' },
          { type: 'thinking', text: 'last' },
        ],
      }
      expect(reasoningForChatMessage({ kind: 'assistant', entry: mixedThinking })).toBe('first\n\nlast')
    })

    it('returns the reasoning text for an assistant message with a reasoning block', () => {
      const assistantWithReasoning: HistoryEntry = {
        ...assistantWithThinking,
        content_blocks: [
          { type: 'reasoning', text: 'Because I summarised my reasoning' },
        ],
      }
      expect(reasoningForChatMessage({ kind: 'assistant', entry: assistantWithReasoning })).toBe(
        'Because I summarised my reasoning',
      )
    })

    it('joins a thinking block and a reasoning block', () => {
      const mixedProviders: HistoryEntry = {
        ...assistantWithThinking,
        content_blocks: [
          { type: 'thinking', text: 'Anthropic thought' },
          { type: 'reasoning', text: 'OpenAI reasoned' },
        ],
      }
      expect(reasoningForChatMessage({ kind: 'assistant', entry: mixedProviders })).toBe(
        'Anthropic thought\n\nOpenAI reasoned',
      )
    })

    it('returns null when the only reasoning block carries no text', () => {
      const emptyReasoning: HistoryEntry = {
        ...assistantWithThinking,
        content_blocks: [
          { type: 'reasoning', text: '' },
        ],
      }
      expect(reasoningForChatMessage({ kind: 'assistant', entry: emptyReasoning })).toBeNull()
    })

    it('does not leave a stray separator when a reasoning block carries no text', () => {
      const mixedWithEmpty: HistoryEntry = {
        ...assistantWithThinking,
        content_blocks: [
          { type: 'thinking', text: 'first' },
          { type: 'reasoning', text: '' },
          { type: 'reasoning', text: 'last' },
        ],
      }
      expect(reasoningForChatMessage({ kind: 'assistant', entry: mixedWithEmpty })).toBe('first\n\nlast')
    })
  })

  describe('isSubAgentToolResult', () => {
    function makeTaskDetail(toolCalls: Array<{ id: number; provider_call_id: string; result_data: Record<string, unknown> | null }>) {
      return {
        id: 1,
        agent_id: 1,
        status: 'COMPLETED' as const,
        user_prompt: '',
        final_response: null,
        step_count: 0,
        max_steps: 10,
        error_code: null,
        error_message: null,
        failure_reason: null,
        history: [],
        tool_calls: toolCalls.map((tc) => ({
          ...tc,
          tool_name: 'handover',
          tool_type: 'handover',
          operation: null,
          operation_description: null,
          status: 'EXECUTED' as const,
          proposed_arguments: null,
          approved_arguments: null,
          human_description: null,
          result_content: '',
          executed_at: null,
          icon: null,
        })),
        created_at: '',
        updated_at: '',
      }
    }

    function makeToolMsg(sequence: number, toolCallId: string | null): HistoryEntry {
      return {
        sequence,
        role: 'tool',
        content: '',
        tool_call_id: toolCallId,
        tool_name: 'handover',
      }
    }

    it('returns true when the result carries spawned sub-task ids', () => {
      const task = makeTaskDetail([{ id: 1, provider_call_id: 'pc_1', result_data: { op: 'sub_agent', spawned_sub_task_ids: [10] } }])
      const msg: HistoryEntry = makeToolMsg(1, 'pc_1')
      expect(isSubAgentToolResult(task, { kind: 'tool-result', entry: msg })).toBe(true)
    })

    it('returns true for a sub_agent_continue result', () => {
      const task = makeTaskDetail([{ id: 1, provider_call_id: 'pc_1', result_data: { op: 'sub_agent_continue', spawned_sub_task_ids: [10] } }])
      const msg: HistoryEntry = makeToolMsg(1, 'pc_1')
      expect(isSubAgentToolResult(task, { kind: 'tool-result', entry: msg })).toBe(true)
    })

    it('returns false for a handover result, which spawns no sub-task', () => {
      const task = makeTaskDetail([{ id: 1, provider_call_id: 'pc_1', result_data: { op: 'handover', new_task_id: 42 } }])
      const msg: HistoryEntry = makeToolMsg(1, 'pc_1')
      expect(isSubAgentToolResult(task, { kind: 'tool-result', entry: msg })).toBe(false)
    })

    it('returns false when the spawned sub-task id list is empty', () => {
      const task = makeTaskDetail([{ id: 1, provider_call_id: 'pc_1', result_data: { op: 'sub_agent', spawned_sub_task_ids: [] } }])
      const msg: HistoryEntry = makeToolMsg(1, 'pc_1')
      expect(isSubAgentToolResult(task, { kind: 'tool-result', entry: msg })).toBe(false)
    })

    it('returns false for non-tool messages', () => {
      const task = makeTaskDetail([])
      const msg: HistoryEntry = { sequence: 1, role: 'assistant', content: '', tool_call_id: null, tool_name: null }
      expect(isSubAgentToolResult(task, { kind: 'assistant', entry: msg })).toBe(false)
    })

    it('returns false when the row has no tool_call_id', () => {
      const task = makeTaskDetail([{ id: 1, provider_call_id: 'pc_1', result_data: { op: 'sub_agent', spawned_sub_task_ids: [10] } }])
      const msg: HistoryEntry = makeToolMsg(1, null)
      expect(isSubAgentToolResult(task, { kind: 'tool-result', entry: msg })).toBe(false)
    })
  })

  describe('isTodoWriteToolResult', () => {
    function makeTaskDetail(toolCall: { id: number; status: 'EXECUTED' | 'FAILED' | 'REJECTED'; operation: 'write' | 'list' | null } | null) {
      return {
        id: 1,
        agent_id: 1,
        status: 'COMPLETED' as const,
        user_prompt: '',
        final_response: null,
        step_count: 0,
        max_steps: 10,
        error_code: null,
        error_message: null,
        failure_reason: null,
        history: [],
        tool_calls: toolCall
          ? [{
              id: toolCall.id,
              provider_call_id: 'pc_1',
              tool_name: 'todo',
              tool_type: 'todo',
              operation: toolCall.operation,
              operation_description: null,
              status: toolCall.status,
              proposed_arguments: null,
              approved_arguments: null,
              human_description: null,
              result_content: '',
              result_data: null,
              executed_at: null,
              icon: null,
            }]
          : [],
        created_at: '',
        updated_at: '',
      }
    }

    it('returns true for an EXECUTED todo write', () => {
      const task = makeTaskDetail({ id: 1, status: 'EXECUTED', operation: 'write' })
      const msg: HistoryEntry = { sequence: 1, role: 'tool', content: '', tool_call_id: 'pc_1', tool_name: 'todo' }
      expect(isTodoWriteToolResult(task, { kind: 'tool-result', entry: msg })).toBe(true)
    })

    it('returns true for an EXECUTED todo write with null operation (default)', () => {
      const task = makeTaskDetail({ id: 1, status: 'EXECUTED', operation: null })
      const msg: HistoryEntry = { sequence: 1, role: 'tool', content: '', tool_call_id: 'pc_1', tool_name: 'todo' }
      expect(isTodoWriteToolResult(task, { kind: 'tool-result', entry: msg })).toBe(true)
    })

    it('returns false for FAILED todo writes', () => {
      const task = makeTaskDetail({ id: 1, status: 'FAILED', operation: 'write' })
      const msg: HistoryEntry = { sequence: 1, role: 'tool', content: '', tool_call_id: 'pc_1', tool_name: 'todo' }
      expect(isTodoWriteToolResult(task, { kind: 'tool-result', entry: msg })).toBe(false)
    })

    it('returns false for REJECTED todo writes', () => {
      const task = makeTaskDetail({ id: 1, status: 'REJECTED', operation: 'write' })
      const msg: HistoryEntry = { sequence: 1, role: 'tool', content: '', tool_call_id: 'pc_1', tool_name: 'todo' }
      expect(isTodoWriteToolResult(task, { kind: 'tool-result', entry: msg })).toBe(false)
    })

    it('returns false for non-write operations', () => {
      const task = makeTaskDetail({ id: 1, status: 'EXECUTED', operation: 'list' })
      const msg: HistoryEntry = { sequence: 1, role: 'tool', content: '', tool_call_id: 'pc_1', tool_name: 'todo' }
      expect(isTodoWriteToolResult(task, { kind: 'tool-result', entry: msg })).toBe(false)
    })

    it('returns false when tool_name is not todo', () => {
      const task = makeTaskDetail({ id: 1, status: 'EXECUTED', operation: 'write' })
      const msg: HistoryEntry = { sequence: 1, role: 'tool', content: '', tool_call_id: 'pc_1', tool_name: 'web_search' }
      expect(isTodoWriteToolResult(task, { kind: 'tool-result', entry: msg })).toBe(false)
    })

    it('returns false when no matching ToolCall exists', () => {
      const task = makeTaskDetail(null)
      const msg: HistoryEntry = { sequence: 1, role: 'tool', content: '', tool_call_id: 'pc_1', tool_name: 'todo' }
      expect(isTodoWriteToolResult(task, { kind: 'tool-result', entry: msg })).toBe(false)
    })
  })

  describe('formatErrorCode', () => {
    it('lowercases and underscores → spaces', () => {
      expect(formatErrorCode('RATE_LIMIT')).toBe('rate limit')
    })

    it('reads a code with more than one underscore as words', () => {
      // The banner names the error by its code, and a code that carries
      // two underscores is one word too many when only the first is
      // replaced.
      expect(formatErrorCode('USAGE_LIMIT_REACHED')).toBe('usage limit reached')
    })

    it('returns empty string for null/undefined', () => {
      expect(formatErrorCode(null)).toBe('')
      expect(formatErrorCode(undefined)).toBe('')
    })
  })

  describe('makeInFlightMaps', () => {
    it('returns two empty record maps', () => {
      const m = makeInFlightMaps()
      expect(m).toEqual({ perToolApproving: {}, perToolRejecting: {} })
    })
  })

  describe('findToolCallId', () => {
    const pending = [
      { id: 1, provider_call_id: 'pc-1' },
      { id: 2, provider_call_id: 'pc-2' },
    ]

    it('finds the tool call id by provider_call_id', () => {
      expect(findToolCallId(pending, 'pc-2')).toBe(2)
    })

    it('returns undefined for unknown id', () => {
      expect(findToolCallId(pending, 'pc-99')).toBeUndefined()
    })

    it('returns undefined for null pending', () => {
      expect(findToolCallId(null, 'pc-1')).toBeUndefined()
    })
  })
})

describe('parseSystemMarker', () => {
  function systemEntry(content: string | null, role: 'system' | 'user' = 'system') {
    return {
      sequence: 1,
      role,
      content,
      tool_call_id: null,
      tool_name: null,
    } as never
  }

  it('returns null when the entry role is not system', () => {
    expect(parseSystemMarker(systemEntry('{"kind":"abort_marker","at":"2026-08-08T12:00:00Z"}', 'user'))).toBeNull()
  })

  it('returns null when content is null', () => {
    expect(parseSystemMarker(systemEntry(null))).toBeNull()
  })

  it('returns null when content is unparseable JSON', () => {
    expect(parseSystemMarker(systemEntry('not-json'))).toBeNull()
  })

  it('returns null when kind is missing', () => {
    expect(parseSystemMarker(systemEntry('{"at":"2026-08-08T12:00:00Z"}'))).toBeNull()
  })

  it('returns null when kind is not a string', () => {
    expect(parseSystemMarker(systemEntry('{"kind":123,"at":"2026-08-08T12:00:00Z"}'))).toBeNull()
  })

  it('returns null for an unknown kind value (defensive — only abort_marker is implemented)', () => {
    expect(parseSystemMarker(systemEntry('{"kind":"future_marker","at":"2026-08-08T12:00:00Z"}'))).toBeNull()
  })

  it('returns null when an abort_marker is missing the required at field', () => {
    expect(parseSystemMarker(systemEntry('{"kind":"abort_marker"}'))).toBeNull()
  })

  it('returns null when an abort_marker at field is not a string', () => {
    expect(parseSystemMarker(systemEntry('{"kind":"abort_marker","at":42}'))).toBeNull()
  })

  it('returns a parseSystemMarker for a valid abort_marker', () => {
    const parsed = parseSystemMarker(systemEntry('{"kind":"abort_marker","at":"2026-08-08T12:00:00Z"}'))
    expect(parsed).toEqual({ kind: 'abort_marker', at: '2026-08-08T12:00:00Z' })
  })
})

describe('buildChatMessages (abort_marker integration)', () => {
  function historyEntry(overrides: Record<string, unknown> = {}) {
    return {
      sequence: 1,
      role: 'user' as const,
      content: null,
      tool_call_id: null,
      tool_name: null,
      content_blocks: null,
      ...overrides,
    } as never
  }

  it('includes abort_marker rows in the chat as system-marker messages', () => {
    const history = [
      historyEntry({ sequence: 1, role: 'user', content: 'first message' }),
      historyEntry({ sequence: 2, role: 'system', content: JSON.stringify({ kind: 'abort_marker', at: '2026-08-08T12:00:00Z' }) }),
      historyEntry({ sequence: 3, role: 'user', content: 'after abort' }),
    ] as never
    const messages = buildChatMessages(history, null)
    expect(messages.some((m) => m.kind === 'system-marker')).toBe(true)
  })

  it('drops malformed system rows silently (no error, no marker message)', () => {
    const history = [
      historyEntry({ sequence: 1, role: 'user', content: 'first' }),
      historyEntry({ sequence: 2, role: 'system', content: 'malformed-json' }),
    ] as never
    const messages = buildChatMessages(history, null)
    expect(messages.some((m) => m.kind === 'system-marker')).toBe(false)
    // The user row above is preserved.
    expect(messages.some((m) => m.kind === 'user' && m.entry.content === 'first')).toBe(true)
  })
})

/**
 * `buildChatBlocks` splits a flat chat stream into per-turn blocks.
 * Iteration 4 of the compact tool stream surface renders one
 * CompactToolStream pill per block, so the helper's contract directly
 * drives how many pills the chat shows.
 */
describe('buildChatBlocks', () => {
  const baseTask = {
    id: 1,
    agent_id: 1,
    status: 'COMPLETED' as const,
    user_prompt: '',
    final_response: null,
    step_count: 0,
    max_steps: 10,
    error_code: null,
    error_message: null,
    failure_reason: null,
    history: [],
    tool_calls: [] as ToolCall[],
    created_at: '',
    updated_at: '',
  }

  function user(sequence: number, content: string): HistoryEntry {
    return { sequence, role: 'user', content, tool_call_id: null, tool_name: null }
  }
  function assistant(sequence: number, content: string): HistoryEntry {
    return { sequence, role: 'assistant', content, tool_call_id: null, tool_name: null }
  }
  function toolResult(sequence: number, toolCallId: string | null, toolName = 'web_search'): HistoryEntry {
    return { sequence, role: 'tool', content: 'result', tool_call_id: toolCallId, tool_name: toolName }
  }
  function taskWithSubAgent(): typeof baseTask & { tool_calls: ToolCall[] } {
    return {
      ...baseTask,
      tool_calls: [{
        id: 1,
        provider_call_id: 'pc_sub',
        tool_name: 'handover',
        tool_type: 'handover',
        operation: 'sub_agent',
        operation_description: null,
        status: 'EXECUTED',
        proposed_arguments: null,
        approved_arguments: null,
        human_description: null,
        result_content: '',
        result_data: { op: 'sub_agent', spawned_sub_task_ids: [10, 11] },
        executed_at: null,
        icon: null,
      }],
    }
  }

  it('returns [] for empty messages', () => {
    expect(buildChatBlocks([], baseTask)).toEqual([])
  })

  it('opens a single block for a single user message', () => {
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.id).toBe(0)
    expect(blocks[0]?.userMessage?.sequence).toBe(1)
    expect(blocks[0]?.messages).toEqual([])
    expect(blocks[0]?.isSubAgentBlock).toBe(false)
    expect(blocks[0]?.finalResponseEntry).toBeNull()
  })

  it('opens two blocks for two user messages', () => {
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
      { kind: 'assistant' as const, entry: assistant(2, 'first reply') },
      { kind: 'user' as const, entry: user(3, 'continue') },
      { kind: 'assistant' as const, entry: assistant(4, 'second reply') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]?.userMessage?.sequence).toBe(1)
    expect(blocks[0]?.messages.map((m) => m.entry.sequence)).toEqual([2])
    expect(blocks[0]?.finalResponseEntry?.sequence).toBe(2)
    expect(blocks[1]?.userMessage?.sequence).toBe(3)
    expect(blocks[1]?.messages.map((m) => m.entry.sequence)).toEqual([4])
    expect(blocks[1]?.finalResponseEntry?.sequence).toBe(4)
  })

  it('opens a sub-agent block in addition to the user-turn block when a sub-agent call follows', () => {
    const task = taskWithSubAgent()
    const messages = [
      { kind: 'user' as const, entry: user(1, 'do it') },
      { kind: 'assistant' as const, entry: assistant(2, 'spawning') },
      { kind: 'tool-result' as const, entry: toolResult(3, 'pc_sub', 'handover') },
      { kind: 'assistant' as const, entry: assistant(4, 'sub-agent reply') },
    ]
    const blocks = buildChatBlocks(messages, task)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]?.userMessage?.sequence).toBe(1)
    expect(blocks[0]?.messages.map((m) => m.entry.sequence)).toEqual([2])
    expect(blocks[0]?.isSubAgentBlock).toBe(false)
    expect(blocks[1]?.isSubAgentBlock).toBe(true)
    expect(blocks[1]?.userMessage).toBeNull()
    expect(blocks[1]?.messages.map((m) => m.entry.sequence)).toEqual([3, 4])
    expect(blocks[1]?.finalResponseEntry?.sequence).toBe(4)
  })

  it('opens three blocks for user → sub-agent → user', () => {
    const task = taskWithSubAgent()
    const messages = [
      { kind: 'user' as const, entry: user(1, 'first turn') },
      { kind: 'assistant' as const, entry: assistant(2, 'first reply') },
      { kind: 'tool-result' as const, entry: toolResult(3, 'pc_sub', 'handover') },
      { kind: 'assistant' as const, entry: assistant(4, 'sub-agent done') },
      { kind: 'user' as const, entry: user(5, 'second turn') },
      { kind: 'assistant' as const, entry: assistant(6, 'second reply') },
    ]
    const blocks = buildChatBlocks(messages, task)
    expect(blocks).toHaveLength(3)
    expect(blocks[0]?.userMessage?.sequence).toBe(1)
    expect(blocks[0]?.finalResponseEntry?.sequence).toBe(2)
    expect(blocks[1]?.isSubAgentBlock).toBe(true)
    expect(blocks[1]?.userMessage).toBeNull()
    expect(blocks[1]?.finalResponseEntry?.sequence).toBe(4)
    expect(blocks[2]?.userMessage?.sequence).toBe(5)
    expect(blocks[2]?.finalResponseEntry?.sequence).toBe(6)
  })

  it('picks the LAST assistant with non-empty content as the block final response', () => {
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
      { kind: 'assistant' as const, entry: assistant(2, 'first thought') },
      { kind: 'tool-result' as const, entry: toolResult(3, 'pc_3') },
      { kind: 'assistant' as const, entry: assistant(4, 'final answer') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks[0]?.finalResponseEntry?.sequence).toBe(4)
  })

  it('skips empty-content assistant messages when picking the final response', () => {
    const emptyAssistant = {
      sequence: 5,
      role: 'assistant' as const,
      content: null,
      tool_call_id: null,
      tool_name: null,
    } as HistoryEntry
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
      { kind: 'assistant' as const, entry: assistant(2, 'first') },
      { kind: 'tool-result' as const, entry: toolResult(3, 'pc_3') },
      { kind: 'assistant' as const, entry: emptyAssistant },
      { kind: 'assistant' as const, entry: assistant(5, 'real final') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks[0]?.finalResponseEntry?.sequence).toBe(5)
  })

  it('returns null finalResponseEntry when the block has no non-empty assistant message', () => {
    const emptyAssistant = {
      sequence: 2,
      role: 'assistant' as const,
      content: null,
      tool_call_id: null,
      tool_name: null,
    } as HistoryEntry
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
      { kind: 'assistant' as const, entry: emptyAssistant },
      { kind: 'tool-result' as const, entry: toolResult(3, 'pc_3') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks[0]?.finalResponseEntry).toBeNull()
  })

  it('does not pick a tool-call row as the final response', () => {
    // A turn that called a tool is an intermediate step: its text is the
    // preamble to the call, not the answer that ended the block.
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
      { kind: 'assistant' as const, entry: assistant(2, 'first thought') },
      { kind: 'tool-result' as const, entry: toolResult(3, 'pc_3') },
      { kind: 'assistant' as const, entry: { ...assistant(4, 'checking now'), has_tool_calls: true } },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks[0]?.finalResponseEntry?.sequence).toBe(2)
    // The skipped row stays in the block so the list renders it as an
    // intermediate bubble.
    expect(blocks[0]?.messages.map((m) => m.entry.sequence)).toContain(4)
  })

  it('returns null finalResponseEntry when the only content-bearing row called a tool', () => {
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
      { kind: 'assistant' as const, entry: { ...assistant(2, 'checking now'), has_tool_calls: true } },
      { kind: 'tool-result' as const, entry: toolResult(3, 'pc_3') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks[0]?.finalResponseEntry).toBeNull()
  })

  it('still picks a row that explicitly carries no tool calls', () => {
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
      { kind: 'assistant' as const, entry: { ...assistant(2, 'plain answer'), has_tool_calls: false } },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks[0]?.finalResponseEntry?.sequence).toBe(2)
  })

  it('groups pre-user messages into an opening block with userMessage === null', () => {
    const messages = [
      { kind: 'assistant' as const, entry: assistant(1, 'system prelude') },
      { kind: 'user' as const, entry: user(2, 'real question') },
      { kind: 'assistant' as const, entry: assistant(3, 'reply') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]?.userMessage).toBeNull()
    expect(blocks[0]?.messages.map((m) => m.entry.sequence)).toEqual([1])
    expect(blocks[0]?.finalResponseEntry?.sequence).toBe(1)
    expect(blocks[1]?.userMessage?.sequence).toBe(2)
    expect(blocks[1]?.messages.map((m) => m.entry.sequence)).toEqual([3])
  })

  it('does not start a new block on a non-sub-agent tool-result', () => {
    const messages = [
      { kind: 'user' as const, entry: user(1, 'hi') },
      { kind: 'tool-result' as const, entry: toolResult(2, 'pc_2') },
      { kind: 'assistant' as const, entry: assistant(3, 'reply') },
      { kind: 'tool-result' as const, entry: toolResult(4, 'pc_4') },
      { kind: 'assistant' as const, entry: assistant(5, 'final') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.messages.map((m) => m.entry.sequence)).toEqual([2, 3, 4, 5])
    expect(blocks[0]?.finalResponseEntry?.sequence).toBe(5)
  })

  it('assigns sequential ids to blocks starting at 0', () => {
    const messages = [
      { kind: 'user' as const, entry: user(1, 'a') },
      { kind: 'assistant' as const, entry: assistant(2, 'A') },
      { kind: 'user' as const, entry: user(3, 'b') },
      { kind: 'assistant' as const, entry: assistant(4, 'B') },
      { kind: 'user' as const, entry: user(5, 'c') },
      { kind: 'assistant' as const, entry: assistant(6, 'C') },
    ]
    const blocks = buildChatBlocks(messages, baseTask)
    expect(blocks.map((b) => b.id)).toEqual([0, 1, 2])
  })
})

describe('compaction markers in the transcript', () => {
  const user = (sequence: number, content: string): HistoryEntry => ({
    sequence,
    role: 'user',
    content,
    tool_call_id: null,
    tool_name: null,
  })

  const summary = (sequence: number, content: string, range: string): HistoryEntry => ({
    sequence,
    role: 'summary',
    content,
    summarized_sequence_range: range,
    tool_call_id: null,
    tool_name: null,
  })

  it('keeps every turn and marks the compaction where it happened', () => {
    // The summary row was appended where the compaction happened, so the
    // marker belongs between the turn before it and the turn after it.
    const history = [
      user(0, 'Q1'),
      user(1, 'Q2'),
      summary(2, 'Compacted turns.', '0-1'),
      user(3, 'Q3'),
    ]

    const messages = buildChatMessages(history, null)

    expect(messages.map((m) => m.kind)).toEqual(['user', 'user', 'summary', 'user'])
  })

  it('counts the turns the summary stands in for', () => {
    const history = [user(0, 'Q1'), user(1, 'Q2'), summary(2, 'Compacted.', '0-1'), user(3, 'Q3')]

    const messages = buildChatMessages(history, null)

    const marker = messages.find((m) => m.kind === 'summary')
    expect(marker?.kind === 'summary' && marker.count).toBe(2)
  })

  it('marks every compaction, so a conversation can be compacted more than once', () => {
    const history = [
      user(0, 'Q1'),
      user(1, 'Q2'),
      summary(2, 'First compaction.', '0-1'),
      user(3, 'Q3'),
      user(4, 'Q4'),
      summary(5, 'Second compaction.', '0-3'),
      user(6, 'Q5'),
    ]

    const messages = buildChatMessages(history, null)

    const markers = messages.filter((m) => m.kind === 'summary')
    expect(markers).toHaveLength(2)
    // The second compaction stands in for the turns the first one covered
    // plus the one that followed it. The first summary's own row is not a
    // turn, so it is not counted.
    expect(markers[1]?.kind === 'summary' && markers[1]?.count).toBe(3)
  })

  it('counts nothing for a summary whose range does not parse', () => {
    // A range the server cannot read is not a range: it stands in for
    // nothing the chat can name.
    const history = [user(0, 'Q1'), summary(1, 'Malformed.', 'not-a-range'), user(2, 'Q2')]

    const messages = buildChatMessages(history, null)

    const marker = messages.find((m) => m.kind === 'summary')
    expect(marker?.kind === 'summary' && marker.count).toBe(0)
  })

  it('gives a compaction its own block, so the marker stands where it was written', () => {
    const history = [user(0, 'Q1'), summary(1, 'Compacted.', '0-0'), user(2, 'Q2')]

    const messages = buildChatMessages(history, null)
    const blocks = buildChatBlocks(messages, {
      id: 1,
      agent_id: 1,
      status: 'COMPLETED',
      user_prompt: 'hi',
      final_response: null,
      step_count: 0,
      max_steps: 10,
      error_code: null,
      error_message: null,
      failure_reason: null,
      history: [],
      tool_calls: [],
      created_at: '',
      updated_at: '',
    } as TaskDetail)

    // One block for the turn, one for the compaction, one for the turn after.
    expect(blocks).toHaveLength(3)
    expect(blocks[1]?.messages[0]?.kind).toBe('summary')
  })
})
