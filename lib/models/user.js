// /server/models/User.js
import pool from '../db';
import { hash } from 'bcrypt';

export const DEFAULT_USERS_LIMIT = 25;
export const MAX_USERS_LIMIT = 100;

class User {
  static async findByEmail(email) {
    const query = 'SELECT * FROM users WHERE email = ?';
    const values = [email];
    return new Promise((resolve, reject) => {
      pool.query(query, values, (error, results) => {
        if (error) {
          reject(error);
        } else {
          resolve(results[0]);
        }
      });
    });
  }

  static async findById(id) {
    const query = 'SELECT id, name, email FROM users WHERE id = ?';
    const values = [id];
    return new Promise((resolve, reject) => {
      pool.query(query, values, (error, results) => {
        if (error) {
          reject(error);
        } else {
          resolve(results[0]);
        }
      });
    });
  }

  static async createUser(name, email, password) {
    const query = 'INSERT INTO users (name, email, password) VALUES (?, ?, ?)';
    const hashedPassword = await hash(password, 10);
    const values = [name, email, hashedPassword];

    return new Promise((resolve, reject) => {
      pool.query(query, values, (error, results) => {
        if (error) {
          reject(error);
        } else {
          resolve(results.insertId);
        }
      });
    });
  }

  static async fetchUsers({ cursor = null, limit = DEFAULT_USERS_LIMIT } = {}) {
    const parsedLimit = Number.isInteger(limit) ? limit : DEFAULT_USERS_LIMIT;
    const safeLimit = Math.min(Math.max(parsedLimit, 1), MAX_USERS_LIMIT);
    const hasCursor = cursor !== null && cursor !== undefined;
    const query = hasCursor
      ? 'SELECT id, name, email FROM users WHERE id > ? ORDER BY id ASC LIMIT ?'
      : 'SELECT id, name, email FROM users ORDER BY id ASC LIMIT ?';
    const values = hasCursor ? [cursor, safeLimit + 1] : [safeLimit + 1];
    return new Promise((resolve, reject) => {
      pool.query(query, values, (error, results) => {
        if (error) {
          reject(error);
        } else {
          const rows = Array.isArray(results) ? results : [];
          const hasMore = rows.length > safeLimit;
          const users = hasMore ? rows.slice(0, safeLimit) : rows;
          const nextCursor =
            hasMore && users.length > 0 ? users[users.length - 1].id : null;
          resolve({
            users,
            pagination: {
              limit: safeLimit,
              nextCursor,
              hasMore,
            },
          });
        }
      });
    });
  }

  static async deleteUser(userId) {
    const query = 'DELETE FROM users WHERE id = ?';
    const values = [userId];

    return new Promise((resolve, reject) => {
      pool.query(query, values, (error, results) => {
        if (error) {
          reject(error);
        } else {
          resolve(results.affectedRows);
        }
      });
    });
  }

  static async updateUser(userId, userData) {
    const { name, password } = userData;
    const hashedPassword = await hash(password, 10);
    const query = 'UPDATE users SET name = ?, password = ? WHERE id = ?';
    const values = [name, hashedPassword, userId];

    return new Promise((resolve, reject) => {
      pool.query(query, values, (error, results) => {
        if (error) {
          reject(error);
        } else {
          resolve(results.affectedRows);
        }
      });
    });
  }
}

export default User;