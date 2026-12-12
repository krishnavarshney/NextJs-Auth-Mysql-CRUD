import dotenv from 'dotenv';
import mysql from 'mysql';

dotenv.config();

const GLOBAL_POOL_KEY = Symbol.for('nextjs-auth-mysql-crud.mysqlPool');

const DEFAULT_CONNECTION_LIMIT = 10;
const DEFAULT_QUEUE_LIMIT = 50;
const DEFAULT_ACQUIRE_TIMEOUT = 10000;
const DEFAULT_CONNECT_TIMEOUT = 10000;
const DEFAULT_QUERY_TIMEOUT = 15000;

function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null) {
    return fallback;
  }

  const trimmed = String(value).trim();
  if (!/^\d+$/.test(trimmed)) {
    return fallback;
  }

  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

function getPoolConfig() {
  return {
    waitForConnections: true,
    connectionLimit: parsePositiveInt(process.env.DB_CONNECTION_LIMIT, DEFAULT_CONNECTION_LIMIT),
    queueLimit: parsePositiveInt(process.env.DB_QUEUE_LIMIT, DEFAULT_QUEUE_LIMIT),
    acquireTimeout: parsePositiveInt(process.env.DB_ACQUIRE_TIMEOUT, DEFAULT_ACQUIRE_TIMEOUT),
    connectTimeout: parsePositiveInt(process.env.DB_CONNECT_TIMEOUT, DEFAULT_CONNECT_TIMEOUT),
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  };
}

function createPoolSingleton() {
  const queryTimeout = parsePositiveInt(process.env.DB_QUERY_TIMEOUT, DEFAULT_QUERY_TIMEOUT);
  const poolInstance = mysql.createPool(getPoolConfig());
  const originalQuery = poolInstance.query.bind(poolInstance);

  poolInstance.query = function queryWithTimeout(sql, ...rest) {
    if (typeof sql === 'string') {
      return originalQuery({ sql, timeout: queryTimeout }, ...rest);
    }

    if (sql && typeof sql === 'object') {
      if (typeof sql.start === 'function' && '_timeout' in sql) {
        if (sql._timeout === undefined) {
          sql._timeout = queryTimeout;
        }
        return originalQuery(sql, ...rest);
      }

      if (sql.timeout === undefined) {
        return originalQuery({ ...sql, timeout: queryTimeout }, ...rest);
      }
    }

    return originalQuery(sql, ...rest);
  };

  return poolInstance;
}

const pool = globalThis[GLOBAL_POOL_KEY] || (globalThis[GLOBAL_POOL_KEY] = createPoolSingleton());

// Export a helper function to execute database queries
export async function query(sql, values) {
  return new Promise((resolve, reject) => {
    pool.query(sql, values, (error, results) => {
      if (error) {
        return reject(error);
      }
      resolve([results]);
    });
  });
}

export default pool;