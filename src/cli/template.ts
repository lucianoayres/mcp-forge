import { CURRENT_SPEC } from '../spec/revision.js';

/** The commented starter design written by `mcp-forge init`. */
export function starterDesign(name: string, target: string, auth: 'none' | 'oauth'): string {
  return `# forge.design.yaml: the single source of truth for this MCP server.
# Edit it, then run:  mcp-forge validate  →  mcp-forge preview  →  mcp-forge generate
forge: 1
spec: "${CURRENT_SPEC}"

server:
  name: ${name}
  version: 0.1.0
  # Shown to the model as the server's instructions. Say what it is for.
  description: Describe what this server lets an assistant do, and for whom.

stack:
  language: typescript
  target: ${target}        # cloudflare-workers | node
  auth: ${auth}            # none | oauth
${auth === 'oauth' ? `
auth:
  issuer: https://auth.example.com     # your OAuth 2.1 authorization server
  scopes: [items:read, items:write]
` : ''}
# Design tools for the model, not around your API endpoints:
#  - a few task-level tools beat many thin wrappers
#  - the description says what it does, when to use it, and what it returns
#  - every parameter has a description
#  - readOnlyHint for reads, destructiveHint (+ confirm) for anything irreversible
tools:
  - name: search_items
    description: Search items by free text. Use this before acting on an item to find its id. Returns up to 20 matches with id and title.
    input:
      type: object
      properties:
        query: { type: string, description: 'Free-text search, e.g. "blue mug"' }
        limit: { type: integer, minimum: 1, maximum: 20, description: Maximum number of results (default 10) }
      required: [query]
      additionalProperties: false
    annotations: { readOnlyHint: true }${auth === 'oauth' ? '\n    scopes: [items:read]' : ''}

# Realistic prompts and the tool a model should pick. \`mcp-forge eval\` runs them against a real model.
evals:
  - prompt: Find me the blue mug
    expect: { tool: search_items, args: { query: blue mug } }
  - prompt: What's 2 + 2?
    expect: { tool: none }
`;
}
