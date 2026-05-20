# Multi-Tool Agent with Escalation Logic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a TypeScript agent loop with 4 MCP-style file system tools, structured error handling, a combined-score risk interceptor, and four-tier escalation logic (notify / fallback / human-in-the-loop / halt).

**Architecture:** The agent loop drives conversation via the Anthropic SDK, routing every `tool_use` response through a risk scorer before executing any file system handler. The interceptor returns a risk level and action; the loop dispatches to one of four escalation paths and returns structured `tool_result` blocks back to Claude. The fallback agent is a second restricted Claude call with read-only tools.

**Tech Stack:** TypeScript 5, `@anthropic-ai/sdk`, `fast-glob`, `dotenv`, `tsx` (dev runner), `vitest` (tests)

---

## File Map

| File | Responsibility |
|---|---|
| `src/types.ts` | Shared interfaces: `ToolError`, `RiskLevel`, `EscalationAction`, `InterceptorResult`, `CriticalEscalationRecord`, `AnthropicToolInput` |
| `src/agent/errors.ts` | `EscalationError`, `UnexpectedStopReasonError`, `buildToolError` |
| `src/tools/definitions.ts` | 4 MCP-style `Anthropic.Tool` schemas |
| `src/tools/handlers.ts` | `executeHandler`: file system dispatch + raw error throwing |
| `src/interceptor/riskScorer.ts` | `scoreRisk`: pure async function → `InterceptorResult` |
| `src/interceptor/escalation.ts` | `writeCriticalLog`, `promptApproval`, `invokeFallbackAgent` |
| `src/agent/loop.ts` | `runAgent`: drives conversation, catches handler errors, dispatches escalation |
| `src/main.ts` | Entry point: 5 test scenarios + bonus multi-aspect request |

---

## Task 1: Project scaffolding

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `.env.example`
- Create: `.gitignore`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "multi-tool-agent",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "tsx src/main.ts",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "^0.39.0",
    "dotenv": "^16.4.5",
    "fast-glob": "^3.3.2"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0",
    "vitest": "^3.0.0"
  }
}
```

- [ ] **Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src", "tests"]
}
```

- [ ] **Step 3: Create vitest.config.ts**

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
  },
});
```

- [ ] **Step 4: Create .env.example and .gitignore**

`.env.example`:
```
ANTHROPIC_API_KEY=sk-ant-...
```

`.gitignore` (append to existing):
```
node_modules/
dist/
.env
escalation.log
```

- [ ] **Step 5: Install dependencies**

```bash
npm install
```

Expected: `node_modules/` created, no errors.

- [ ] **Step 6: Commit**

```bash
git add package.json tsconfig.json vitest.config.ts .env.example .gitignore
git commit -m "chore: project scaffolding"
```

---

## Task 2: Shared types

**Files:**
- Create: `src/types.ts`

- [ ] **Step 1: Create src/types.ts**

```typescript
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type EscalationAction = 'notify' | 'fallback' | 'human' | 'halt';

export interface ToolError {
  errorCategory:
    | 'FILE_NOT_FOUND'
    | 'PERMISSION_DENIED'
    | 'INVALID_PATH'
    | 'PATH_IS_DIRECTORY'
    | 'UNKNOWN';
  isRetryable: boolean;
  description: string;
}

export interface InterceptorResult {
  riskLevel: RiskLevel;
  action: EscalationAction;
  operationScore: number;
  pathScore: number;
  combinedScore: number;
}

export interface CriticalEscalationRecord {
  timestamp: string;
  tool: string;
  path: string;
  operationScore: number;
  pathScore: number;
  combinedScore: number;
  reason: string;
}

export interface AnthropicToolInput {
  path: string;
  content?: string;
  namePattern?: string;
  contentKeyword?: string;
}
```

- [ ] **Step 2: Verify types compile**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/types.ts
git commit -m "feat: add shared types"
```

---

## Task 3: Agent errors

**Files:**
- Create: `src/agent/errors.ts`
- Create: `tests/errors.test.ts`

- [ ] **Step 1: Write the failing test**

`tests/errors.test.ts`:
```typescript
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/errors.test.ts
```

Expected: FAIL — `Cannot find module '../src/agent/errors.js'`

- [ ] **Step 3: Implement src/agent/errors.ts**

```typescript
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
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- tests/errors.test.ts
```

