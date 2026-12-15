import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const userId = '00000000-0000-4000-8000-000000000001';
const replacementUserId = '00000000-0000-4000-8000-000000000002';
const deletedPropertyId = '00000000-0000-4000-8000-000000000010';
const handedOffPropertyId = '00000000-0000-4000-8000-000000000011';
const deletedScanPaths = [
  `${deletedPropertyId}/00000000-0000-4000-8000-000000000020.glb`,
  `${deletedPropertyId}/00000000-0000-4000-8000-000000000021.glb`,
];
const handedOffScanPath = `${handedOffPropertyId}/00000000-0000-4000-8000-000000000022.glb`;

const calls = [];
const events = [];

const execute = (query, mode) => {
  calls.push({
    kind: 'database',
    table: query.table,
    operation: query.operation,
    filters: [...query.filters],
    payload: query.payload,
    mode,
  });
  events.push(`${query.operation}:${query.table}`);
  const filter = (name) => query.filters.find(([key]) => key === name)?.[1];

  if (query.table === 'properties' && query.operation === 'select') {
    return {
      data: [
        { id: deletedPropertyId, household_id: null, image_url: null },
        {
          id: handedOffPropertyId,
          household_id: '00000000-0000-4000-8000-000000000030',
          image_url: null,
        },
      ],
      error: null,
    };
  }
  if (
    query.table === 'property_collaborators' &&
    query.operation === 'select'
  ) {
    return {
      data:
        filter('property_id') === handedOffPropertyId
          ? { user_id: replacementUserId }
          : null,
      error: null,
    };
  }
  if (query.table === 'property_scans' && query.operation === 'select') {
    return {
      data:
        filter('property_id') === deletedPropertyId
          ? deletedScanPaths.map((storage_path) => ({ storage_path }))
          : [{ storage_path: handedOffScanPath }],
      error: null,
    };
  }
  if (query.table === 'areas' && query.operation === 'select') {
    return { data: [], error: null };
  }
  if (query.table === 'households' && query.operation === 'insert') {
    return {
      data: { id: '00000000-0000-4000-8000-000000000031' },
      error: null,
    };
  }
  return { data: mode === 'single' ? {} : [], error: null };
};

class QueryBuilder {
  constructor(table) {
    this.table = table;
    this.operation = 'select';
    this.filters = [];
    this.payload = undefined;
  }
  select() {
    if (!this.operation) this.operation = 'select';
    return this;
  }
  insert(payload) {
    this.operation = 'insert';
    this.payload = payload;
    return this;
  }
  update(payload) {
    this.operation = 'update';
    this.payload = payload;
    return this;
  }
  delete() {
    this.operation = 'delete';
    return this;
  }
  eq(name, value) {
    this.filters.push([name, value]);
    return this;
  }
  neq(name, value) {
    this.filters.push([`not:${name}`, value]);
    return this;
  }
  in(name, value) {
    this.filters.push([`in:${name}`, value]);
    return this;
  }
  or(value) {
    this.filters.push(['or', value]);
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  maybeSingle() {
    return Promise.resolve(execute(this, 'maybeSingle'));
  }
  single() {
    return Promise.resolve(execute(this, 'single'));
  }
  then(resolve, reject) {
    return Promise.resolve(execute(this, 'many')).then(resolve, reject);
  }
}

const removed = [];
const deletedUsers = [];
const adminClient = {
  from: (table) => new QueryBuilder(table),
  storage: {
    from: (bucket) => ({
      remove: async (paths) => {
        removed.push({ bucket, paths });
        events.push(`remove:${bucket}`);
        return { error: null };
      },
    }),
  },
  auth: {
    admin: {
      deleteUser: async (value) => {
        deletedUsers.push(value);
        return { error: null };
      },
    },
  },
};
const userClient = {
  auth: {
    getUser: async () => ({ data: { user: { id: userId } }, error: null }),
  },
};

let handler;
const dependencies = {
  'https://deno.land/std@0.224.0/http/server.ts': {
    serve: (fn) => (handler = fn),
  },
  'https://esm.sh/@supabase/supabase-js@2': {
    createClient: (_url, _key, options) =>
      options?.global ? userClient : adminClient,
  },
  '../_shared/cors.ts': {
    corsHeaders: {},
    jsonResponse: (body, status = 200) =>
      new Response(JSON.stringify(body), { status }),
    jsonError: (status, error) =>
      new Response(JSON.stringify({ error }), { status }),
  },
};
const source = await readFile(
  new URL('../supabase/functions/delete-account/index.ts', import.meta.url),
  'utf8',
);
vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText,
  {
    exports: {},
    Request,
    Response,
    Set,
    Error,
    console,
    Deno: { env: { get: () => 'offline-value' } },
    require: (path) => {
      assert.ok(path in dependencies, path);
      return dependencies[path];
    },
  },
);

const response = await handler(
  new Request('https://offline.invalid/delete-account', {
    method: 'POST',
    headers: { Authorization: 'Bearer valid' },
  }),
);
assert.equal(response.status, 200);
assert.deepEqual(await response.json(), { deleted: true });
assert.deepEqual(JSON.parse(JSON.stringify(removed)), [
  { bucket: 'scans', paths: deletedScanPaths },
]);
assert.deepEqual(deletedUsers, [userId]);

const scanReads = calls.filter(
  (call) => call.table === 'property_scans' && call.operation === 'select',
);
assert.equal(scanReads.length, 1, 'only a property being deleted is scanned');
assert.deepEqual(scanReads[0].filters, [['property_id', deletedPropertyId]]);
assert.ok(
  events.indexOf('remove:scans') < events.indexOf('delete:properties'),
  'scan storage cleanup completes before property metadata is deleted',
);
assert.equal(
  removed[0].paths.includes(handedOffScanPath),
  false,
  'a handed-off property keeps its scan object',
);
assert.ok(
  calls.some(
    (call) =>
      call.table === 'properties' &&
      call.operation === 'update' &&
      call.filters.some(
        ([name, value]) => name === 'id' && value === handedOffPropertyId,
      ),
  ),
  'the replacement owner receives the handed-off property',
);
assert.ok(
  calls.some(
    (call) =>
      call.table === 'properties' &&
      call.operation === 'delete' &&
      call.filters.some(
        ([name, value]) => name === 'id' && value === deletedPropertyId,
      ),
  ),
  'the unshared property is deleted after its scan paths are collected',
);

console.log(
  'Delete account passed: deleted-property scan objects are removed while handed-off property scans are retained.',
);
