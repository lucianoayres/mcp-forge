/**
 * Minimal JSON Schema → TypeScript type converter for tool inputs/outputs.
 * Covers the shapes tool schemas use in practice; anything else becomes `unknown`.
 */
export function schemaToTs(schema: unknown, indent = ''): string {
  if (!isObject(schema)) return 'unknown';
  if (Array.isArray(schema.enum)) return schema.enum.map((v) => JSON.stringify(v)).join(' | ') || 'never';
  if ('const' in schema) return JSON.stringify(schema.const);
  for (const key of ['anyOf', 'oneOf'] as const) {
    if (Array.isArray(schema[key])) return (schema[key] as unknown[]).map((s) => schemaToTs(s, indent)).join(' | ');
  }
  if (Array.isArray(schema.allOf)) return (schema.allOf as unknown[]).map((s) => schemaToTs(s, indent)).join(' & ');

  const type = schema.type;
  if (Array.isArray(type)) return type.map((t) => schemaToTs({ ...schema, type: t }, indent)).join(' | ');
  switch (type) {
    case 'string':
      return 'string';
    case 'integer':
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array':
      return `Array<${schemaToTs(schema.items, indent)}>`;
    case 'object':
      return objectToTs(schema, indent);
    default:
      return isObject(schema.properties) ? objectToTs(schema, indent) : 'unknown';
  }
}

function objectToTs(schema: Record<string, unknown>, indent: string): string {
  const props = isObject(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  const inner = `${indent}  `;
  const lines = Object.entries(props).map(([key, sub]) => {
    const doc = isObject(sub) && typeof sub.description === 'string' ? `${inner}/** ${sub.description.replace(/\*\//g, '* /')} */\n` : '';
    const name = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
    return `${doc}${inner}${name}${required.has(key) ? '' : '?'}: ${schemaToTs(sub, inner)};`;
  });
  if (schema.additionalProperties !== false && schema.additionalProperties !== undefined) {
    lines.push(`${inner}[key: string]: unknown;`);
  }
  return lines.length ? `{\n${lines.join('\n')}\n${indent}}` : 'Record<string, never>';
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** get_forecast → GetForecast */
export function pascal(name: string): string {
  return name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase() + p.slice(1))
    .join('');
}

/** get_forecast → getForecast */
export function camel(name: string): string {
  const p = pascal(name);
  return p ? p[0]!.toLowerCase() + p.slice(1) : name;
}