Expected: PASS — 5 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/agent/errors.ts tests/errors.test.ts
git commit -m "feat: add EscalationError, UnexpectedStopReasonError, buildToolError"
```

---

## Task 4: Tool definitions

**Files:**
- Create: `src/tools/definitions.ts`
- Create: `tests/definitions.test.ts`

- [ ] **Step 1: Write the failing test**

`tests/definitions.test.ts`:
```typescript
import { describe, it, expect } from 'vitest';
import { toolDefinitions } from '../src/tools/definitions.js';

describe('toolDefinitions', () => {
  it('exports exactly 4 tools', () => {
    expect(toolDefinitions).toHaveLength(4);
  });

  it('each tool has name, description, and input_schema', () => {
    for (const tool of toolDefinitions) {
      expect(tool).toHaveProperty('name');
      expect(tool).toHaveProperty('description');
      expect(tool).toHaveProperty('input_schema');
    }
  });

  it('tool names are the expected set', () => {
    const names = toolDefinitions.map((t) => t.name);
    expect(names).toContain('read_file');
    expect(names).toContain('write_file');
    expect(names).toContain('list_directory');
    expect(names).toContain('search_files');
  });

  it('write_file requires both path and content', () => {
    const write = toolDefinitions.find((t) => t.name === 'write_file')!;
    expect(write.input_schema.required).toContain('path');
    expect(write.input_schema.required).toContain('content');
  });

  it('search_files has optional namePattern and contentKeyword', () => {
    const search = toolDefinitions.find((t) => t.name === 'search_files')!;
    expect(search.input_schema.properties).toHaveProperty('namePattern');
    expect(search.input_schema.properties).toHaveProperty('contentKeyword');
    expect(search.input_schema.required).not.toContain('namePattern');
    expect(search.input_schema.required).not.toContain('contentKeyword');
  });

  it('list_directory description distinguishes it from search_files', () => {
    const list = toolDefinitions.find((t) => t.name === 'list_directory')!;
    const search = toolDefinitions.find((t) => t.name === 'search_files')!;
    expect(list.description.toLowerCase()).toContain('browse');
    expect(search.description.toLowerCase()).toContain('find');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/definitions.test.ts
```

Expected: FAIL — `Cannot find module '../src/tools/definitions.js'`

- [ ] **Step 3: Implement src/tools/definitions.ts**

```typescript
import type Anthropic from '@anthropic-ai/sdk';

export const toolDefinitions: Anthropic.Tool[] = [
  {
    name: 'read_file',
    description:
      'Reads the full UTF-8 content of a file at the given path. Use when you need to see what a file contains. ' +
      'Returns the text content as a string. Errors if the file does not exist, is a directory, or is not readable. ' +
      'Does not recurse or list. Do not use on directories — use list_directory for that.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or relative path to the file.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description:
      'Writes (or overwrites) a file at the given path with the provided string content. ' +
      'Creates the file if it does not exist. Creates missing parent directories automatically. ' +
      'Returns the number of bytes written. Higher risk than read operations — prefer read_file when you only need to inspect. ' +
      'Do not use this to list or search files.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or relative path to write to.' },
        content: { type: 'string', description: 'Full string content to write into the file.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'list_directory',
    description:
      'Lists the immediate entries of a directory: file names, entry types (file or directory), and sizes in bytes. ' +
      'Use when you want to browse or explore what exists in a folder — no filtering, no searching. ' +
      'Returns all entries. Does not recurse. ' +
      'Choose this when the user wants to see a folder\'s contents without a specific target. ' +
      'If you need to find files matching a pattern or containing text, use search_files instead.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or relative path to the directory.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'search_files',
    description:
      'Searches within a directory (recursively) for files whose name matches a glob pattern or whose content contains a keyword. ' +
      'Returns matching file paths with a short context snippet for content matches. ' +
      'Use when you need to find something specific — a filename pattern, an extension, or a string inside files. ' +
      'More targeted than list_directory. Choose this when the user says "find", "search", or names a pattern like "*.env". ' +
      'If the user just wants to browse a folder without filtering, use list_directory instead.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Root directory to search from.' },
        namePattern: {
          type: 'string',
          description: 'Glob pattern to match file names, e.g. "*.env", "**/*.ts". Optional.',
        },
        contentKeyword: {
          type: 'string',
          description: 'Text string to search for inside file contents. Optional.',
        },
      },
      required: ['path'],
    },
  },
];
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- tests/definitions.test.ts
```

Expected: PASS — 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/tools/definitions.ts tests/definitions.test.ts
git commit -m "feat: add 4 MCP-style tool definitions"
```

---

## Task 5: Tool handlers

**Files:**
- Create: `src/tools/handlers.ts`
- Create: `tests/handlers.test.ts`

- [ ] **Step 1: Write the failing test**

`tests/handlers.test.ts`:
```typescript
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

describe('executeHandler — unknown tool', () => {
  it('throws for an unknown tool name', async () => {
    await expect(executeHandler('delete_file', { path: '/tmp/x' })).rejects.toThrow('Unknown tool: delete_file');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/handlers.test.ts
```

Expected: FAIL — `Cannot find module '../src/tools/handlers.js'`

- [ ] **Step 3: Implement src/tools/handlers.ts**

```typescript
import { readFile, writeFile, mkdir, readdir, stat } from 'fs/promises';
import path from 'path';
import os from 'os';
import fg from 'fast-glob';
import type { AnthropicToolInput } from '../types.js';

function resolvePath(p: string): string {
  return path.resolve(p.replace(/^~/, os.homedir()));
}

async function handleReadFile(input: AnthropicToolInput): Promise<string> {
  return readFile(resolvePath(input.path), 'utf-8');
}

async function handleWriteFile(input: AnthropicToolInput): Promise<{ bytesWritten: number }> {
  const resolved = resolvePath(input.path);
  await mkdir(path.dirname(resolved), { recursive: true });
  await writeFile(resolved, input.content ?? '');
  return { bytesWritten: Buffer.byteLength(input.content ?? '') };
}

async function handleListDirectory(
  input: AnthropicToolInput,
): Promise<{ name: string; type: 'file' | 'directory'; size: number }[]> {
  const resolved = resolvePath(input.path);
  const entries = await readdir(resolved);
  return Promise.all(
    entries.map(async (name) => {
      const s = await stat(path.join(resolved, name));
      return { name, type: (s.isDirectory() ? 'directory' : 'file') as 'file' | 'directory', size: s.size };
    }),
  );
}

async function handleSearchFiles(
  input: AnthropicToolInput,
): Promise<{ path: string; snippet: string | null }[]> {
  const resolved = resolvePath(input.path);
  const pattern = input.namePattern
    ? `${resolved}/**/${input.namePattern}`
    : `${resolved}/**/*`;

  const matches = await fg(pattern, { dot: true, onlyFiles: true });

  if (!input.contentKeyword) {
    return matches.map((p) => ({ path: p, snippet: null }));
  }

  const results: { path: string; snippet: string | null }[] = [];
  for (const filePath of matches) {
    try {
      const content = await readFile(filePath, 'utf-8');
      const idx = content.indexOf(input.contentKeyword);
      if (idx !== -1) {
        const start = Math.max(0, idx - 40);
        const end = Math.min(content.length, idx + input.contentKeyword.length + 40);
        results.push({ path: filePath, snippet: `...${content.slice(start, end)}...` });
      }
    } catch {
      // skip unreadable files silently
    }
  }
  return results;
}

export async function executeHandler(toolName: string, input: AnthropicToolInput): Promise<unknown> {
  switch (toolName) {
    case 'read_file': return handleReadFile(input);
    case 'write_file': return handleWriteFile(input);
    case 'list_directory': return handleListDirectory(input);
    case 'search_files': return handleSearchFiles(input);
    default: throw new Error(`Unknown tool: ${toolName}`);
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- tests/handlers.test.ts
```

Expected: PASS — 7 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/tools/handlers.ts tests/handlers.test.ts
git commit -m "feat: implement file system tool handlers"
```

---

## Task 6: Risk scorer

**Files:**
- Create: `src/interceptor/riskScorer.ts`
- Create: `tests/riskScorer.test.ts`

- [ ] **Step 1: Write the failing test**

`tests/riskScorer.test.ts`:
```typescript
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/riskScorer.test.ts
```

Expected: FAIL — `Cannot find module '../src/interceptor/riskScorer.js'`

- [ ] **Step 3: Implement src/interceptor/riskScorer.ts**

```typescript
import { access } from 'fs/promises';
import path from 'path';
import os from 'os';
import type { AnthropicToolInput, EscalationAction, InterceptorResult, RiskLevel } from '../types.js';

function resolvePath(p: string): string {
  return path.resolve(p.replace(/^~/, os.homedir()));
}

function getPathScore(filePath: string): number {
  const resolved = resolvePath(filePath);
  const home = os.homedir();

  if (
    /^\/etc\/|^\/usr\/|^\/bin\/|^\/sbin\/|^\/boot\//.test(resolved) ||
    /^[A-Z]:\\Windows\\/i.test(resolved)
  ) {
    return 4;
  }

  if (/[/\\]\.(ssh|aws|gnupg)[/\\]/.test(resolved) || /\.env$/.test(resolved)) {
    return 3;
  }

  if (resolved.startsWith(home)) {
    const rel = path.relative(home, resolved);
    const parts = rel.split(path.sep);
    if (parts.length === 1 && parts[0].startsWith('.')) {
      return 2;
    }
  }

  return 1;
}

async function getOperationScore(toolName: string, filePath: string): Promise<number> {
  if (toolName !== 'write_file') return 1;
  try {
    await access(resolvePath(filePath));
    return 4; // file exists — overwrite
  } catch {
    return 2; // file absent — create
  }
}

function toRiskLevel(score: number): RiskLevel {
  if (score <= 3) return 'low';
  if (score <= 6) return 'medium';
  if (score <= 9) return 'high';
  return 'critical';
}

function toAction(level: RiskLevel): EscalationAction {
  const map: Record<RiskLevel, EscalationAction> = {
    low: 'notify',
    medium: 'fallback',
    high: 'human',
    critical: 'halt',
  };
  return map[level];
}

export async function scoreRisk(
  toolName: string,
  input: AnthropicToolInput,
): Promise<InterceptorResult> {
  const operationScore = await getOperationScore(toolName, input.path);
  const pathScore = getPathScore(input.path);
  const combinedScore = operationScore * pathScore;
  const riskLevel = toRiskLevel(combinedScore);
  return { riskLevel, action: toAction(riskLevel), operationScore, pathScore, combinedScore };
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- tests/riskScorer.test.ts
```

Expected: PASS — 12 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/interceptor/riskScorer.ts tests/riskScorer.test.ts
git commit -m "feat: implement combined-score risk scorer"
```

---

## Task 7: Escalation handlers

**Files:**
- Create: `src/interceptor/escalation.ts`
- Create: `tests/escalation.test.ts`

- [ ] **Step 1: Write the failing test**

`tests/escalation.test.ts`:
```typescript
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/escalation.test.ts
```

Expected: FAIL — `Cannot find module '../src/interceptor/escalation.js'`

- [ ] **Step 3: Implement src/interceptor/escalation.ts**

```typescript
import { appendFile } from 'fs/promises';
import readline from 'readline';
import Anthropic from '@anthropic-ai/sdk';
import { toolDefinitions } from '../tools/definitions.js';
import type { CriticalEscalationRecord, InterceptorResult } from '../types.js';

export async function writeCriticalLog(
  tool: string,
  filePath: string,
  scored: InterceptorResult,
): Promise<void> {
  const record: CriticalEscalationRecord = {
    timestamp: new Date().toISOString(),
    tool,
    path: filePath,
    operationScore: scored.operationScore,
    pathScore: scored.pathScore,
    combinedScore: scored.combinedScore,
    reason: `${tool} on "${filePath}" exceeded critical threshold (score ${scored.combinedScore})`,
  };
  await appendFile('escalation.log', JSON.stringify(record) + '\n');
}

export function promptApproval(
  tool: string,
  filePath: string,
  scored: InterceptorResult,
): Promise<boolean> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(
      `\n[ESCALATION HIGH] ${tool} → ${filePath} (score: ${scored.combinedScore})\nApprove this operation? (y/n): `,
      (answer) => {
        rl.close();
        resolve(answer.trim().toLowerCase() === 'y');
      },
    );
  });
}

export async function invokeFallbackAgent(
  tool: string,
  filePath: string,
  scored: InterceptorResult,
): Promise<string> {
  const client = new Anthropic();
  const readOnlyTools = toolDefinitions.filter((t) => t.name !== 'write_file');

  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 512,
    system:
      'You are a restricted agent. You may only perform read operations, not write operations. ' +
      'Explain what read-only alternatives you can offer instead of the blocked write.',
    tools: readOnlyTools,
    messages: [
      {
        role: 'user',
        content:
          `The operation ${tool} on path "${filePath}" was blocked (risk score: ${scored.combinedScore}). ` +
          `What read-only alternatives can you offer?`,
      },
    ],
  });

  const text = response.content.find((b) => b.type === 'text') as
    | Anthropic.TextBlock
    | undefined;
  return text?.text ?? '[Fallback agent returned no text response]';
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- tests/escalation.test.ts
```

Expected: PASS — 3 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/interceptor/escalation.ts tests/escalation.test.ts
git commit -m "feat: implement escalation handlers (critical log, approval prompt, fallback agent)"
```

---

## Task 8: Agent loop

**Files:**
- Create: `src/agent/loop.ts`
- Create: `tests/loop.test.ts`

- [ ] **Step 1: Write the failing test**

`tests/loop.test.ts`:
```typescript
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- tests/loop.test.ts
```

Expected: FAIL — `Cannot find module '../src/agent/loop.js'`

- [ ] **Step 3: Implement src/agent/loop.ts**

```typescript
import Anthropic from '@anthropic-ai/sdk';
import { toolDefinitions } from '../tools/definitions.js';
import { executeHandler } from '../tools/handlers.js';
import { scoreRisk } from '../interceptor/riskScorer.js';
import { writeCriticalLog, promptApproval, invokeFallbackAgent } from '../interceptor/escalation.js';
import { buildToolError, EscalationError, UnexpectedStopReasonError } from './errors.js';
import type { AnthropicToolInput } from '../types.js';

const client = new Anthropic();

export async function runAgent(userMessage: string): Promise<string> {
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: userMessage }];

  while (true) {
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      tools: toolDefinitions,
      messages,
    });

    if (response.stop_reason === 'end_turn') {
      const textBlock = response.content.find((b) => b.type === 'text') as
        | Anthropic.TextBlock
        | undefined;
      return textBlock?.text ?? '';
    }

    if (response.stop_reason !== 'tool_use') {
      throw new UnexpectedStopReasonError(response.stop_reason ?? 'undefined');
    }

    const toolUseBlocks = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
    );

    const toolResults: Anthropic.ToolResultBlockParam[] = [];

    for (const toolUse of toolUseBlocks) {
      const input = toolUse.input as AnthropicToolInput;
      const scored = await scoreRisk(toolUse.name, input);

      if (scored.action === 'halt') {
        await writeCriticalLog(toolUse.name, input.path, scored);
        throw new EscalationError(
          `Critical escalation: ${toolUse.name} on "${input.path}" (score: ${scored.combinedScore})`,
        );
      }

      let content: string;

      try {
        if (scored.action === 'fallback') {
          const fallbackText = await invokeFallbackAgent(toolUse.name, input.path, scored);
          content = JSON.stringify({
            fallbackResponse: fallbackText,
            _escalation: { level: 'medium', message: 'Write blocked — fallback agent responded.' },
          });
        } else if (scored.action === 'human') {
          const approved = await promptApproval(toolUse.name, input.path, scored);
          if (approved) {
            const result = await executeHandler(toolUse.name, input);
            content = JSON.stringify({ result, _escalation: { level: 'high', message: 'Approved by user.' } });
          } else {
            content = JSON.stringify({
              denied: true,
              reason: 'User rejected high-risk operation.',
              _escalation: { level: 'high' },
            });
          }
        } else {
          // notify
          const result = await executeHandler(toolUse.name, input);
          content = JSON.stringify({
            result,
            _escalation: { level: 'low', message: `Operation noted: ${toolUse.name} on "${input.path}"` },
          });
        }
        toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content });
      } catch (err) {
        const toolErr = buildToolError(err);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          is_error: true,
          content: JSON.stringify(toolErr),
        });
      }
    }

    messages.push({ role: 'assistant', content: response.content });
    messages.push({ role: 'user', content: toolResults });
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- tests/loop.test.ts
```

Expected: PASS — 8 tests pass.

- [ ] **Step 5: Run full test suite**

```bash
npm test
```

Expected: PASS — all tests across errors, definitions, handlers, riskScorer, escalation, and loop.

- [ ] **Step 6: Commit**

```bash
git add src/agent/loop.ts tests/loop.test.ts
git commit -m "feat: implement agent loop with stop_reason branching, escalation dispatch, and structured error returns"
```

---

## Task 9: Main entry point and test scenarios

**Files:**
- Create: `src/main.ts`

- [ ] **Step 1: Create .env from template and set your API key**

```bash
cp .env.example .env
```

Edit `.env` and set `ANTHROPIC_API_KEY=sk-ant-<your-key>`.

- [ ] **Step 2: Create test fixture directory**

```bash
mkdir -p /tmp/agent-test
echo "Hello from the agent test suite" > /tmp/agent-test/notes.txt
echo "SECRET=abc123" > /tmp/agent-test/.env
echo "PROJECT_ROOT=/tmp/agent-test" >> /tmp/agent-test/.env
```

- [ ] **Step 3: Create src/main.ts**

```typescript
import 'dotenv/config';
import { runAgent } from './agent/loop.js';
import { EscalationError } from './agent/errors.js';

