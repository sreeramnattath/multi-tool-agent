import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockAppendFile = vi.hoisted(() => vi.fn());
const mockCreate = vi.hoisted(() => vi.fn());

vi.mock('fs/promises', () => ({ appendFile: mockAppendFile }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: vi.fn().mockImplementation(() => ({
    messages: { create: mockCreate },
  })),
}));

import { writeCriticalLog, invokeFallbackAgent } from '../src/interceptor/escalation.js';
import type { InterceptorResult } from '../src/types.js';

const scored: InterceptorResult = {
  riskLevel: 'critical',
  action: 'halt',
  operationScore: 4,
  pathScore: 4,
  combinedScore: 16,
};

beforeEach(() => vi.clearAllMocks());

describe('writeCriticalLog', () => {
  it('appends a JSON record to escalation.log', async () => {
    mockAppendFile.mockResolvedValue(undefined);
    await writeCriticalLog('write_file', '/etc/hosts', scored);
    expect(mockAppendFile).toHaveBeenCalledOnce();
    const [filePath, data] = mockAppendFile.mock.calls[0] as [string, string];
    expect(filePath).toBe('escalation.log');
    const record = JSON.parse(data.trim());
    expect(record.tool).toBe('write_file');
    expect(record.path).toBe('/etc/hosts');
    expect(record.combinedScore).toBe(16);
    expect(record.timestamp).toBeDefined();
  });
});

describe('invokeFallbackAgent', () => {
  it('calls Claude with max_tokens 512 and read-only tools', async () => {
    mockCreate.mockResolvedValue({
      content: [{ type: 'text', text: 'I can only read files.' }],
    });
    const result = await invokeFallbackAgent('write_file', '/tmp/test.txt', scored);
    expect(result).toBe('I can only read files.');
    const callArgs = mockCreate.mock.calls[0][0] as Record<string, unknown>;
    expect(callArgs.max_tokens).toBe(512);
    const tools = callArgs.tools as { name: string }[];
    expect(tools.every((t) => t.name !== 'write_file')).toBe(true);
  });

  it('returns fallback message when response has no text block', async () => {
    mockCreate.mockResolvedValue({ content: [] });
    const result = await invokeFallbackAgent('write_file', '/tmp/test.txt', scored);
    expect(result).toContain('no text response');
  });
});
