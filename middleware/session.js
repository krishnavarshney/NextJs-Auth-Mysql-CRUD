import jwt from 'jsonwebtoken';

function session(handler) {
  return async (req, res) => {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      res.status(500).json({ message: 'Server configuration error' });
      return;
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string') {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const token = match[1];
    let decoded;

    try {
      decoded = jwt.verify(token, secret);
    } catch (error) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    if (!decoded || decoded.userId === undefined || decoded.userId === null) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    req.userId = decoded.userId;
    return handler(req, res);
  };
}

export default session;