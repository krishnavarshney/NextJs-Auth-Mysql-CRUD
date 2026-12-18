const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { registerHooks } = require('node:module');
const jwt = require('jsonwebtoken');

// In-memory store simulating the MySQL `users` table with a UNIQUE constraint on `email`
const dbState = {
  users: [],
  nextId: 1,
  selectDelayMs: 0,
  reset() {
    this.users = [];
    this.nextId = 1;
    this.selectDelayMs = 0;
  },
};

const fakePool = {
  query(sql, values, cb) {
    if (typeof values === 'function') {
      cb = values;
      values = [];
    }

    const normalizedSql = sql.trim().toUpperCase();

    if (normalizedSql.startsWith('SELECT * FROM USERS WHERE EMAIL = ?')) {
      const [email] = values;
      setTimeout(() => {
        const match = dbState.users.filter((u) => u.email === email);
        cb(null, match);
      }, dbState.selectDelayMs);
      return;
    }

    if (normalizedSql.startsWith('INSERT INTO USERS')) {
      const [name, email, password] = values;
      const duplicate = dbState.users.find((u) => u.email === email);
      if (duplicate) {
        const err = new Error(`Duplicate entry '${email}' for key 'users.email'`);
        err.code = 'ER_DUP_ENTRY';
        err.errno = 1062;
        cb(err);
        return;
      }
      const id = dbState.nextId++;
      dbState.users.push({ id, name, email, password });
      cb(null, { insertId: id });
      return;
    }

    if (normalizedSql.startsWith('UPDATE USERS SET NAME = ?, PASSWORD = ? WHERE ID = ?')) {
      const [name, password, id] = values;
      const user = dbState.users.find((u) => String(u.id) === String(id));
      if (!user) {
        cb(null, { affectedRows: 0 });
        return;
      }
      user.name = name;
      user.password = password;
      cb(null, { affectedRows: 1 });
      return;
    }

    cb(new Error(`Unexpected SQL in test mock: ${sql}`));
  },
};

global.__TEST_FAKE_POOL__ = fakePool;

