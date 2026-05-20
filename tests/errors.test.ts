import { describe, it, expect } from 'vitest';
import { EscalationError, UnexpectedStopReasonError, buildToolError } from '../src/agent/errors.js';

describe('EscalationError', () => {
  it('is an instance of Error with correct name', () => {
    const err = new EscalationError('test message');
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('test message');
    expect(err.name).toBe('EscalationError');
  });
});

describe('UnexpectedStopReasonError', () => {
  it('includes stop_reason in message', () => {
    const err = new UnexpectedStopReasonError('max_tokens');
    expect(err.message).toContain('max_tokens');
    expect(err.name).toBe('UnexpectedStopReasonError');
  });
});

describe('buildToolError', () => {
  it('maps ENOENT → FILE_NOT_FOUND, not retryable', () => {
    const err = Object.assign(new Error('not found'), { code: 'ENOENT' });
    const result = buildToolError(err);
    expect(result.errorCategory).toBe('FILE_NOT_FOUND');
    expect(result.isRetryable).toBe(false);
    expect(result.description).toContain('not found');
  });

  it('maps EACCES → PERMISSION_DENIED, retryable', () => {
    const err = Object.assign(new Error('denied'), { code: 'EACCES' });
    const result = buildToolError(err);
    expect(result.errorCategory).toBe('PERMISSION_DENIED');
    expect(result.isRetryable).toBe(true);
  });

  it('maps EISDIR → PATH_IS_DIRECTORY, not retryable', () => {
    const err = Object.assign(new Error('is dir'), { code: 'EISDIR' });
    const result = buildToolError(err);
    expect(result.errorCategory).toBe('PATH_IS_DIRECTORY');
    expect(result.isRetryable).toBe(false);
  });

  it('maps EINVAL → INVALID_PATH, not retryable', () => {
    const err = Object.assign(new Error('invalid'), { code: 'EINVAL' });
    const result = buildToolError(err);
    expect(result.errorCategory).toBe('INVALID_PATH');
    expect(result.isRetryable).toBe(false);
  });

  it('falls back to UNKNOWN, retryable, for unrecognised codes', () => {
    const err = Object.assign(new Error('weird'), { code: 'EWEIRD' });
    const result = buildToolError(err);
    expect(result.errorCategory).toBe('UNKNOWN');
    expect(result.isRetryable).toBe(true);
  });
});
