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
          // notify — execute and annotate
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
