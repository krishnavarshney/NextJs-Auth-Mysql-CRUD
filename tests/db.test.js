import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mysql = require('mysql');

const GLOBAL_POOL_KEY = Symbol.for('nextjs-auth-mysql-crud.mysqlPool');
const DB_MODULE_URL = pathToFileURL(path.resolve(process.cwd(), 'lib/db.js')).href;

const ENV_KEYS = [
  'DB_HOST',
  'DB_PORT',
  'DB_USER',
  'DB_PASSWORD',
  'DB_NAME',
  'DB_CONNECTION_LIMIT',
  'DB_QUEUE_LIMIT',
  'DB_ACQUIRE_TIMEOUT',
  'DB_CONNECT_TIMEOUT',
  'DB_QUERY_TIMEOUT',
];

let reloadCounter = 0;

function snapshotEnv() {
  const snapshot = {};
  for (const key of ENV_KEYS) {
    snapshot[key] = process.env[key];
  }
  return snapshot;
}

function restoreEnv(snapshot) {
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = snapshot[key];
    }
  }
}

async function resetSingletonPool() {
  const existing = globalThis[GLOBAL_POOL_KEY];
  delete globalThis[GLOBAL_POOL_KEY];
  if (existing && typeof existing.end === 'function') {
    await new Promise((resolve) => {
      existing.end(() => resolve());
    });
  }
}

async function importFreshDbModule() {
  reloadCounter += 1;
  return import(`${DB_MODULE_URL}?reload=${reloadCounter}`);
}

function makePacket(seqId, payload) {
  const len = payload.length;
  const header = Buffer.from([len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, seqId & 0xff]);
  return Buffer.concat([header, payload]);
}

function makeHandshakePacket() {
  const version = Buffer.from('5.7.0-mock\0', 'utf8');
  const connId = Buffer.from([1, 0, 0, 0]);
  const salt1 = Buffer.alloc(8, 0x41);
  const filler = Buffer.from([0x00]);
  const capLow = Buffer.from([0xff, 0xf7]);
  const charset = Buffer.from([0x21]);
  const status = Buffer.from([0x02, 0x00]);
  const capHigh = Buffer.from([0x00, 0x00]);
  const authLen = Buffer.from([0x00]);
  const reserved = Buffer.alloc(10, 0x00);
  const salt2 = Buffer.concat([Buffer.alloc(12, 0x42), Buffer.from([0x00])]);

  const payload = Buffer.concat([
    Buffer.from([0x0a]),
    version,
    connId,
    salt1,
    filler,
    capLow,
    charset,
    status,
    capHigh,
    authLen,
    reserved,
    salt2,
  ]);

  return makePacket(0, payload);
}

function makeOkPacket(seqId) {
  return makePacket(seqId, Buffer.from([0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00]));
}

function startMockMysqlServer({ queryDelayMs = 0, stallQueries = false } = {}) {
  const sockets = new Set();
  const timers = new Set();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    let handshaked = false;
    let buffer = Buffer.alloc(0);

    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});

    socket.write(makeHandshakePacket());

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const packetLen = buffer[0] | (buffer[1] << 8) | (buffer[2] << 16);
        const seqId = buffer[3];
        if (buffer.length < 4 + packetLen) {
          break;
        }
        const payload = buffer.subarray(4, 4 + packetLen);
        buffer = buffer.subarray(4 + packetLen);

        if (!handshaked) {
          handshaked = true;
          socket.write(makeOkPacket(seqId + 1));
          continue;
        }

        const command = payload[0];
        if (command === 0x0e) {
          // COM_PING
          socket.write(makeOkPacket(seqId + 1));
        } else if (command === 0x01) {
          // COM_QUIT
          socket.end();
        } else if (command === 0x03) {
          // COM_QUERY
          if (stallQueries) {
            continue;
          }
          if (queryDelayMs > 0) {
            const timer = setTimeout(() => {
              timers.delete(timer);
              if (!socket.destroyed) {
                socket.write(makeOkPacket(seqId + 1));
              }
            }, queryDelayMs);
            timers.add(timer);
          } else {
            socket.write(makeOkPacket(seqId + 1));
          }
        }
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        port: address.port,
        async close() {
          for (const timer of timers) {
            clearTimeout(timer);
          }
          timers.clear();
          for (const socket of sockets) {
            socket.destroy();
          }
          sockets.clear();
          await new Promise((res) => server.close(() => res()));
        },
      });
    });
  });
}

