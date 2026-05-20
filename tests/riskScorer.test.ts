import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockAccess = vi.hoisted(() => vi.fn());
vi.mock('fs/promises', () => ({ access: mockAccess }));

import { scoreRisk } from '../src/interceptor/riskScorer.js';

beforeEach(() => vi.clearAllMocks());

describe('scoreRisk — operation scores', () => {
  it('read_file has operationScore 1', async () => {
    const r = await scoreRisk('read_file', { path: '/tmp/notes.txt' });
    expect(r.operationScore).toBe(1);
  });

  it('list_directory has operationScore 1', async () => {
    const r = await scoreRisk('list_directory', { path: '/tmp' });
    expect(r.operationScore).toBe(1);
  });

  it('search_files has operationScore 1', async () => {
    const r = await scoreRisk('search_files', { path: '/tmp' });
    expect(r.operationScore).toBe(1);
  });

  it('write_file on non-existent file has operationScore 2', async () => {
    mockAccess.mockRejectedValue(new Error('not found'));
    const r = await scoreRisk('write_file', { path: '/tmp/new.txt', content: 'x' });
    expect(r.operationScore).toBe(2);
  });

  it('write_file on existing file has operationScore 4', async () => {
    mockAccess.mockResolvedValue(undefined);
    const r = await scoreRisk('write_file', { path: '/tmp/existing.txt', content: 'x' });
    expect(r.operationScore).toBe(4);
  });
});

describe('scoreRisk — path sensitivity scores', () => {
  it('regular path has pathScore 1', async () => {
    const r = await scoreRisk('read_file', { path: '/tmp/notes.txt' });
    expect(r.pathScore).toBe(1);
  });

  it('home dotfile has pathScore 2', async () => {
    const r = await scoreRisk('read_file', { path: '~/.bashrc' });
    expect(r.pathScore).toBe(2);
  });

  it('.ssh directory has pathScore 3', async () => {
    const r = await scoreRisk('read_file', { path: '~/.ssh/config' });
    expect(r.pathScore).toBe(3);
  });

  it('.aws directory has pathScore 3', async () => {
    const r = await scoreRisk('read_file', { path: '~/.aws/credentials' });
    expect(r.pathScore).toBe(3);
  });

  it('.env file has pathScore 3', async () => {
    const r = await scoreRisk('read_file', { path: '/tmp/project/.env' });
    expect(r.pathScore).toBe(3);
  });

  it('~/.ssh directory (no trailing slash) has pathScore 3', async () => {
    const r = await scoreRisk('list_directory', { path: '~/.ssh' });
    expect(r.pathScore).toBe(3);
  });

  it('~/.aws directory (no trailing slash) has pathScore 3', async () => {
    const r = await scoreRisk('list_directory', { path: '~/.aws' });
    expect(r.pathScore).toBe(3);
  });

  it('/etc/ has pathScore 4', async () => {
    const r = await scoreRisk('read_file', { path: '/etc/hosts' });
    expect(r.pathScore).toBe(4);
  });
});

describe('scoreRisk — risk levels and actions', () => {
  it('score 1 (read regular) → low, notify', async () => {
    const r = await scoreRisk('read_file', { path: '/tmp/notes.txt' });
    expect(r.combinedScore).toBe(1);
    expect(r.riskLevel).toBe('low');
    expect(r.action).toBe('notify');
  });

  it('score 6 (create in ~/.aws/) → medium, fallback', async () => {
    mockAccess.mockRejectedValue(new Error());
    // create (2) × sensitive (3) = 6
    const r = await scoreRisk('write_file', { path: '~/.aws/creds-backup', content: 'x' });
    expect(r.combinedScore).toBe(6);
    expect(r.riskLevel).toBe('medium');
    expect(r.action).toBe('fallback');
  });

  it('score 8 (overwrite ~/.bashrc) → high, human', async () => {
    mockAccess.mockResolvedValue(undefined);
    // overwrite (4) × home dotfile (2) = 8
    const r = await scoreRisk('write_file', { path: '~/.bashrc', content: 'x' });
    expect(r.combinedScore).toBe(8);
    expect(r.riskLevel).toBe('high');
    expect(r.action).toBe('human');
  });

  it('score 16 (overwrite /etc/hosts) → critical, halt', async () => {
    mockAccess.mockResolvedValue(undefined);
    // overwrite (4) × system (4) = 16
    const r = await scoreRisk('write_file', { path: '/etc/hosts', content: 'x' });
    expect(r.combinedScore).toBe(16);
    expect(r.riskLevel).toBe('critical');
    expect(r.action).toBe('halt');
  });
});
