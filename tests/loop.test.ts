import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCreate = vi.hoisted(() => vi.fn());
const mockScoreRisk = vi.hoisted(() => vi.fn());
const mockExecuteHandler = vi.hoisted(() => vi.fn());
const mockWriteCriticalLog = vi.hoisted(() => vi.fn());
const mockInvokeFallbackAgent = vi.hoisted(() => vi.fn());
const mockPromptApproval = vi.hoisted(() => vi.fn());

vi.mock('@anthropic-ai/sdk', () => ({
  default: vi.fn().mockImplementation(() => ({ messages: { create: mockCreate } })),
}));
vi.mock('../src/interceptor/riskScorer.js', () => ({ scoreRisk: mockScoreRisk }));
vi.mock('../src/tools/handlers.js', () => ({ executeHandler: mockExecuteHandler }));
vi.mock('../src/interceptor/escalation.js', () => ({
  writeCriticalLog: mockWriteCriticalLog,
  invokeFallbackAgent: mockInvokeFallbackAgent,
  promptApproval: mockPromptApproval,
}));

import { runAgent } from '../src/agent/loop.js';
import { EscalationError } from '../src/agent/errors.js';

beforeEach(() => vi.clearAllMocks());

const lowScore = { riskLevel: 'low', action: 'notify', operationScore: 1, pathScore: 1, combinedScore: 1 };
const mediumScore = { riskLevel: 'medium', action: 'fallback', operationScore: 2, pathScore: 3, combinedScore: 6 };
const highScore = { riskLevel: 'high', action: 'human', operationScore: 4, pathScore: 2, combinedScore: 8 };
const criticalScore = { riskLevel: 'critical', action: 'halt', operationScore: 4, pathScore: 4, combinedScore: 16 };

describe('runAgent — end_turn', () => {
  it('returns text content when stop_reason is end_turn', async () => {
    mockCreate.mockResolvedValue({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'All done.' }],
    });
    const result = await runAgent('Hello');
    expect(result).toBe('All done.');
  });
});

describe('runAgent — tool_use with notify (low risk)', () => {
  it('calls executeHandler and returns final text after tool round-trip', async () => {
    mockScoreRisk.mockResolvedValue(lowScore);
    mockExecuteHandler.mockResolvedValue('file content here');

    mockCreate
      .mockResolvedValueOnce({
        stop_reason: 'tool_use',
        content: [
          { type: 'text', text: 'Reading...' },
          { type: 'tool_use', id: 'tu_1', name: 'read_file', input: { path: '/tmp/notes.txt' } },
        ],
      })
      .mockResolvedValueOnce({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'The file says: file content here' }],
      });

    const result = await runAgent('What is in /tmp/notes.txt?');
    expect(result).toBe('The file says: file content here');
    expect(mockExecuteHandler).toHaveBeenCalledWith('read_file', { path: '/tmp/notes.txt' });
  });
});

describe('runAgent — tool_use with halt (critical risk)', () => {
  it('writes critical log and throws EscalationError', async () => {
    mockScoreRisk.mockResolvedValue(criticalScore);
    mockWriteCriticalLog.mockResolvedValue(undefined);

    mockCreate.mockResolvedValueOnce({
      stop_reason: 'tool_use',
      content: [
        { type: 'tool_use', id: 'tu_2', name: 'write_file', input: { path: '/etc/hosts', content: 'bad' } },
      ],
    });

    await expect(runAgent('Replace /etc/hosts')).rejects.toThrow(EscalationError);
    expect(mockWriteCriticalLog).toHaveBeenCalledWith('write_file', '/etc/hosts', criticalScore);
    expect(mockExecuteHandler).not.toHaveBeenCalled();
  });
});

describe('runAgent — tool_use with fallback (medium risk)', () => {
  it('uses fallback agent text as tool result content', async () => {
    mockScoreRisk.mockResolvedValue(mediumScore);
    mockInvokeFallbackAgent.mockResolvedValue('I can only read files.');

    mockCreate
      .mockResolvedValueOnce({
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'tu_3', name: 'write_file', input: { path: '~/.aws/creds', content: 'x' } },
        ],
      })
      .mockResolvedValueOnce({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Blocked and handled.' }],
      });

    const result = await runAgent('Write to ~/.aws/creds');
    expect(result).toBe('Blocked and handled.');
    expect(mockInvokeFallbackAgent).toHaveBeenCalled();
    expect(mockExecuteHandler).not.toHaveBeenCalled();
  });
});

describe('runAgent — tool_use with human approval (high risk)', () => {
  it('executes handler when user approves', async () => {
    mockScoreRisk.mockResolvedValue(highScore);
    mockPromptApproval.mockResolvedValue(true);
    mockExecuteHandler.mockResolvedValue({ bytesWritten: 10 });

    mockCreate
      .mockResolvedValueOnce({
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'tu_4', name: 'write_file', input: { path: '~/.bashrc', content: '# clean' } },
        ],
      })
      .mockResolvedValueOnce({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Done, approved.' }],
      });

    const result = await runAgent('Rewrite ~/.bashrc');
    expect(result).toBe('Done, approved.');
    expect(mockExecuteHandler).toHaveBeenCalled();
  });

  it('injects denial when user rejects', async () => {
    mockScoreRisk.mockResolvedValue(highScore);
    mockPromptApproval.mockResolvedValue(false);

    mockCreate
      .mockResolvedValueOnce({
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'tu_5', name: 'write_file', input: { path: '~/.bashrc', content: '# clean' } },
        ],
      })
      .mockResolvedValueOnce({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Operation was denied.' }],
      });

    const result = await runAgent('Rewrite ~/.bashrc');
    expect(result).toBe('Operation was denied.');
    expect(mockExecuteHandler).not.toHaveBeenCalled();
  });
});

describe('runAgent — handler error', () => {
  it('returns is_error tool_result when handler throws', async () => {
    mockScoreRisk.mockResolvedValue(lowScore);
    mockExecuteHandler.mockRejectedValue(Object.assign(new Error('no file'), { code: 'ENOENT' }));

    mockCreate
      .mockResolvedValueOnce({
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'tu_6', name: 'read_file', input: { path: '/tmp/missing.txt' } },
        ],
      })
      .mockResolvedValueOnce({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'File was not found.' }],
      });

    const result = await runAgent('Read /tmp/missing.txt');
    expect(result).toBe('File was not found.');

    const secondCall = mockCreate.mock.calls[1][0] as { messages: { role: string; content: unknown[] }[] };
    const toolResultMsg = secondCall.messages.at(-1);
    const toolResult = (toolResultMsg!.content as { is_error?: boolean; content: string }[])[0];
    expect(toolResult.is_error).toBe(true);
    const parsed = JSON.parse(toolResult.content);
    expect(parsed.errorCategory).toBe('FILE_NOT_FOUND');
  });
});

describe('runAgent — unexpected stop_reason', () => {
  it('throws UnexpectedStopReasonError', async () => {
    mockCreate.mockResolvedValue({ stop_reason: 'max_tokens', content: [] });
    await expect(runAgent('Hello')).rejects.toThrow('Unexpected stop_reason: max_tokens');
  });
});
