import type { ToolError } from '../types.js';

export class EscalationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EscalationError';
  }
}

export class UnexpectedStopReasonError extends Error {
  constructor(stopReason: string) {
    super(`Unexpected stop_reason: ${stopReason}`);
    this.name = 'UnexpectedStopReasonError';
  }
}

export function buildToolError(err: unknown): ToolError {
  const code = (err as NodeJS.ErrnoException).code;
  const message = err instanceof Error ? err.message : String(err);

  switch (code) {
    case 'ENOENT':
      return { errorCategory: 'FILE_NOT_FOUND', isRetryable: false, description: `File not found: ${message}` };
    case 'EACCES':
      return { errorCategory: 'PERMISSION_DENIED', isRetryable: true, description: `Permission denied: ${message}` };
    case 'EINVAL':
      return { errorCategory: 'INVALID_PATH', isRetryable: false, description: `Invalid path: ${message}` };
    case 'EISDIR':
      return { errorCategory: 'PATH_IS_DIRECTORY', isRetryable: false, description: `Path is a directory — use list_directory instead: ${message}` };
    default:
      return { errorCategory: 'UNKNOWN', isRetryable: true, description: `Unexpected error: ${message}` };
  }
}
