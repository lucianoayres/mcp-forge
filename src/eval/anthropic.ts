import Anthropic from '@anthropic-ai/sdk';
import type { McpToolLike } from '../design/tool-lint.js';
import { toAnthropicTools, type ToolChooser } from './run.js';

export const DEFAULT_EVAL_MODEL = 'claude-opus-5-5';

const SYSTEM = [
  'You are an assistant connected to an MCP server whose tools are listed below.',
  "Call a tool when it is the right way to handle the user's request.",
  'If no tool fits, answer directly without calling any tool.',
].join(' ');

/**
 * Asks a Claude model which tool it would call for a prompt.
 * Credentials come from the SDK's usual chain (ANTHROPIC_API_KEY, or an `ant auth login` profile).
 */
export function anthropicChooser(model = DEFAULT_EVAL_MODEL, client = new Anthropic()): ToolChooser {
  return {
    id: model,
    async choose(prompt: string, tools: McpToolLike[]) {
      const { tools: apiTools, nameMap } = toAnthropicTools(tools);
      const response = await client.beta.messages.create({
        model,
        max_tokens: 4096,
        system: SYSTEM,
        tools: apiTools,
        tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: prompt }],
        // If a safety classifier declines, re-run on a fallback model instead of failing the case.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      if (response.stop_reason === 'refusal') throw new Error('the model declined this prompt (refusal)');
      for (const block of response.content) {
        if (block.type === 'tool_use') {
          return { tool: nameMap.get(block.name) ?? block.name, args: (block.input ?? {}) as Record<string, unknown> };
        }
      }
      return { tool: 'none' };
    },
  };
}
