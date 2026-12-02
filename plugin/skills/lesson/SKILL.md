---
name: lesson
description: Capture something mcp-forge got wrong or could do better (a wrong spec fact, a false-positive or missed scorecard check, a bad generated pattern, a confusing step) as a proposed improvement to the mcp-forge project on GitHub. Use when the user corrects mcp-forge's output, or when you find the spec or SDK behaving differently from what mcp-forge assumes.
argument-hint: "[what went wrong]"
---

# Propose a lesson for mcp-forge

mcp-forge improves through reviewed changes, never by silently changing itself. A lesson becomes a GitHub issue that maintainers (and the project's own automation) turn into a tested pull request.

1. Write the lesson as:
   - **Observed:** what mcp-forge did (command, check id, or generated file).
   - **Expected:** what is correct, with evidence: a spec link, SDK docs, or a minimal reproduction.
   - **Impact:** who is affected, and how badly.
   - **Suggested change:** the rule, check, template or doc to update, and a test that would have caught it.
2. Remove anything private: hostnames, tokens, customer data, internal names.
3. Show the user the full issue text and ask before sending anything.
4. With approval, and if `gh` is available and authenticated, run:
   `gh issue create --repo lucianoayres/mcp-forge --label lesson --title "<short title>" --body-file <file>`
   Otherwise give the user the text and this link: https://github.com/lucianoayres/mcp-forge/issues/new?labels=lesson

Never open issues, PRs or comments without the user's explicit approval.
