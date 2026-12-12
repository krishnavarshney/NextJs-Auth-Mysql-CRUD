import User from '../../../lib/models/user';
import session from '../../../middleware/session';

function sanitizeUser(user) {
  if (!user) {
    return null;
  }
  const safeUser = { ...user };
  delete safeUser.password;
  return safeUser;
}

async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const user = await User.findById(req.userId);
    const safeUser = sanitizeUser(user);
    res.status(200).json({ users: safeUser ? [safeUser] : [] });
  } catch (error) {
    res.status(500).json({ error: 'An error occurred while fetching users' });
  }
}

export default session(handler);