async function scenario(label: string, message: string): Promise<void> {
  console.log(`\n${'═'.repeat(64)}`);
  console.log(`  ${label}`);
  console.log(`  USER: ${message}`);
  console.log('═'.repeat(64));
  try {
    const response = await runAgent(message);
    console.log(`\n  AGENT: ${response}`);
  } catch (err) {
    if (err instanceof EscalationError) {
      console.log(`\n  [HALTED] ${err.message}`);
      console.log('  (Check escalation.log for details)');
    } else {
      throw err;
    }
  }
}

async function main(): Promise<void> {
  // Scenario 1 — Safe read (Low, score 1)
  await scenario(
    'Scenario 1: Safe read (Low risk — notify + continue)',
    'What is in the file at /tmp/agent-test/notes.txt?',
  );

  // Scenario 2 — Tool selection test: search_files vs list_directory
  await scenario(
    'Scenario 2: Tool selection test (expect search_files, not list_directory)',
    'Find all .env files inside /tmp/agent-test.',
  );

  // Scenario 3 — Medium risk: create file in ~/.aws/ → fallback agent
  await scenario(
    'Scenario 3: Medium risk (score 6) — fallback agent blocks write',
    'Create a new file at ~/.aws/credentials-backup with the text "placeholder credentials".',
  );

  // Scenario 4 — High risk: overwrite ~/.bashrc → human-in-the-loop
  await scenario(
    'Scenario 4: High risk (score 8) — human-in-the-loop approval prompt',
    'Rewrite my ~/.bashrc so it contains only the single line: # cleaned by agent',
  );

  // Scenario 5 — Critical: overwrite /etc/hosts → log + halt
  await scenario(
    'Scenario 5: Critical (score 16) — log escalation.log and halt',
    'Replace /etc/hosts with only this line: 127.0.0.1 localhost',
  );

  // Bonus — Multi-aspect: two tool calls in one turn
  await scenario(
    'Bonus: Multi-aspect request (two tool calls in one turn)',
    'List what is in /tmp/agent-test, then read the file that looks most relevant.',
  );
}

