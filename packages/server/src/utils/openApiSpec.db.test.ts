import { protectedContract, publicContract } from '@hyllahq/api-types/contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import { createAuthProvider } from '../auth/authProviderRegistry';
import { createJwtTokenService } from '../auth/jwtTokenService';
import { loadServerConfig } from '../config';
import type { DatabaseAdapter } from '../db/database';
import { createTestDatabase } from '../db/contract-tests/createTestDatabase';
import { describeAccess, generateOpenApiSpec } from './openApiSpec';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });

type Operation = {
  operationId: string;
  description: string;
  security?: unknown[];
};
type Spec = {
  openapi: string;
  security: unknown[];
  components: { securitySchemes: Record<string, unknown> };
  paths: Record<string, Record<string, Operation>>;
};

/** The dotted paths of the procedures of a contract. */
const procedures = (node: object, path: string[] = []): string[] =>
  '~orpc' in node
    ? [path.join('.')]
    : Object.entries(node).flatMap(([key, child]) => procedures(child as object, [...path, key]));

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  db = await createTestDatabase();
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
});

afterEach(() => db.core.close());

const fetchSpec = async () => {
  const response = await app.request('/api/openapi.json');
  expect(response.status).toBe(200);
  return (await response.json()) as Spec;
};

describe('OpenAPI document', () => {
  it('is served to anyone and covers every procedure but the development ones', async () => {
    const spec = await fetchSpec();

    expect(spec.openapi).toMatch(/^3\.1/);
    const operations = Object.values(spec.paths).flatMap(methods => Object.values(methods));
    expect(operations.map(operation => operation.operationId).toSorted()).toEqual(
      [...procedures(publicContract), ...procedures(protectedContract)].toSorted()
    );
    expect(operations.some(operation => operation.operationId.startsWith('dev.'))).toBe(false);
  });

  it('asks for a bearer token everywhere but the public operations', async () => {
    const spec = await fetchSpec();
    const operation = (id: string) =>
      Object.values(spec.paths)
        .flatMap(methods => Object.values(methods))
        .find(candidate => candidate.operationId === id)!;

    expect(spec.components.securitySchemes['bearer']).toMatchObject({
      scheme: 'bearer'
    });
    expect(spec.security).toEqual([{ bearer: [] }]);
    expect(operation('auth.login').security).toEqual([]);
    expect(operation('records.bulk').security).toBeUndefined();
    expect(operation('records.bulk').description).toContain('Access: `data.edit`');
    expect(operation('serviceAccounts.list').description).toContain('API tokens are refused');
  });
});

describe('generateOpenApiSpec', () => {
  it('generates the same document every time, so the checked-in copy can be compared', async () => {
    const first = JSON.stringify(await generateOpenApiSpec(), null, 2);
    expect(JSON.stringify(await generateOpenApiSpec(), null, 2)).toBe(first);
  });
});

describe('record filters', () => {
  it('are described once, and mark the parameters they replace', async () => {
    const spec = await generateOpenApiSpec();
    const { schemas } = spec['components'] as { schemas: Record<string, unknown> };
    expect(Object.keys(schemas)).toEqual(['RecordFilter', 'RecordFilterInput']);
    const deprecatedOf = (id: string) =>
      Object.values(spec.paths ?? {})
        .flatMap(methods => Object.values(methods))
        .find(operation => operation.operationId === id)!
        .parameters!.flatMap(({ name, deprecated }) => (deprecated ? [name] : []));
    expect(deprecatedOf('entities.search')).toEqual(expect.arrayContaining(['q', 'status']));
    expect(deprecatedOf('entities.search')).not.toContain('locale');
    expect(deprecatedOf('records.list')).toContain('q');
    expect(deprecatedOf('records.list')).not.toContain('status');
  });
});

describe('describeAccess', () => {
  it('says who may call a procedure', () => {
    expect(describeAccess('public')).toBe('Access: anyone.');
    expect(describeAccess('admin')).toContain('platform administrators');
    expect(describeAccess({ capability: 'data.view' })).toBe(
      'Access: `data.view` in the workspace.'
    );
  });
});
