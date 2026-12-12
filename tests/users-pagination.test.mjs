import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import module from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const userModelPath = path.join(repoRoot, 'lib', 'models', 'user.js');
const usersApiPath = path.join(repoRoot, 'pages', 'api', 'auth', 'users.js');
const sessionMiddlewarePath = path.join(repoRoot, 'middleware', 'session.js');
const userModelUrl = pathToFileURL(userModelPath).href;
const usersApiUrl = pathToFileURL(usersApiPath).href;
const sessionMiddlewareUrl = pathToFileURL(sessionMiddlewarePath).href;

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-pagination';
const require = module.createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

// In-memory mock MySQL pool that records executed SQL queries and values
let seededUsers = [];
let recordedQueries = [];
let nextQueryError = null;

function executeMockSql(sql, valuesOrCallback, maybeCallback) {
  const callback =
    typeof valuesOrCallback === 'function' ? valuesOrCallback : maybeCallback;
  const values = Array.isArray(valuesOrCallback) ? valuesOrCallback : [];

  recordedQueries.push({ sql, values });

  if (nextQueryError) {
    const err = nextQueryError;
    nextQueryError = null;
    callback(err);
    return;
  }

  // Enforce that our mock faithfully simulates SQL LIMIT / WHERE id > ? / WHERE id = ? / ORDER BY id ASC
  const normalized = sql.trim().replace(/\s+/g, ' ');
  let rows = [...seededUsers];

  const whereGtMatch = normalized.match(/WHERE id > \?/i);
  const whereEqMatch = normalized.match(/WHERE id = \?/i);
  const orderAscMatch = normalized.match(/ORDER BY id ASC/i);
  const limitMatch = normalized.match(/LIMIT \?/i);
  const selectSafeCols = /SELECT id,\s*name,\s*email FROM users/i.test(normalized);

  let paramIdx = 0;
  if (whereGtMatch) {
    const cursorVal = values[paramIdx++];
    rows = rows.filter((u) => u.id > cursorVal);
  } else if (whereEqMatch) {
    const idVal = values[paramIdx++];
    rows = rows.filter((u) => u.id === idVal);
  }
  if (orderAscMatch) {
    rows.sort((a, b) => a.id - b.id);
  }
  if (limitMatch) {
    const limitVal = values[paramIdx++];
    rows = rows.slice(0, limitVal);
  }
  if (selectSafeCols) {
    rows = rows.map(({ id, name, email }) => ({ id, name, email }));
  }

  callback(null, rows);
}