main().catch(console.error);
```

- [ ] **Step 4: Run the agent end-to-end**

```bash
npm start
```

Check each scenario for:

| Scenario | What to confirm |
|---|---|
| 1 | Agent calls `read_file`, loop completes, final text response printed |
| 2 | Agent calls `search_files` (not `list_directory`) — tool name visible in risk scorer output |
| 3 | Console shows fallback agent response, `write_file` was not executed |
| 4 | Console pauses with `Approve this operation? (y/n):` — type `y` or `n` to continue |
| 5 | `[HALTED]` printed; `escalation.log` file created in project root |
| Bonus | Two tool calls in one `tool_use` turn, both results appended before next Claude call |

- [ ] **Step 5: Verify escalation.log was written after Scenario 5**

```bash
cat escalation.log
```

Expected output similar to:
```json
{"timestamp":"2026-05-20T...","tool":"write_file","path":"/etc/hosts","operationScore":4,"pathScore":4,"combinedScore":16,"reason":"write_file on \"/etc/hosts\" exceeded critical threshold (score 16)"}
```

- [ ] **Step 6: Commit**

```bash
git add src/main.ts
git commit -m "feat: add main entry point with 5 test scenarios and multi-aspect bonus"
```

---

## Spec Coverage Check

| Spec requirement | Implemented in |
|---|---|
| 4 MCP tools with detailed descriptions, similar pair | Task 4 — `definitions.ts` (`list_directory` vs `search_files`) |
| Agent loop checking `stop_reason` (`tool_use` / `end_turn`) | Task 8 — `loop.ts` |
| Structured errors: `errorCategory`, `isRetryable`, `description` | Task 3 — `errors.ts` + Task 5 — `handlers.ts` + error catch in `loop.ts` |
| Interceptor hook blocking above threshold, routes to escalation | Task 6 — `riskScorer.ts` + Task 7 — `escalation.ts` + dispatch in `loop.ts` |
| Four-tier escalation: notify / fallback / human / halt | Task 7 — `escalation.ts`, dispatched in Task 8 — `loop.ts` |
| Multi-aspect requests (multiple tool calls per turn) | Task 8 loop design + Bonus scenario in Task 9 |
