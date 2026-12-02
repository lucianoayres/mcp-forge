import { describe, expect, it } from 'vitest';
import { designFromOpenApi } from '../../src/openapi/import.js';
import { parseDesign, stringifyDesign } from '../../src/design/schema.js';

const spec = {
  openapi: '3.1.0',
  info: { title: 'Pet Store', version: '1.2.0', description: 'Manage pets in the store.' },
  servers: [{ url: 'https://api.pets.example.com/v1' }],
  components: {
    schemas: { Pet: { type: 'object', properties: { name: { type: 'string', description: 'Pet name' }, tag: { type: 'string' } }, required: ['name'] } },
  },
  paths: {
    '/pets': {
      get: {
        operationId: 'listPets',
        summary: 'List all pets, optionally filtered by tag',
        parameters: [
          { name: 'tag', in: 'query', description: 'Filter by tag', schema: { type: 'string' } },
          { name: 'limit', in: 'query', required: false, schema: { type: 'integer', maximum: 100 } },
        ],
      },
      post: {
        operationId: 'createPet',
        summary: 'Create a pet',
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } } },
      },
    },
    '/pets/{petId}': {
      parameters: [{ name: 'petId', in: 'path', required: true, description: 'The pet id', schema: { type: 'string' } }],
      delete: { summary: 'Delete a pet' },
      put: { operationId: 'replacePet', description: 'Replace a pet entirely.', requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } } } },
    },
  },
};

describe('designFromOpenApi', () => {
  const { design, notes } = designFromOpenApi(spec);
  const tool = (name: string) => design.tools.find((t) => t.name === name)!;

  it('produces a valid design named after the API', () => {
    const parsed = parseDesign(stringifyDesign(design));
    expect(parsed.ok).toBe(true);
    expect(design.server.name).toBe('pet-store');
    expect(design.server.description).toBe('Manage pets in the store.');
  });

  it('maps each operation to a snake_case tool', () => {
    expect(design.tools.map((t) => t.name)).toEqual(['list_pets', 'create_pet', 'replace_pet', 'delete_pets_pet_id']);
  });

  it('builds the input schema from parameters and the request body, resolving $refs', () => {
    const list = tool('list_pets').input as { properties: Record<string, { description?: string }>; required?: string[] };
    expect(Object.keys(list.properties)).toEqual(['tag', 'limit']);
    expect(list.properties.tag!.description).toBe('Filter by tag');
    const create = tool('create_pet').input as { properties: Record<string, unknown>; required: string[] };
    expect(create.properties.body).toMatchObject({ type: 'object', properties: { name: { type: 'string' } } });
    expect(create.required).toContain('body');
    const del = tool('delete_pets_pet_id').input as { required: string[] };
    expect(del.required).toEqual(['petId']);
  });

  it('sets behaviour annotations and confirmation from the HTTP method', () => {
    expect(tool('list_pets').annotations).toEqual({ readOnlyHint: true });
    expect(tool('delete_pets_pet_id').annotations).toEqual({ destructiveHint: true });
    expect(tool('delete_pets_pet_id').confirm).toBe(true);
    expect(tool('replace_pet').annotations).toEqual({ destructiveHint: true, idempotentHint: true });
  });

  it('leaves notes where a human should review', () => {
    expect(notes.some((n) => /createPet|create_pet/.test(n) && /description/i.test(n))).toBe(true);
    expect(notes.some((n) => /api\.pets\.example\.com/.test(n))).toBe(true);
  });
});