test('reuses a single pool on globalThis across module reloads', async () => {
  const envSnapshot = snapshotEnv();
  const originalCreatePool = mysql.createPool;
  let createPoolCalls = 0;

  try {
    await resetSingletonPool();
    mysql.createPool = function wrappedCreatePool(config) {
      createPoolCalls += 1;
      return originalCreatePool.call(mysql, config);
    };

    const mod1 = await importFreshDbModule();
    const mod2 = await importFreshDbModule();
    const mod3 = await importFreshDbModule();

    assert.equal(createPoolCalls, 1, 'mysql.createPool should be called only once across reloads');
    assert.strictEqual(mod1.default, mod2.default);
    assert.strictEqual(mod2.default, mod3.default);
    assert.strictEqual(globalThis[GLOBAL_POOL_KEY], mod1.default);
  } finally {
    mysql.createPool = originalCreatePool;
    await resetSingletonPool();
    restoreEnv(envSnapshot);
  }
});

test('applies safe positive defaults and parses valid/invalid env overrides', async () => {
  const envSnapshot = snapshotEnv();

  try {
    await resetSingletonPool();
    process.env.DB_CONNECTION_LIMIT = '0';
    process.env.DB_QUEUE_LIMIT = '-10';
    process.env.DB_ACQUIRE_TIMEOUT = 'NaN';
    process.env.DB_CONNECT_TIMEOUT = '15.5';
    process.env.DB_QUERY_TIMEOUT = 'abc';

    const modInvalid = await importFreshDbModule();
    const invalidPool = modInvalid.default;

    assert.equal(invalidPool.config.waitForConnections, true);
    assert.equal(invalidPool.config.connectionLimit, 10);
    assert.equal(invalidPool.config.queueLimit, 50);
    assert.equal(invalidPool.config.acquireTimeout, 10000);
    assert.equal(invalidPool.config.connectionConfig.connectTimeout, 10000);

    await resetSingletonPool();
    process.env.DB_CONNECTION_LIMIT = '12';
    process.env.DB_QUEUE_LIMIT = '24';
    process.env.DB_ACQUIRE_TIMEOUT = '2500';
    process.env.DB_CONNECT_TIMEOUT = '3500';
    process.env.DB_QUERY_TIMEOUT = '4500';

    const modValid = await importFreshDbModule();
    const validPool = modValid.default;

    assert.equal(validPool.config.waitForConnections, true);
    assert.equal(validPool.config.connectionLimit, 12);
    assert.equal(validPool.config.queueLimit, 24);
    assert.equal(validPool.config.acquireTimeout, 2500);
    assert.equal(validPool.config.connectionConfig.connectTimeout, 3500);
  } finally {
    await resetSingletonPool();
    restoreEnv(envSnapshot);
  }
});

test('propagates default query timeout across string, options, and query() helper while preserving explicit timeouts', async () => {
  const envSnapshot = snapshotEnv();
  const originalCreatePool = mysql.createPool;
  const recordedCalls = [];

  try {
    await resetSingletonPool();
    process.env.DB_QUERY_TIMEOUT = '1234';

    mysql.createPool = function mockCreatePool() {
      return {
        config: {},
        query(sql, ...rest) {
          recordedCalls.push({ sql, rest });
          const cb = rest[rest.length - 1];
          if (typeof cb === 'function') {
            cb(null, [{ id: 1 }]);
          }
          return { sql };
        },
        end(cb) {
          if (typeof cb === 'function') cb();
        },
      };
    };

    const { default: pool, query } = await importFreshDbModule();

    // String + callback
    await new Promise((resolve, reject) => {
      pool.query('SELECT * FROM users', (err, rows) => {
        if (err) return reject(err);
        assert.deepEqual(rows, [{ id: 1 }]);
        resolve();
      });
    });

    // String + values + callback
    await new Promise((resolve, reject) => {
      pool.query('SELECT * FROM users WHERE id = ?', [1], (err, rows) => {
        if (err) return reject(err);
        assert.deepEqual(rows, [{ id: 1 }]);
        resolve();
      });
    });

    // Options object without timeout
    await new Promise((resolve, reject) => {
      pool.query({ sql: 'SELECT 1' }, (err) => (err ? reject(err) : resolve()));
    });

    // Options object with explicit timeout preserved
    await new Promise((resolve, reject) => {
      pool.query({ sql: 'SELECT 2', timeout: 555 }, (err) => (err ? reject(err) : resolve()));
    });

    // Exported query(sql, values) helper preserves [results] return shape
    const result = await query('SELECT * FROM users WHERE email = ?', ['a@b.com']);
    assert.deepEqual(result, [[{ id: 1 }]]);

    assert.equal(recordedCalls[0].sql.sql, 'SELECT * FROM users');
    assert.equal(recordedCalls[0].sql.timeout, 1234);
    assert.equal(recordedCalls[1].sql.sql, 'SELECT * FROM users WHERE id = ?');
    assert.equal(recordedCalls[1].sql.timeout, 1234);
    assert.deepEqual(recordedCalls[1].rest[0], [1]);
    assert.equal(recordedCalls[2].sql.sql, 'SELECT 1');
    assert.equal(recordedCalls[2].sql.timeout, 1234);
    assert.equal(recordedCalls[3].sql.sql, 'SELECT 2');
    assert.equal(recordedCalls[3].sql.timeout, 555);
    assert.equal(recordedCalls[4].sql.sql, 'SELECT * FROM users WHERE email = ?');
    assert.equal(recordedCalls[4].sql.timeout, 1234);
  } finally {
    mysql.createPool = originalCreatePool;
    await resetSingletonPool();
    restoreEnv(envSnapshot);
  }
});

