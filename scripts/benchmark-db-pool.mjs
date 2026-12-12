import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mysql = require('mysql');

const GLOBAL_POOL_KEY = Symbol.for('nextjs-auth-mysql-crud.mysqlPool');
const DB_MODULE_URL = pathToFileURL(path.resolve(process.cwd(), 'lib/db.js')).href;

function makePacket(seqId, payload) {
  const len = payload.length;
  const header = Buffer.from([len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, seqId & 0xff]);
  return Buffer.concat([header, payload]);
}

function makeHandshakePacket() {
  const payload = Buffer.concat([
    Buffer.from([0x0a]),
    Buffer.from('5.7.0-bench\0', 'utf8'),
    Buffer.from([1, 0, 0, 0]),
    Buffer.alloc(8, 0x41),
    Buffer.from([0x00, 0xff, 0xf7, 0x21, 0x02, 0x00, 0x00, 0x00, 0x00]),
    Buffer.alloc(10, 0x00),
    Buffer.alloc(12, 0x42),
    Buffer.from([0x00]),
  ]);
  return makePacket(0, payload);
}

function makeOkPacket(seqId) {
  return makePacket(seqId, Buffer.from([0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00]));
}

function startSlowMockMysqlServer({ queryDelayMs }) {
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
        if (buffer.length < 4 + packetLen) break;
        const payload = buffer.subarray(4, 4 + packetLen);
        buffer = buffer.subarray(4 + packetLen);

        if (!handshaked) {
          handshaked = true;
          socket.write(makeOkPacket(seqId + 1));
          continue;
        }

        const command = payload[0];
        if (command === 0x0e) {
          socket.write(makeOkPacket(seqId + 1));
        } else if (command === 0x01) {
          socket.end();
        } else if (command === 0x03) {
          const timer = setTimeout(() => {
            timers.delete(timer);
            if (!socket.destroyed) {
              socket.write(makeOkPacket(seqId + 1));
            }
          }, queryDelayMs);
          timers.add(timer);
        }
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        async close() {
          for (const t of timers) clearTimeout(t);
          timers.clear();
          for (const s of sockets) s.destroy();
          sockets.clear();
          await new Promise((res) => server.close(() => res()));
        },
      });
    });
  });
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function runPoolWorkload({ pool, concurrency, label }) {
  let peakQueueDepth = 0;
  pool.on('enqueue', () => {
    const depth = pool._connectionQueue ? pool._connectionQueue.length : 0;
    if (depth > peakQueueDepth) {
      peakQueueDepth = depth;
    }
  });

  const failureLatencies = [];
  const successLatencies = [];
  const errorCounts = {};

  const jobs = Array.from({ length: concurrency }, (_, i) => {
    const start = performance.now();
    return new Promise((resolve) => {
      pool.query(`SELECT ${i}`, (err) => {
        const elapsed = performance.now() - start;
        if (err) {
          failureLatencies.push(elapsed);
          const code = err.code || 'UNKNOWN';
          errorCounts[code] = (errorCounts[code] || 0) + 1;
        } else {
          successLatencies.push(elapsed);
        }
        resolve();
      });
    });
  });

  await Promise.all(jobs);

  return {
    label,
    concurrency,
    peakQueueDepth,
    succeeded: successLatencies.length,
    failed: failureLatencies.length,
    errorCounts,
    p95FailureLatencyMs: percentile(failureLatencies, 95),
    p95SuccessLatencyMs: percentile(successLatencies, 95),
  };
}

async function main() {
  const reloads = 10;
  const concurrency = 40;
  const slowQueryDelayMs = 600;
  const server = await startSlowMockMysqlServer({ queryDelayMs: slowQueryDelayMs });

  try {
    // 1. BEFORE: legacy top-level pool creation (no singleton, unbounded queueLimit: 0, no query timeout)
    let beforePoolsCreated = 0;
    const beforePools = [];
    for (let i = 0; i < reloads; i += 1) {
      beforePoolsCreated += 1;
      beforePools.push(
        mysql.createPool({
          connectionLimit: 4,
          host: '127.0.0.1',
          port: server.port,
          user: 'bench',
          password: 'secret',
          database: 'benchdb',
        }),
      );
    }

    const beforeWorkload = await runPoolWorkload({
      pool: beforePools[0],
      concurrency,
      label: 'before (unbounded queue, no query timeout)',
    });

    for (const p of beforePools) {
      await new Promise((res) => p.end(() => res()));
    }

    // 2. AFTER: lib/db.js singleton pool with bounded queue and query timeout
    delete globalThis[GLOBAL_POOL_KEY];
    process.env.DB_HOST = '127.0.0.1';
    process.env.DB_PORT = String(server.port);
    process.env.DB_USER = 'bench';
    process.env.DB_PASSWORD = 'secret';
    process.env.DB_NAME = 'benchdb';
    process.env.DB_CONNECTION_LIMIT = '4';
    process.env.DB_QUEUE_LIMIT = '8';
    process.env.DB_ACQUIRE_TIMEOUT = '500';
    process.env.DB_CONNECT_TIMEOUT = '500';
    process.env.DB_QUERY_TIMEOUT = '150';

    const originalCreatePool = mysql.createPool;
    let afterPoolsCreated = 0;
    mysql.createPool = function countedCreatePool(config) {
      afterPoolsCreated += 1;
      return originalCreatePool.call(mysql, config);
    };

    let afterPool;
    try {
      for (let i = 0; i < reloads; i += 1) {
        const mod = await import(`${DB_MODULE_URL}?benchReload=${i}`);
        afterPool = mod.default;
      }
    } finally {
      mysql.createPool = originalCreatePool;
    }

    const afterWorkload = await runPoolWorkload({
      pool: afterPool,
      concurrency,
      label: 'after (globalThis singleton, queueLimit=8, queryTimeout=150ms)',
    });

    await new Promise((res) => afterPool.end(() => res()));
    delete globalThis[GLOBAL_POOL_KEY];

    console.log(
      JSON.stringify(
        {
          reloads,
          slowQueryDelayMs,
          before: {
            poolsCreatedAcrossReloads: beforePoolsCreated,
            ...beforeWorkload,
          },
          after: {
            poolsCreatedAcrossReloads: afterPoolsCreated,
            ...afterWorkload,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