const projectRoot = path.resolve(__dirname, '..');
const dbModuleUrl = pathToFileURL(path.join(projectRoot, 'lib', 'db.js')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !path.extname(specifier) &&
      context.parentURL
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidate = path.resolve(parentDir, `${specifier}.js`);
      if (fs.existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === dbModuleUrl) {
      return {
        format: 'module',
        source: 'export default global.__TEST_FAKE_POOL__;',
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

function createMockRes() {
  const headers = {};
  const res = {
    statusCode: 200,
    body: undefined,
    headers,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

let signupHandler;
let userByIdHandler;

test.before(async () => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  signupHandler = (await import(pathToFileURL(path.join(projectRoot, 'pages/api/auth/signup.js')).href)).default;
  userByIdHandler = (await import(pathToFileURL(path.join(projectRoot, 'pages/api/auth/[id].js')).href)).default;
});

test.beforeEach(() => {
  dbState.reset();
});

test('POST /api/auth/signup rejects invalid email and 1-char password with HTTP 400', async () => {
  const res = createMockRes();
  await signupHandler(
    {
      method: 'POST',
      body: { name: 'x', email: 'not-an-email', password: 'a' },
    },
    res
  );

  assert.equal(res.statusCode, 400);
  assert.equal(dbState.users.length, 0);
});

test('POST /api/auth/signup rejects missing/non-object body and >72-byte password with HTTP 400', async () => {
  for (const body of [undefined, null, 'bad', []]) {
    const res = createMockRes();
    await signupHandler({ method: 'POST', body }, res);
    assert.equal(res.statusCode, 400);
  }

  const resLong = createMockRes();
  await signupHandler(
    {
      method: 'POST',
      body: {
        name: 'Valid Name',
        email: 'valid@example.com',
        password: 'A1' + 'x'.repeat(71),
      },
    },
    resLong
  );
  assert.equal(resLong.statusCode, 400);
  assert.equal(dbState.users.length, 0);
});

test('POST /api/auth/signup normalizes email and persists valid user with HTTP 201', async () => {
  const res = createMockRes();
  await signupHandler(
    {
      method: 'POST',
      body: {
        name: '  Alice Smith ',
        email: '  Alice@Example.COM ',
        password: 'Password1',
      },
    },
    res
  );

  assert.equal(res.statusCode, 201);
  assert.equal(dbState.users.length, 1);
  assert.equal(dbState.users[0].name, 'Alice Smith');
  assert.equal(dbState.users[0].email, 'alice@example.com');
  assert.ok(res.body.token);
});

test('POST /api/auth/signup handles concurrent identical signups by persisting 1 row and returning 201 + 409', async () => {
  // Force both requests to pass findByEmail before either inserts, exercising ER_DUP_ENTRY (1062)
  dbState.selectDelayMs = 20;

  const payload = {
    name: 'Race User',
    email: 'race@example.com',
    password: 'Password1',
  };

  const res1 = createMockRes();
  const res2 = createMockRes();

  await Promise.all([
    signupHandler({ method: 'POST', body: { ...payload } }, res1),
    signupHandler({ method: 'POST', body: { ...payload } }, res2),
  ]);

  const statuses = [res1.statusCode, res2.statusCode].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409]);
  assert.equal(dbState.users.length, 1);
  assert.equal(dbState.users[0].email, 'race@example.com');
});

function authHeadersFor(userId) {
  const token = jwt.sign({ userId }, process.env.JWT_SECRET);
  return { authorization: `Bearer ${token}` };
}

test('PUT /api/auth/[id] rejects empty password update with HTTP 400', async () => {
  dbState.users.push({
    id: 1,
    name: 'Existing User',
    email: 'existing@example.com',
    password: 'original-hashed-password',
  });

  const res = createMockRes();
  await userByIdHandler(
    {
      method: 'PUT',
      headers: authHeadersFor(1),
      query: { id: '1' },
      body: { name: 'x', password: '', confirmPassword: '' },
    },
    res
  );

  assert.equal(res.statusCode, 400);
  assert.equal(dbState.users[0].password, 'original-hashed-password');
});

test('PUT /api/auth/[id] rejects weak password, mismatched confirmPassword, and non-object body with HTTP 400', async () => {
  dbState.users.push({
    id: 1,
    name: 'Existing User',
    email: 'existing@example.com',
    password: 'original-hashed-password',
  });

  const invalidBodies = [
    undefined,
    null,
    'not-an-object',
    { name: 'Valid Name', password: 'weak', confirmPassword: 'weak' },
    { name: 'Valid Name', password: 'Password1', confirmPassword: 'Password2' },
    { name: 'Bad123', password: 'Password1', confirmPassword: 'Password1' },
    { name: 'Valid Name', password: 'A1' + 'x'.repeat(71), confirmPassword: 'A1' + 'x'.repeat(71) },
  ];

  for (const body of invalidBodies) {
    const res = createMockRes();
    await userByIdHandler({ method: 'PUT', headers: authHeadersFor(1), query: { id: '1' }, body }, res);
    assert.equal(res.statusCode, 400, `Expected 400 for body ${JSON.stringify(body)}`);
  }

  assert.equal(dbState.users[0].password, 'original-hashed-password');
});

test('PUT /api/auth/[id] updates user with valid name and matching strong password (HTTP 200)', async () => {
  dbState.users.push({
    id: 1,
    name: 'Existing User',
    email: 'existing@example.com',
    password: 'original-hashed-password',
  });

  const res = createMockRes();
  await userByIdHandler(
    {
      method: 'PUT',
      headers: authHeadersFor(1),
      query: { id: '1' },
      body: {
        name: '  Updated Name ',
        password: 'NewPassword1',
        confirmPassword: 'NewPassword1',
      },
    },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(dbState.users[0].name, 'Updated Name');
  assert.notEqual(dbState.users[0].password, 'original-hashed-password');
  assert.notEqual(dbState.users[0].password, 'NewPassword1');
});