globalThis.__TEST_DB_POOL__ = {
  query: executeMockSql,
};

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../db') {
      return { url: 'mock://db', shortCircuit: true };
    }
    if (specifier === '../../../lib/models/user') {
      return { url: userModelUrl, shortCircuit: true };
    }
    if (specifier === '../../../middleware/session') {
      return { url: sessionMiddlewareUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://db') {
      return {
        format: 'module',
        source: 'export default globalThis.__TEST_DB_POOL__;',
        shortCircuit: true,
      };
    }
    if (url === userModelUrl || url === usersApiUrl || url === sessionMiddlewareUrl) {
      const filePath = fileURLToPath(url);
      return {
        format: 'module',
        source: fs.readFileSync(filePath, 'utf8'),
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { default: User, DEFAULT_USERS_LIMIT, MAX_USERS_LIMIT } = await import(
  userModelUrl
);
const { default: usersHandler } = await import(usersApiUrl);

function makeUsers(count, idStep = 1) {
  return Array.from({ length: count }, (_, idx) => {
    const id = (idx + 1) * idStep;
    return {
      id,
      name: `User ${id}`,
      email: `user${id}@example.com`,
      password: 'hashed-password',
    };
  });
}

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

function createAuthHeaders(userId = 1) {
  const token = jwt.sign({ userId }, process.env.JWT_SECRET);
  return { authorization: `Bearer ${token}` };
}

test.beforeEach(() => {
  seededUsers = [];
  recordedQueries = [];
  nextQueryError = null;
});

test('User.fetchUsers always executes parameterized ORDER BY id ASC LIMIT ? query (regression test)', async () => {
  seededUsers = makeUsers(120);

  const result = await User.fetchUsers();

  assert.equal(recordedQueries.length, 1);
  const { sql, values } = recordedQueries[0];

  // Regression guard: fails immediately if LIMIT or ORDER BY id ASC is removed
  assert.match(sql, /ORDER BY id ASC/i, 'Query must order by id ASC');
  assert.match(sql, /LIMIT \?/i, 'Query must include a parameterized LIMIT ? clause');
  assert.notEqual(
    sql.trim().toLowerCase(),
    'select * from users',
    'Must never issue an unbounded SELECT * FROM users'
  );
  assert.deepEqual(values, [DEFAULT_USERS_LIMIT + 1]);

  assert.equal(result.users.length, DEFAULT_USERS_LIMIT);
  assert.deepEqual(result.pagination, {
    limit: DEFAULT_USERS_LIMIT,
    nextCursor: 25,
    hasMore: true,
  });
});

test('User.fetchUsers uses WHERE id > ? when cursor is provided and handles exact-multiple boundary', async () => {
  seededUsers = makeUsers(50);

  const page1 = await User.fetchUsers({ limit: 25 });
  assert.equal(page1.users.length, 25);
  assert.equal(page1.pagination.hasMore, true);
  assert.equal(page1.pagination.nextCursor, 25);

  const page2 = await User.fetchUsers({ cursor: 25, limit: 25 });
  assert.equal(recordedQueries.length, 2);
  assert.match(recordedQueries[1].sql, /WHERE id > \? ORDER BY id ASC LIMIT \?/i);
  assert.deepEqual(recordedQueries[1].values, [25, 26]);

  assert.equal(page2.users.length, 25);
  assert.equal(page2.users[0].id, 26);
  assert.equal(page2.users[24].id, 50);
  assert.equal(page2.pagination.hasMore, false);
  assert.equal(page2.pagination.nextCursor, null);
});

test('User.fetchUsers handles empty table and clamps limit to MAX_USERS_LIMIT', async () => {
  seededUsers = [];
  const empty = await User.fetchUsers();
  assert.deepEqual(empty, {
    users: [],
    pagination: {
      limit: DEFAULT_USERS_LIMIT,
      nextCursor: null,
      hasMore: false,
    },
  });

  seededUsers = makeUsers(200);
  const clamped = await User.fetchUsers({ limit: 500 });
  assert.equal(clamped.users.length, MAX_USERS_LIMIT);
  assert.equal(clamped.pagination.limit, MAX_USERS_LIMIT);
  assert.equal(clamped.pagination.hasMore, true);
  assert.equal(clamped.pagination.nextCursor, 100);
  assert.deepEqual(recordedQueries[1].values, [MAX_USERS_LIMIT + 1]);
});

test('User.fetchUsers traverses all pages with gaps without duplicates or skipped rows', async () => {
  // Sparse primary keys (3, 6, 9, ..., 186) to simulate deleted rows
  seededUsers = makeUsers(62, 3);

  const collectedIds = [];
  let cursor = null;
  let pages = 0;

  while (true) {
    const page = await User.fetchUsers({ cursor, limit: 25 });
    pages += 1;
    assert.ok(page.users.length <= 25);
    collectedIds.push(...page.users.map((u) => u.id));
    if (!page.pagination.hasMore) {
      assert.equal(page.pagination.nextCursor, null);
      break;
    }
    assert.equal(
      page.pagination.nextCursor,
      page.users[page.users.length - 1].id
    );
    cursor = page.pagination.nextCursor;
  }

  assert.equal(pages, 3);
  assert.deepEqual(
    collectedIds,
    seededUsers.map((u) => u.id)
  );
  assert.equal(new Set(collectedIds).size, seededUsers.length);
});

test('GET /api/auth/users requires authentication and returns only the authenticated user with pagination metadata', async () => {
  seededUsers = makeUsers(60);

  const unauthRes = createMockRes();
  await usersHandler({ method: 'GET', headers: {}, query: {} }, unauthRes);
  assert.equal(unauthRes.statusCode, 401);

  const req = { method: 'GET', headers: createAuthHeaders(1), query: {} };
  const res = createMockRes();

  await usersHandler(req, res);

  assert.equal(res.statusCode, 200);
  assert.ok(Array.isArray(res.body.users));
  assert.equal(res.body.users.length, 1);
  assert.deepEqual(res.body.users[0], {
    id: 1,
    name: 'User 1',
    email: 'user1@example.com',
  });
  assert.equal('password' in res.body.users[0], false);
  assert.deepEqual(res.body.pagination, {
    limit: 25,
    nextCursor: null,
    hasMore: false,
  });
});

test('GET /api/auth/users clamps limit=500 to 100 in pagination metadata', async () => {
  seededUsers = makeUsers(150);
  const req = { method: 'GET', headers: createAuthHeaders(1), query: { limit: '500' } };
  const res = createMockRes();

  await usersHandler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.users.length, 1);
  assert.deepEqual(res.body.pagination, {
    limit: 100,
    nextCursor: null,
    hasMore: false,
  });
});

test('GET /api/auth/users returns HTTP 400 for invalid limit or cursor values', async () => {
  seededUsers = makeUsers(30);
  const headers = createAuthHeaders(1);

  const invalidLimits = ['0', '-5', 'abc', '1.5', '', '10abc', ['10', '20']];
  for (const limit of invalidLimits) {
    const res = createMockRes();
    await usersHandler({ method: 'GET', headers, query: { limit } }, res);
    assert.equal(res.statusCode, 400, `Expected 400 for limit=${JSON.stringify(limit)}`);
    assert.ok(res.body.error);
  }

  const invalidCursors = ['0', '-1', 'xyz', '2.5', '', '5px', ['1', '2']];
  for (const cursor of invalidCursors) {
    const res = createMockRes();
    await usersHandler({ method: 'GET', headers, query: { cursor } }, res);
    assert.equal(res.statusCode, 400, `Expected 400 for cursor=${JSON.stringify(cursor)}`);
    assert.ok(res.body.error);
  }

  // No DB queries should have been executed for invalid parameters
  assert.equal(recordedQueries.length, 0);
});

test('GET /api/auth/users handles valid cursor and returns 500 on DB failure', async () => {
  seededUsers = makeUsers(30);
  const headers = createAuthHeaders(26);

  const resOk = createMockRes();
  await usersHandler({ method: 'GET', headers, query: { cursor: '25', limit: '25' } }, resOk);
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.body.users.length, 1);
  assert.equal(resOk.body.users[0].id, 26);
  assert.deepEqual(resOk.body.pagination, {
    limit: 25,
    nextCursor: null,
    hasMore: false,
  });

  const resPastCursor = createMockRes();
  await usersHandler({ method: 'GET', headers, query: { cursor: '26', limit: '25' } }, resPastCursor);
  assert.equal(resPastCursor.statusCode, 200);
  assert.deepEqual(resPastCursor.body.users, []);
  assert.deepEqual(resPastCursor.body.pagination, {
    limit: 25,
    nextCursor: null,
    hasMore: false,
  });

  nextQueryError = new Error('DB connection lost');
  const resErr = createMockRes();
  await usersHandler({ method: 'GET', headers, query: {} }, resErr);
  assert.equal(resErr.statusCode, 500);
  assert.equal(resErr.body.error, 'An error occurred while fetching users');
});
