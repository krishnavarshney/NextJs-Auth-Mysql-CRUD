import User, { DEFAULT_USERS_LIMIT, MAX_USERS_LIMIT } from '../../../lib/models/user';
import session from '../../../middleware/session';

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

async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const sessionUserId = Number(req.userId);
  if (!Number.isSafeInteger(sessionUserId) || sessionUserId <= 0) {
    return res.status(401).json({ message: 'Unauthorized' });
  }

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
    const user = await User.findById(sessionUserId);
    if (!user || (cursor !== null && user.id <= cursor)) {
      return res.status(200).json({
        users: [],
        pagination: {
          limit,
          nextCursor: null,
          hasMore: false,
        },
      });
    }

    const { password: _password, ...safeUser } = user;
    res.status(200).json({
      users: [safeUser],
      pagination: {
        limit,
        nextCursor: null,
        hasMore: false,
      },
    });
  } catch (error) {
    res.status(500).json({ error: 'An error occurred while fetching users' });
  }
}

export default session(handler);
