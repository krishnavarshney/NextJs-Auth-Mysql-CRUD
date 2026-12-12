import User from '../../../lib/models/user';
import session from '../../../middleware/session';

async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const sessionUserId = Number(req.userId);
  if (!Number.isSafeInteger(sessionUserId) || sessionUserId <= 0) {
    return res.status(401).json({ message: 'Unauthorized' });
  }

  try {
    const user = await User.findById(sessionUserId);
    if (!user) {
      return res.status(200).json({ users: [] });
    }

    const { password: _password, ...safeUser } = user;
    res.status(200).json({ users: [safeUser] });
  } catch (error) {
    res.status(500).json({ error: 'An error occurred while fetching users' });
  }
}

export default session(handler);
