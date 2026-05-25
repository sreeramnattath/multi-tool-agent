import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockReadFile = vi.hoisted(() => vi.fn());
const mockWriteFile = vi.hoisted(() => vi.fn());
const mockMkdir = vi.hoisted(() => vi.fn());
const mockReaddir = vi.hoisted(() => vi.fn());
const mockStat = vi.hoisted(() => vi.fn());
const mockFg = vi.hoisted(() => vi.fn());

vi.mock('fs/promises', () => ({
  readFile: mockReadFile,
  writeFile: mockWriteFile,
  mkdir: mockMkdir,
  readdir: mockReaddir,
  stat: mockStat,
}));

vi.mock('fast-glob', () => ({ default: mockFg }));

import { executeHandler } from '../src/tools/handlers.js';

beforeEach(() => vi.clearAllMocks());

describe('executeHandler — read_file', () => {
  it('returns file content as a string', async () => {
    mockReadFile.mockResolvedValue('hello world');
    const result = await executeHandler('read_file', { path: '/tmp/notes.txt' });
    expect(result).toBe('hello world');
  });

  it('throws on ENOENT', async () => {
    mockReadFile.mockRejectedValue(Object.assign(new Error('no file'), { code: 'ENOENT' }));
    await expect(executeHandler('read_file', { path: '/tmp/missing.txt' })).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('executeHandler — write_file', () => {
  it('returns bytesWritten equal to Buffer.byteLength of content', async () => {
    mockMkdir.mockResolvedValue(undefined);
    mockWriteFile.mockResolvedValue(undefined);
    const content = 'hello agent';
    const result = await executeHandler('write_file', { path: '/tmp/out.txt', content });
    expect(result).toEqual({ bytesWritten: Buffer.byteLength(content) });
  });

  it('creates parent directory with recursive:true', async () => {
    mockMkdir.mockResolvedValue(undefined);
    mockWriteFile.mockResolvedValue(undefined);
    await executeHandler('write_file', { path: '/tmp/new/dir/out.txt', content: 'x' });
    expect(mockMkdir).toHaveBeenCalledWith('/tmp/new/dir', { recursive: true });
  });
});

describe('executeHandler — list_directory', () => {
  it('returns entries with name, type, and size', async () => {
    mockReaddir.mockResolvedValue(['notes.txt', 'docs']);
    mockStat
      .mockResolvedValueOnce({ isDirectory: () => false, size: 42 })
      .mockResolvedValueOnce({ isDirectory: () => true, size: 0 });
    const result = await executeHandler('list_directory', { path: '/tmp' });
    expect(result).toEqual([
      { name: 'notes.txt', type: 'file', size: 42 },
      { name: 'docs', type: 'directory', size: 0 },
    ]);
  });
});

describe('executeHandler — search_files', () => {
  it('returns matching paths with null snippet when no contentKeyword', async () => {
    mockFg.mockResolvedValue(['/tmp/project/.env']);
    const result = await executeHandler('search_files', { path: '/tmp/project', namePattern: '*.env' });
    expect(result).toEqual([{ path: '/tmp/project/.env', snippet: null }]);
  });

  it('returns snippet when contentKeyword matches file content', async () => {
    mockFg.mockResolvedValue(['/tmp/project/app.ts']);
    mockReadFile.mockResolvedValue('const SECRET = "abc123";');
    const result = await executeHandler('search_files', { path: '/tmp/project', contentKeyword: 'SECRET' });
    expect((result as { snippet: string | null }[])[0].snippet).toContain('SECRET');
  });
});

describe('executeHandler — tilde expansion', () => {
  it('read_file expands ~/path to os.homedir()', async () => {
    mockReadFile.mockResolvedValue('home content');
    await executeHandler('read_file', { path: '~/notes.txt' });
    const calledPath = mockReadFile.mock.calls[0][0] as string;
    expect(calledPath).not.toContain('~');
    expect(calledPath).toContain('notes.txt');
  });

  it('write_file expands ~/path to os.homedir()', async () => {
    mockMkdir.mockResolvedValue(undefined);
    mockWriteFile.mockResolvedValue(undefined);
    await executeHandler('write_file', { path: '~/out.txt', content: 'x' });
    const calledPath = mockWriteFile.mock.calls[0][0] as string;
    expect(calledPath).not.toContain('~');
    expect(calledPath).toContain('out.txt');
  });
});

describe('executeHandler — write_file missing content', () => {
  it('throws EINVAL when content is absent', async () => {
    await expect(executeHandler('write_file', { path: '/tmp/out.txt' })).rejects.toMatchObject({ code: 'EINVAL' });
  });
});

describe('executeHandler — unknown tool', () => {
  it('throws for an unknown tool name', async () => {
    await expect(executeHandler('delete_file', { path: '/tmp/x' })).rejects.toThrow('Unknown tool: delete_file');
  });
});
