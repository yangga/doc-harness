import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { geminiSettingsContent } from '../../src/adapters/gemini.ts';

type JsonSchema = Readonly<Record<string, unknown>>;

const SCHEMA_DIR = join(process.cwd(), 'test/fixtures/schemas');
const SCHEMA_PATH = join(SCHEMA_DIR, 'gemini-settings.schema.json');
const META_PATH = join(SCHEMA_DIR, 'gemini-settings.schema.meta.json');

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function loadJsonObject(filePath: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
  if (!isPlainObject(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`);
  }
  return parsed;
}

function resolveRef(rootSchema: JsonSchema, ref: string): JsonSchema {
  if (!ref.startsWith('#/')) {
    throw new Error(`Unsupported $ref: ${ref}`);
  }
  const segments = ref
    .slice(2)
    .split('/')
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
  let current: unknown = rootSchema;
  for (const segment of segments) {
    if (!isPlainObject(current) || !(segment in current)) {
      throw new Error(`Unresolvable $ref: ${ref}`);
    }
    current = current[segment];
  }
  if (!isPlainObject(current)) {
    throw new Error(`$ref did not resolve to a schema object: ${ref}`);
  }
  return current;
}

function matchesSingleType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case 'null':
      return value === null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isPlainObject(value);
    default:
      throw new Error(`Unsupported JSON Schema type: ${expectedType}`);
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => key in b && deepEqual(a[key], b[key]));
  }
  return false;
}

function validateAgainstSchema(
  value: unknown,
  schema: JsonSchema,
  rootSchema: JsonSchema,
  path: string,
): string[] {
  const errors: string[] = [];

  if (typeof schema.$ref === 'string') {
    const target = resolveRef(rootSchema, schema.$ref);
    errors.push(...validateAgainstSchema(value, target, rootSchema, path));
  }

  const schemaType = schema.type;
  if (typeof schemaType === 'string') {
    if (!matchesSingleType(value, schemaType)) {
      errors.push(`${path}: expected type ${schemaType}`);
      return errors;
    }
  } else if (Array.isArray(schemaType)) {
    const allowedTypes = schemaType.filter((item): item is string => typeof item === 'string');
    if (
      allowedTypes.length > 0 &&
      !allowedTypes.some((expected) => matchesSingleType(value, expected))
    ) {
      errors.push(`${path}: expected one of types [${allowedTypes.join(', ')}]`);
      return errors;
    }
  }

  if ('const' in schema && !deepEqual(value, schema.const)) {
    errors.push(`${path}: value does not match const`);
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => deepEqual(value, candidate))) {
    errors.push(`${path}: value is not in enum`);
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      errors.push(`${path}: ${String(value)} < minimum ${String(schema.minimum)}`);
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      errors.push(`${path}: ${String(value)} > maximum ${String(schema.maximum)}`);
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const branchResults = schema.anyOf
      .filter(isPlainObject)
      .map((branch) => validateAgainstSchema(value, branch, rootSchema, path));
    if (
      branchResults.length > 0 &&
      !branchResults.some((branchErrors) => branchErrors.length === 0)
    ) {
      errors.push(`${path}: failed all anyOf branches`);
    }
  }

  if (Array.isArray(schema.oneOf)) {
    const passingCount = schema.oneOf
      .filter(isPlainObject)
      .map((branch) => validateAgainstSchema(value, branch, rootSchema, path))
      .filter((branchErrors) => branchErrors.length === 0).length;
    if (passingCount !== 1) {
      errors.push(`${path}: expected exactly 1 matching oneOf branch, got ${String(passingCount)}`);
    }
  }

  if (Array.isArray(value) && isPlainObject(schema.items)) {
    for (let index = 0; index < value.length; index += 1) {
      errors.push(
        ...validateAgainstSchema(
          value[index],
          schema.items,
          rootSchema,
          `${path}[${String(index)}]`,
        ),
      );
    }
  }

  if (isPlainObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const requiredKey of schema.required) {
        if (typeof requiredKey === 'string' && !(requiredKey in value)) {
          errors.push(`${path}: missing required property "${requiredKey}"`);
        }
      }
    }

    const properties = isPlainObject(schema.properties) ? schema.properties : {};
    for (const [key, propValue] of Object.entries(value)) {
      const childPath = `${path}.${key}`;
      if (key in properties) {
        const propSchema = properties[key];
        if (isPlainObject(propSchema)) {
          errors.push(...validateAgainstSchema(propValue, propSchema, rootSchema, childPath));
        }
      } else if (schema.additionalProperties === false) {
        errors.push(`${childPath}: additional property is not allowed`);
      } else if (isPlainObject(schema.additionalProperties)) {
        errors.push(
          ...validateAgainstSchema(propValue, schema.additionalProperties, rootSchema, childPath),
        );
      }
    }
  }

  return errors;
}

describe('Gemini official settings.schema.json validation', () => {
  const schema = loadJsonObject(SCHEMA_PATH);
  const meta = loadJsonObject(META_PATH);

  it('records upstream commit SHA, fetch date, and matching sha256 in schema metadata', () => {
    expect(typeof meta.commit).toBe('string');
    expect(meta.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(typeof meta.fetchedDate).toBe('string');
    expect(meta.fetchedDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof meta.upstreamSha256).toBe('string');
    expect(meta.upstreamSha256).toMatch(/^[0-9a-f]{64}$/);
    const actualSha256 = createHash('sha256').update(readFileSync(SCHEMA_PATH)).digest('hex');
    expect(actualSha256).toBe(meta.upstreamSha256);
    expect(typeof meta.source).toBe('string');
    if (typeof meta.source === 'string' && typeof meta.commit === 'string') {
      expect(meta.source).toContain(meta.commit);
    }
  });

  it('validates generated geminiSettingsContent() with zero schema errors', () => {
    const generated: unknown = JSON.parse(geminiSettingsContent());
    const errors = validateAgainstSchema(generated, schema, schema, '$');
    expect(errors).toEqual([]);
  });

  it('rejects legacy root key contextFileName via additionalProperties: false', () => {
    const errors = validateAgainstSchema({ contextFileName: 'AGENTS.md' }, schema, schema, '$');
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((error) => error.includes('$.contextFileName'))).toBe(true);
  });

  it('rejects wrong type for context.fileName via StringOrStringArray anyOf', () => {
    const errors = validateAgainstSchema({ context: { fileName: 123 } }, schema, schema, '$');
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((error) => error.includes('$.context.fileName'))).toBe(true);
  });

  it('rejects non-numeric hook timeout in HookDefinitionArray', () => {
    const errors = validateAgainstSchema(
      {
        hooks: {
          BeforeTool: [
            {
              matcher: 'write_file|replace',
              hooks: [
                {
                  name: 'dh-guard',
                  type: 'command',
                  command: 'node dh.mjs hook guard --agent gemini',
                  timeout: '10000',
                },
              ],
            },
          ],
        },
      },
      schema,
      schema,
      '$',
    );
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((error) => error.includes('timeout'))).toBe(true);
  });
});
