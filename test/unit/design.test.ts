import { describe, expect, it } from 'vitest';
import { parseDesign, stringifyDesign } from '../../src/design/schema.js';
import { lintDesign } from '../../src/design/lint.js';

const minimal = `
forge: 1
spec: "2026-07-28"
server:
  name: weather
  version: 0.1.0
  description: Weather forecasts for any city, backed by the Open-Meteo API.
stack:
  language: typescript
  target: cloudflare-workers
  auth: none
tools:
  - name: get_forecast
    description: Get the daily weather forecast for a city for up to 7 days ahead.
    input:
      type: object
      properties:
        city: { type: string, description: City name, e.g. "Paris" }
        days: { type: integer, minimum: 1, maximum: 7, description: Number of days }
      required: [city]
      additionalProperties: false
    annotations: { readOnlyHint: true }
`;

describe('parseDesign', () => {
  it('parses a minimal valid design and applies defaults', () => {
    const r = parseDesign(minimal);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.design.server.name).toBe('weather');
    expect(r.design.tools).toHaveLength(1);
    expect(r.design.tools[0]!.scopes).toEqual([]);
    expect(r.design.tools[0]!.confirm).toBe(false);
    expect(r.design.evals).toEqual([]);
  });

  it('reports YAML syntax errors with a line number', () => {
    const r = parseDesign('forge: 1\nserver: [unclosed');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]!.message).toMatch(/line/i);
  });

  it('rejects unknown spec revisions and bad server names', () => {
    const r = parseDesign(minimal.replace('"2026-07-28"', '"2024-01-01"').replace('name: weather', 'name: Weather Server!'));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const paths = r.errors.map((e) => e.path);
    expect(paths).toContain('spec');
    expect(paths).toContain('server.name');
  });

  it('requires an auth block when stack.auth is oauth', () => {
    const r = parseDesign(minimal.replace('auth: none', 'auth: oauth'));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.path === 'auth')).toBe(true);
  });

  it('rejects duplicate tool names', () => {
    const dup = minimal + minimal.slice(minimal.indexOf('  - name: get_forecast'));
    const r = parseDesign(dup);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => /duplicate tool name/i.test(e.message))).toBe(true);
  });

  it('rejects tool scopes that are not declared in auth.scopes', () => {
    const text = minimal
      .replace('auth: none', 'auth: oauth')
      .replace('tools:', 'auth:\n  issuer: https://auth.example.com\n  scopes: [weather:read]\ntools:')
      .replace('annotations: { readOnlyHint: true }', 'annotations: { readOnlyHint: true }\n    scopes: [weather:write]');
    const r = parseDesign(text);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => /weather:write/.test(e.message))).toBe(true);
  });

  it('round-trips through stringifyDesign', () => {
    const r = parseDesign(minimal);
    if (!r.ok) throw new Error('expected ok');
    const again = parseDesign(stringifyDesign(r.design));
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.design).toEqual(r.design);
  });
});

describe('lintDesign', () => {
  const load = (text: string) => {
    const r = parseDesign(text);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    return r.design;
  };

  it('gives a well-designed server no warnings or errors', () => {
    const findings = lintDesign(load(minimal));
    expect(findings.filter((f) => f.severity !== 'info')).toEqual([]);
  });

  it('flags missing descriptions, vague names and undocumented parameters', () => {
    const bad = minimal
      .replace('name: get_forecast', 'name: run')
      .replace('description: Get the daily weather forecast for a city for up to 7 days ahead.', 'description: Runs it')
      .replace('city: { type: string, description: City name, e.g. "Paris" }', 'city: { type: string }');
    const ids = lintDesign(load(bad)).map((f) => f.id);
    expect(ids).toContain('tool-name-generic');
    expect(ids).toContain('tool-description-short');
    expect(ids).toContain('tool-param-undocumented');
  });

  it('warns when a destructive tool has no confirmation step', () => {
    const destructive = minimal.replace('annotations: { readOnlyHint: true }', 'annotations: { destructiveHint: true }');
    const ids = lintDesign(load(destructive)).map((f) => f.id);
    expect(ids).toContain('design-destructive-without-confirm');
  });

  it('warns when an oauth server exposes a tool without scopes', () => {
    const text = minimal
      .replace('auth: none', 'auth: oauth')
      .replace('tools:', 'auth:\n  issuer: https://auth.example.com\n  scopes: [weather:read]\ntools:');
    const ids = lintDesign(load(text)).map((f) => f.id);
    expect(ids).toContain('design-tool-without-scope');
  });

  it('suggests a Skill instead of a server when there are no tools', () => {
    const text = minimal.slice(0, minimal.indexOf('tools:')) + 'tools: []\n';
    const ids = lintDesign(load(text)).map((f) => f.id);
    expect(ids).toContain('design-no-tools');
  });

  it('warns about evals that reference unknown tools', () => {
    const text = minimal + 'evals:\n  - prompt: Will it rain in Lisbon?\n    expect: { tool: get_rain }\n';
    const ids = lintDesign(load(text)).map((f) => f.id);
    expect(ids).toContain('design-eval-unknown-tool');
  });

  it('rejects public tools that also require scopes, and errors on public destructive tools', () => {
    const oauth = minimal
      .replace('auth: none', 'auth: oauth')
      .replace('tools:', 'auth:\n  issuer: https://auth.example.com\n  scopes: [weather:read]\ntools:');
    const both = parseDesign(oauth.replace('annotations: { readOnlyHint: true }', 'annotations: { readOnlyHint: true }\n    public: true\n    scopes: [weather:read]'));
    expect(both.ok).toBe(false);
    const destructive = load(oauth.replace('annotations: { readOnlyHint: true }', 'annotations: { destructiveHint: true }\n    confirm: true\n    public: true'));
    const ids = lintDesign(destructive).map((f) => f.id);
    expect(ids).toContain('design-public-destructive');
    expect(ids).not.toContain('design-tool-without-scope');
  });
});
