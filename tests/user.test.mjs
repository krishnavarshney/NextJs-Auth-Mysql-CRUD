import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const BCRYPT_HASH_60_BYTES = '$2b$10$abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ1';

let queryStub = () => {
  throw new Error('pool.query stub not configured');
};

globalThis.__userTestMockPool = {
  query(...args) {
    return queryStub(...args);
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../db') {
      return { url: 'mock:user-test-db', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock:user-test-db') {
      return {
        format: 'module',
        source: 'export default globalThis.__userTestMockPool;',
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { default: User } = await import('../lib/models/user.js');

function projectRowBySql(row, sql) {
  if (/^SELECT\s+\*\s+FROM\s+users\b/i.test(sql.trim())) {
    return { ...row };
  }
  const match = sql.trim().match(/^SELECT\s+(.+?)\s+FROM\s+users\b/i);
  assert.ok(match, `Unexpected SQL query: ${sql}`);
  const columns = match[1].split(',').map((col) => col.trim());
  const projected = {};
  for (const col of columns) {
    projected[col] = row[col];
  }
  return projected;
}

test('User.findById selects only id, name, email and omits password', async () => {
  const dbRow = {
    id: 42,
    name: 'Alice',
    email: 'alice@example.com',
    password: BCRYPT_HASH_60_BYTES,
  };
  let capturedSql = null;
  let capturedValues = null;

  queryStub = (sql, values, callback) => {
    capturedSql = sql;
    capturedValues = values;
    callback(null, [projectRowBySql(dbRow, sql)]);
  };

  const user = await User.findById(42);

  assert.equal(capturedSql, 'SELECT id, name, email FROM users WHERE id = ?');
  assert.deepEqual(capturedValues, [42]);
  assert.deepEqual(user, { id: 42, name: 'Alice', email: 'alice@example.com' });
  assert.equal('password' in user, false);
});

test('User.findById resolves undefined when user does not exist', async () => {
  queryStub = (_sql, _values, callback) => {
    callback(null, []);
  };

  const user = await User.findById(999);
  assert.equal(user, undefined);
});

test('User.findById rejects when pool.query returns an error', async () => {
  const dbError = new Error('DB connection lost');
  queryStub = (_sql, _values, callback) => {
    callback(dbError);
  };

  await assert.rejects(() => User.findById(1), dbError);
});

test('User.fetchUsers selects only id, name, email and omits password', async () => {
  const dbRows = [
    { id: 1, name: 'Alice', email: 'alice@example.com', password: BCRYPT_HASH_60_BYTES },
    { id: 2, name: 'Bob', email: 'bob@example.com', password: BCRYPT_HASH_60_BYTES },
  ];
  let capturedSql = null;

  queryStub = (sql, callback) => {
    capturedSql = sql;
    callback(null, dbRows.map((row) => projectRowBySql(row, sql)));
  };

  const users = await User.fetchUsers();

  assert.equal(capturedSql, 'SELECT id, name, email FROM users');
  assert.deepEqual(users, [
    { id: 1, name: 'Alice', email: 'alice@example.com' },
    { id: 2, name: 'Bob', email: 'bob@example.com' },
  ]);
  for (const user of users) {
    assert.equal('password' in user, false);
  }
});

test('User.fetchUsers resolves an empty array when no users exist', async () => {
  queryStub = (_sql, callback) => {
    callback(null, []);
  };

  const users = await User.fetchUsers();
  assert.deepEqual(users, []);
});

test('User.fetchUsers rejects when pool.query returns an error', async () => {
  const dbError = new Error('DB timeout');
  queryStub = (_sql, callback) => {
    callback(dbError);
  };

  await assert.rejects(() => User.fetchUsers(), dbError);
});

test('User.findByEmail still selects password for login verification', async () => {
  const dbRow = {
    id: 7,
    name: 'Charlie',
    email: 'charlie@example.com',
    password: BCRYPT_HASH_60_BYTES,
  };
  let capturedSql = null;
  let capturedValues = null;

  queryStub = (sql, values, callback) => {
    capturedSql = sql;
    capturedValues = values;
    callback(null, [projectRowBySql(dbRow, sql)]);
  };

  const user = await User.findByEmail('charlie@example.com');

  assert.equal(capturedSql, 'SELECT * FROM users WHERE email = ?');
  assert.deepEqual(capturedValues, ['charlie@example.com']);
  assert.equal(user.password, BCRYPT_HASH_60_BYTES);
});

test('public column projection saves 74 JSON bytes per user across endpoints', async () => {
  assert.equal(Buffer.byteLength(BCRYPT_HASH_60_BYTES, 'utf8'), 60);

  const makeRow = (i) => ({
    id: i,
    name: `User ${i}`,
    email: `user${i}@example.com`,
    password: BCRYPT_HASH_60_BYTES,
  });

  const fullRow = makeRow(1);
  queryStub = (sql, values, callback) => {
    callback(null, [projectRowBySql(fullRow, sql)]);
  };
  const publicUser = await User.findById(1);

  const checkAuthBefore = Buffer.byteLength(JSON.stringify({ message: 'Authenticated', user: fullRow }), 'utf8');
  const checkAuthAfter = Buffer.byteLength(JSON.stringify({ message: 'Authenticated', user: publicUser }), 'utf8');
  assert.equal(checkAuthBefore - checkAuthAfter, 74);

  const singleIdBefore = Buffer.byteLength(JSON.stringify({ user: fullRow }), 'utf8');
  const singleIdAfter = Buffer.byteLength(JSON.stringify({ user: publicUser }), 'utf8');
  assert.equal(singleIdBefore - singleIdAfter, 74);

  for (const count of [1, 100, 1000]) {
    const fullRows = Array.from({ length: count }, (_, idx) => makeRow(idx + 1));
    queryStub = (sql, callback) => {
      callback(null, fullRows.map((row) => projectRowBySql(row, sql)));
    };
    const publicRows = await User.fetchUsers();

    const usersBefore = Buffer.byteLength(JSON.stringify({ users: fullRows }), 'utf8');
    const usersAfter = Buffer.byteLength(JSON.stringify({ users: publicRows }), 'utf8');
    assert.equal(usersBefore - usersAfter, 74 * count);
  }
});
