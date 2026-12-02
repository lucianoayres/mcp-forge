import { describe, expect, it } from 'vitest';
import { lintTools, type McpToolLike } from '../../src/design/tool-lint.js';

const good: McpToolLike = {
  name: 'search_issues',
  description: 'Search issues in the tracker by free text, status or assignee. Returns at most 50 results.',
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string', description: 'Free-text search query' } },
    required: ['query'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
};

const ids = (tools: McpToolLike[]) => lintTools(tools).map((f) => f.id);

describe('lintTools', () => {
  it('accepts a well-described tool', () => {
    expect(lintTools([good]).filter((f) => f.severity !== 'info')).toEqual([]);
  });

  it('rejects names that break the MCP tool-name rules', () => {
    expect(ids([{ ...good, name: 'search issues!' }])).toContain('tool-name-invalid');
    expect(ids([{ ...good, name: 'x'.repeat(129) }])).toContain('tool-name-invalid');
  });

  it('flags missing, short and very long descriptions', () => {
    expect(ids([{ ...good, description: undefined }])).toContain('tool-description-missing');
    expect(ids([{ ...good, description: 'Search' }])).toContain('tool-description-short');
    expect(ids([{ ...good, description: 'a'.repeat(1500) }])).toContain('tool-description-long');
  });

  it('flags a non-object input schema', () => {
    expect(ids([{ ...good, inputSchema: { type: 'string' } }])).toContain('tool-input-not-object');
  });

  it('flags missing behaviour annotations', () => {
    expect(ids([{ ...good, annotations: undefined }])).toContain('tool-annotations-missing');
  });

  it('flags near-duplicate tool names', () => {
    expect(ids([good, { ...good, name: 'search_issue' }])).toContain('tool-name-near-duplicate');
  });

  it('flags camelCase names as a style issue', () => {
    const f = lintTools([{ ...good, name: 'searchIssues' }]).find((x) => x.id === 'tool-name-style');
    expect(f?.severity).toBe('info');
  });

  it('warns when a server exposes too many tools', () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ ...good, name: `tool_number_${i}_${'abcdefghij'[i % 10]}${i}` }));
    expect(ids(many)).toContain('tools-too-many');
  });
});