test('rejects excess concurrent requests with POOL_ENQUEUELIMIT', async () => {
  const envSnapshot = snapshotEnv();
  const mockServer = await startMockMysqlServer({ queryDelayMs: 250 });

  try {
    await resetSingletonPool();
    process.env.DB_HOST = '127.0.0.1';
    process.env.DB_PORT = String(mockServer.port);
    process.env.DB_USER = 'test';
    process.env.DB_PASSWORD = 'secret';
    process.env.DB_NAME = 'testdb';
    process.env.DB_CONNECTION_LIMIT = '2';
    process.env.DB_QUEUE_LIMIT = '2';
    process.env.DB_ACQUIRE_TIMEOUT = '2000';
    process.env.DB_CONNECT_TIMEOUT = '2000';
    process.env.DB_QUERY_TIMEOUT = '2000';

    const { query } = await importFreshDbModule();

    // 2 active + 2 queued = 4 accepted; remaining 4 should fail with POOL_ENQUEUELIMIT
    const requests = Array.from({ length: 8 }, (_, idx) => query(`SELECT ${idx}`));
    const outcomes = await Promise.allSettled(requests);

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const queueLimitErrors = outcomes.filter(
      (o) => o.status === 'rejected' && o.reason && o.reason.code === 'POOL_ENQUEUELIMIT',
    );

    assert.equal(fulfilled.length, 4);
    assert.equal(queueLimitErrors.length, 4);
  } finally {
    await resetSingletonPool();
    await mockServer.close();
    restoreEnv(envSnapshot);
  }
});

test('rejects stalled queries with PROTOCOL_SEQUENCE_TIMEOUT via default DB_QUERY_TIMEOUT', async () => {
  const envSnapshot = snapshotEnv();
  const mockServer = await startMockMysqlServer({ stallQueries: true });

  try {
    await resetSingletonPool();
    process.env.DB_HOST = '127.0.0.1';
    process.env.DB_PORT = String(mockServer.port);
    process.env.DB_USER = 'test';
    process.env.DB_PASSWORD = 'secret';
    process.env.DB_NAME = 'testdb';
    process.env.DB_CONNECTION_LIMIT = '2';
    process.env.DB_QUEUE_LIMIT = '2';
    process.env.DB_ACQUIRE_TIMEOUT = '1000';
    process.env.DB_CONNECT_TIMEOUT = '1000';
    process.env.DB_QUERY_TIMEOUT = '120';

    const { query } = await importFreshDbModule();

    const startedAt = Date.now();
    await assert.rejects(
      () => query('SELECT SLEEP(10)'),
      (err) => err && err.code === 'PROTOCOL_SEQUENCE_TIMEOUT',
    );
    const elapsedMs = Date.now() - startedAt;

    assert.ok(elapsedMs >= 100 && elapsedMs < 1500, `Expected timeout around 120ms, got ${elapsedMs}ms`);
  } finally {
    await resetSingletonPool();
    await mockServer.close();
    restoreEnv(envSnapshot);
  }
});
