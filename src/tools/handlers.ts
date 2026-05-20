import { readFile, writeFile, mkdir, readdir, stat } from 'fs/promises';
import path from 'path';
import os from 'os';
import fg from 'fast-glob';
import type { AnthropicToolInput } from '../types.js';

function resolvePath(p: string): string {
  if (p.startsWith('~/') || p === '~') {
    return p.replace(/^~/, os.homedir());
  }
  return p;
}

async function handleReadFile(input: AnthropicToolInput): Promise<string> {
  return readFile(resolvePath(input.path), 'utf-8');
}

async function handleWriteFile(input: AnthropicToolInput): Promise<{ bytesWritten: number }> {
  if (input.content == null) {
    throw Object.assign(new Error('write_file requires content'), { code: 'EINVAL' });
  }
  const resolved = resolvePath(input.path);
  await mkdir(path.dirname(resolved), { recursive: true });
  await writeFile(resolved, input.content);
  return { bytesWritten: Buffer.byteLength(input.content) };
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
  // fast-glob requires forward slashes on all platforms
  const resolved = resolvePath(input.path).replace(/\\/g, '/');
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
