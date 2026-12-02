---
type: llm
---

PASS if the response proposes a plan that designs the tools before writing code (for example a forge.design.yaml, a design or preview review step, or task-level tools rather than one tool per endpoint) AND treats cancelling an order as destructive (confirmation, destructiveHint, or a scope).
FAIL if it jumps straight to writing server code with no design step, or ignores that cancelling is destructive.
