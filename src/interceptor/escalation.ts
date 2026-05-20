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
