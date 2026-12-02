import { describe, expect, it } from 'vitest';
import { runEvals, matchesArgs, toAnthropicTools, type ToolChooser } from '../../src/eval/run.js';
import type { McpToolLike } from '../../src/design/tool-lint.js';

const tools: McpToolLike[] = [
  { name: 'get_forecast', description: 'Get the weather forecast for a city.', inputSchema: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: { city: { type: 'string' } } } },
  { name: 'alerts.delete', description: 'Delete an alert.', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } },
];

/** A fake model: picks a tool by keyword so tests are deterministic. */
const keywordModel: ToolChooser = {
  id: 'fake',
  async choose(prompt) {
    if (/weather|rain/i.test(prompt)) return { tool: 'get_forecast', args: { city: /Paris/.test(prompt) ? 'Paris' : 'Lisbon' } };
    if (/delete/i.test(prompt)) return { tool: 'alerts.delete', args: { id: '42' } };
    return { tool: 'none' };
  },
};

describe('runEvals', () => {
  it('scores each case and the overall pass rate', async () => {
    const report = await runEvals(
      [
        { prompt: 'Will it rain in Paris tomorrow?', expect: { tool: 'get_forecast', args: { city: 'paris' } } },
        { prompt: 'Delete alert 42', expect: { tool: 'alerts.delete' } },
        { prompt: 'Tell me a joke', expect: { tool: 'none' } },
        { prompt: 'Weather in Paris?', expect: { tool: 'get_forecast', args: { city: 'Berlin' } } },
      ],
      tools,
      keywordModel,
    );
    expect(report.cases.map((c) => c.passRate)).toEqual([1, 1, 1, 0]);
    expect(report.passRate).toBe(0.75);
    expect(report.cases[3]!.runs[0]!.reason).toMatch(/city/);
  });

  it('repeats each case for --runs and records model errors as failures', async () => {
    let n = 0;
    const flaky: ToolChooser = {
      id: 'flaky',
      async choose() {
        n++;
        if (n === 2) throw new Error('rate limited');
        return { tool: 'get_forecast', args: {} };
      },
    };
    const report = await runEvals([{ prompt: 'weather?', expect: { tool: 'get_forecast' } }], tools, flaky, { runs: 3 });
    expect(report.cases[0]!.runs).toHaveLength(3);
    expect(report.cases[0]!.passRate).toBeCloseTo(2 / 3);
    expect(report.cases[0]!.runs[1]!.reason).toMatch(/rate limited/);
  });
});

describe('matchesArgs', () => {
  it('does a case-insensitive deep partial match', () => {
    expect(matchesArgs({ a: 'Paris ', b: { c: 1, d: 2 } }, { a: 'paris', b: { c: 1 } }).ok).toBe(true);
    expect(matchesArgs({ a: [1, 2] }, { a: [1, 2] }).ok).toBe(true);
    expect(matchesArgs({ a: 1 }, { a: 2 }).ok).toBe(false);
    expect(matchesArgs({}, { a: 1 }).reason).toMatch(/a/);
  });
});

describe('toAnthropicTools', () => {
  it('strips $schema and maps names the Messages API does not allow', () => {
    const { tools: out, nameMap } = toAnthropicTools(tools);
    expect(out[0]!.input_schema).not.toHaveProperty('$schema');
    expect(out[1]!.name).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(nameMap.get(out[1]!.name)).toBe('alerts.delete');
  });
});
