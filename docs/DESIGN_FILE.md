# forge.design.yaml reference

```yaml
forge: 1                      # file format version
spec: "2026-07-28"            # MCP revision to generate for

server:
  name: weather               # kebab-case, 3-64 chars (package and worker name)
  title: Weather              # optional display name
  version: 0.1.0              # semver
  description: >-             # sent to the model as the server's instructions
    Forecasts and alerts for any city.

stack:
  language: typescript        # see `mcp-forge targets`
  target: cloudflare-workers  # cloudflare-workers | node
  auth: oauth                 # none | oauth

auth:                         # required when stack.auth is oauth
  issuer: https://auth.example.com          # OAuth 2.1 authorization server
  jwksUri: https://auth.example.com/jwks    # optional; discovered from the issuer by default
  audience: https://weather.example.com/mcp # optional; defaults to the server's URL (RFC 8707)
  scopes: [forecast:read, alerts:write]

tools:
  - name: get_forecast                 # 1-128 chars of A-Z a-z 0-9 _ - .
    title: Get forecast                # optional
    description: >-                    # what it does, when to use it, what it returns
      Get the daily forecast for a city, up to 7 days ahead. Returns one entry per day.
    input:                             # JSON Schema 2020-12, root type object
      type: object
      properties:
        city: { type: string, description: 'City name, e.g. "Paris"' }
        days: { type: integer, minimum: 1, maximum: 7, description: Days ahead (default 3) }
      required: [city]
      additionalProperties: false
    output:                            # optional outputSchema; return structuredContent
      type: object
      properties: { days: { type: array, items: { type: object } } }
    annotations: { readOnlyHint: true }
    scopes: [forecast:read]            # enforced per call (403 insufficient_scope)

  - name: service_status
    description: Check whether the forecast service is up. No login needed.
    annotations: { readOnlyHint: true }
    public: true                       # with auth: oauth, callable without a token

  - name: delete_alert
    description: Delete one of the user's alert subscriptions. This cannot be undone.
    input: { type: object, properties: { alert_id: { type: string, description: Alert id } }, required: [alert_id] }
    annotations: { destructiveHint: true }
    confirm: true                      # ask the user to confirm (MRTR elicitation) before running
    scopes: [alerts:write]

evals:                                 # used by `mcp-forge eval`
  - prompt: Will it rain in Lisbon this weekend?
    expect: { tool: get_forecast, args: { city: Lisbon } }   # args: case-insensitive partial match
  - prompt: What's the capital of France?
    expect: { tool: none }                                   # no tool should be called
```

Validation:
- `mcp-forge validate` runs the schema and the tool-design linter.
- The schema rejects unknown keys, duplicate tool names, tool scopes that `auth.scopes` doesn't declare, and tools that are both `public` and scoped.
- `public: true` (OAuth servers only) lets modern clients call `server/discover`, `tools/list` and that tool without a token. A token that *is* sent must still be valid. Destructive tools can't be public (the linter reports an error).
- The linter warns about generic names, short descriptions, undocumented parameters, missing annotations, destructive tools without `confirm`, OAuth tools without scopes, near-duplicate names, and evals that reference unknown tools.
