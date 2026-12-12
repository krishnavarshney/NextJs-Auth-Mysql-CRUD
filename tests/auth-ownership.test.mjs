import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bcrypt = require('bcrypt');
const mysql2 = require('mysql2');
const next = require('next');

function createMockMysqlServer(initialUsers) {
  const users = new Map(initialUsers.map((u) => [u.id, { ...u }]));
  const queryLog = [];
  const activeConnections = new Set();

  const server = mysql2.createServer((conn) => {
    activeConnections.add(conn);
    conn.on('close', () => activeConnections.delete(conn));
    conn.serverHandshake({
      protocolVersion: 10,
      serverVersion: '5.7.0-mock',
      connectionId: 1,
      statusFlags: 2,
      characterSet: 8,
      capabilityFlags: 0x0000f7df,
    });

    conn.on('query', (sql) => {
      conn.sequenceId = 1;
      queryLog.push(sql);

      // Match: SELECT * FROM users WHERE email = '...'
      let match = sql.match(/SELECT \* FROM users WHERE email = '([^']*)'/i);
      if (match) {
        const email = match[1];
        const found = [...users.values()].find((u) => u.email === email);
        const cols = [
          { catalog: 'def', schema: 'testdb', table: 'users', orgTable: 'users', name: 'id', orgName: 'id', characterSet: 63, columnLength: 11, columnType: 3, flags: 0, decimals: 0 },
          { catalog: 'def', schema: 'testdb', table: 'users', orgTable: 'users', name: 'name', orgName: 'name', characterSet: 33, columnLength: 100, columnType: 253, flags: 0, decimals: 0 },
          { catalog: 'def', schema: 'testdb', table: 'users', orgTable: 'users', name: 'email', orgName: 'email', characterSet: 33, columnLength: 50, columnType: 253, flags: 0, decimals: 0 },
          { catalog: 'def', schema: 'testdb', table: 'users', orgTable: 'users', name: 'password', orgName: 'password', characterSet: 33, columnLength: 255, columnType: 253, flags: 0, decimals: 0 },
        ];
        conn.writeTextResult(found ? [found] : [], cols);
        return;
      }

      // Match: SELECT id, name, email FROM users WHERE id = ...
      match = sql.match(/SELECT\s+id,\s*name,\s*email\s+FROM users WHERE id = '?(\d+)'?/i);
      if (match) {
        const id = Number(match[1]);
        const found = users.get(id);
        const cols = [
          { catalog: 'def', schema: 'testdb', table: 'users', orgTable: 'users', name: 'id', orgName: 'id', characterSet: 63, columnLength: 11, columnType: 3, flags: 0, decimals: 0 },
          { catalog: 'def', schema: 'testdb', table: 'users', orgTable: 'users', name: 'name', orgName: 'name', characterSet: 33, columnLength: 100, columnType: 253, flags: 0, decimals: 0 },
          { catalog: 'def', schema: 'testdb', table: 'users', orgTable: 'users', name: 'email', orgName: 'email', characterSet: 33, columnLength: 50, columnType: 253, flags: 0, decimals: 0 },
        ];
        const row = found ? [{ id: found.id, name: found.name, email: found.email }] : [];
        conn.writeTextResult(row, cols);
        return;
      }

      // Match: UPDATE users SET name = '...', password = '...' WHERE id = ...
      match = sql.match(/UPDATE users SET name = '([^']*)', password = '([^']*)' WHERE id = '?(\d+)'?/i);
      if (match) {
        const [, name, password, rawId] = match;
        const id = Number(rawId);
        const existing = users.get(id);
        if (existing) {
          existing.name = name;
          existing.password = password;
          conn.writeOk({ affectedRows: 1 });
        } else {
          conn.writeOk({ affectedRows: 0 });
        }
        return;
      }

      // Match: DELETE FROM users WHERE id = ...
      match = sql.match(/DELETE FROM users WHERE id = '?(\d+)'?/i);
      if (match) {
        const id = Number(match[1]);
        const deleted = users.delete(id);
        conn.writeOk({ affectedRows: deleted ? 1 : 0 });
        return;
      }

      conn.writeOk({ affectedRows: 0 });
    });

    conn.on('error', () => {
      // Ignore client disconnects during teardown
    });
  });

  return {
    server,
    users,
    queryLog,
    getPort() {
      return server._server.address().port;
    },
    async close() {
      for (const conn of activeConnections) {
        if (conn.stream) {
          conn.stream.destroy();
        }
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('session and object ownership enforcement', async (t) => {
  const aliceHash = await bcrypt.hash('AlicePass123', 4);
  const bobHash = await bcrypt.hash('BobPass123', 4);

  const mockDb = createMockMysqlServer([
    { id: 1, name: 'Alice', email: 'alice@example.test', password: aliceHash },
    { id: 2, name: 'Bob', email: 'bob@example.test', password: bobHash },
  ]);

  await new Promise((resolve) => mockDb.server.listen(0, '127.0.0.1', resolve));
  const dbPort = mockDb.getPort();
  t.after(async () => {
    await mockDb.close();
  });

  process.env.DB_HOST = '127.0.0.1';
  process.env.DB_PORT = String(dbPort);
  process.env.DB_USER = 'root';
  process.env.DB_PASSWORD = 'password';
  process.env.DB_NAME = 'testdb';
  process.env.JWT_SECRET = 'test-jwt-secret-for-ownership-checks';

  const projectDir = process.cwd();
  const hasBuild = fs.existsSync(path.join(projectDir, '.next', 'BUILD_ID'));
  const app = next({ dev: !hasBuild, dir: projectDir });
  await app.prepare();

  const handle = app.getRequestHandler();
  const httpServer = http.createServer((req, res) => handle(req, res));
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  t.after(async () => {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
    await app.close();
  });

  // Authenticate as User 1 (Alice)
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'alice@example.test', password: 'AlicePass123' }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = await loginRes.json();
  assert.ok(token, 'Expected JWT token from login');

  await t.test('rejects unauthenticated requests with 401', async () => {
    const getRes = await fetch(`${baseUrl}/api/auth/1`);
    assert.equal(getRes.status, 401);

    const putRes = await fetch(`${baseUrl}/api/auth/1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'NoAuth', password: 'Password1', confirmPassword: 'Password1' }),
    });
    assert.equal(putRes.status, 401);

    const delRes = await fetch(`${baseUrl}/api/auth/1`, { method: 'DELETE' });
    assert.equal(delRes.status, 401);

    const usersRes = await fetch(`${baseUrl}/api/auth/users`);
    assert.equal(usersRes.status, 401);
  });

  await t.test('rejects invalid bearer token with 401', async () => {
    const res = await fetch(`${baseUrl}/api/auth/1`, {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(res.status, 401);
  });

  await t.test('rejects non-numeric or non-positive user IDs with 400', async () => {
    for (const badId of ['abc', '0', '-1', '1.5', '1abc']) {
      const res = await fetch(`${baseUrl}/api/auth/${badId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 400, `Expected 400 for id=${badId}`);
    }
  });

  await t.test('rejects cross-user GET, PUT, and DELETE with 403 without touching DB', async () => {
    const queriesBefore = mockDb.queryLog.length;

    const getRes = await fetch(`${baseUrl}/api/auth/2`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(getRes.status, 403);

    const putRes = await fetch(`${baseUrl}/api/auth/2`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'cross-user-marker',
        password: 'MarkerPass1',
        confirmPassword: 'MarkerPass1',
      }),
    });
    assert.equal(putRes.status, 403);

    const delRes = await fetch(`${baseUrl}/api/auth/2`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 403);

    assert.equal(mockDb.queryLog.length, queriesBefore, 'Cross-user requests must not execute DB queries');
    assert.equal(mockDb.users.get(2)?.name, 'Bob', 'User 2 must remain unmodified');
  });

  await t.test('returns only the authenticated user without password on GET /api/auth/users', async () => {
    const res = await fetch(`${baseUrl}/api/auth/users`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(Array.isArray(body.users), true);
    assert.equal(body.users.length, 1);
    assert.deepEqual(body.users[0], {
      id: 1,
      name: 'Alice',
      email: 'alice@example.test',
    });
    assert.equal('password' in body.users[0], false);
  });

  await t.test('allows authenticated user to read, update, and delete own account and strips password', async () => {
    // Self GET
    const getRes = await fetch(`${baseUrl}/api/auth/1`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.deepEqual(getBody.user, {
      id: 1,
      name: 'Alice',
      email: 'alice@example.test',
    });
    assert.equal('password' in getBody.user, false);

    // Self PUT
    const putRes = await fetch(`${baseUrl}/api/auth/1`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Alice Updated',
        password: 'NewAlicePass1',
        confirmPassword: 'NewAlicePass1',
      }),
    });
    assert.equal(putRes.status, 200);
    assert.equal(mockDb.users.get(1)?.name, 'Alice Updated');

    // Unsupported method includes DELETE in Allow header
    const postRes = await fetch(`${baseUrl}/api/auth/1`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(postRes.status, 405);
    const allowHeader = postRes.headers.get('allow') || '';
    assert.ok(allowHeader.includes('GET') && allowHeader.includes('PUT') && allowHeader.includes('DELETE'));

    // Self DELETE
    const delRes = await fetch(`${baseUrl}/api/auth/1`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 200);
    assert.equal(mockDb.users.has(1), false);
    assert.equal(mockDb.users.has(2), true);
  });
});
