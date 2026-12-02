/**
 * Facts about the MCP specification revisions mcp-forge knows about.
 * Source: https://modelcontextprotocol.io/specification/2026-07-28/changelog
 * When a new revision ships, the spec-watch workflow opens an issue and this
 * file is the first thing a migration PR updates.
 */
export const CURRENT_SPEC = '2026-07-28' as const;

export const KNOWN_SPECS = ['2026-07-28'] as const;
export type SpecRevision = (typeof KNOWN_SPECS)[number];

/** Older revisions we can recognise on the wire (but do not generate for). */
export const LEGACY_SPECS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export const META = {
  protocolVersion: 'io.modelcontextprotocol/protocolVersion',
  clientCapabilities: 'io.modelcontextprotocol/clientCapabilities',
  clientInfo: 'io.modelcontextprotocol/clientInfo',
  serverInfo: 'io.modelcontextprotocol/serverInfo',
  logLevel: 'io.modelcontextprotocol/logLevel',
} as const;

export const ERROR = {
  invalidParams: -32602,
  methodNotFound: -32601,
  headerMismatch: -32020,
  missingClientCapability: -32021,
  unsupportedProtocolVersion: -32022,
} as const;

/** Tool names: 1–128 chars of A–Z a–z 0–9 _ - . (spec: server/tools, tool names). */
export const TOOL_NAME_RE = /^[A-Za-z0-9_.-]{1,128}$/;
