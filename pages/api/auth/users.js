import User, { DEFAULT_USERS_LIMIT, MAX_USERS_LIMIT } from '../../../lib/models/user';

function parsePositiveInteger(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return null;
  }
  return parsed;
}

export default async function handler(req, res) {
  const { cursor: rawCursor, limit: rawLimit } = req.query || {};

  let limit = DEFAULT_USERS_LIMIT;
  if (rawLimit !== undefined) {
    const parsedLimit = parsePositiveInteger(rawLimit);
    if (parsedLimit === null) {
      return res.status(400).json({
        error: 'Invalid limit parameter. Must be a positive integer.',
      });
    }
    limit = Math.min(parsedLimit, MAX_USERS_LIMIT);
  }

  let cursor = null;
  if (rawCursor !== undefined) {
    const parsedCursor = parsePositiveInteger(rawCursor);
    if (parsedCursor === null) {
      return res.status(400).json({
        error: 'Invalid cursor parameter. Must be a positive integer.',
      });
    }
    cursor = parsedCursor;
  }

  try {
    const { users, pagination } = await User.fetchUsers({ cursor, limit });
    res.status(200).json({ users, pagination });
  } catch (error) {
    res.status(500).json({ error: 'An error occurred while fetching users' });
  }
}
