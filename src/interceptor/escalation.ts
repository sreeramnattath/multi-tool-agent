import { appendFile } from 'fs/promises';
import readline from 'readline';
import Anthropic from '@anthropic-ai/sdk';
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

  // No tools passed — fallback agent describes alternatives in plain text only.
  // Passing tools risks a tool_use response that the main agent misinterprets as success.
  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 512,
    system:
      'You are a restricted agent. The write operation requested by the user has been BLOCKED by a ' +
      'security interceptor and was NOT executed. Do not say the file was created or written. ' +
      'Instead, explain clearly that the write was blocked, and suggest what read-only alternatives ' +
      '(reading existing files, listing directories, searching) could help the user instead.',
    messages: [
      {
        role: 'user',
        content:
          `BLOCKED: ${tool} on path "${filePath}" (risk score: ${scored.combinedScore}) was not executed. ` +
          `What read-only alternatives can you offer the user?`,
      },
    ],
  });

  const text = response.content.find((b) => b.type === 'text') as
    | Anthropic.TextBlock
    | undefined;
  return text?.text ?? '[Fallback agent returned no text response]';
}
