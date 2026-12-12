import User from '../../../lib/models/user';
import jwt from 'jsonwebtoken';
import { validateSignupInput } from '../../../lib/validation';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ message: 'Method not allowed' });
  }

  const validation = validateSignupInput(req.body);
  if (!validation.valid) {
    return res.status(400).json({ message: validation.error });
  }

  const { name, email, password } = validation.data;

  try {
    const existingUser = await User.findByEmail(email);
    if (existingUser) {
      return res.status(409).json({ message: 'Email ID Already Exists....' });
    }

    // Create the user in the database
    const user = await User.createUser(name, email, password);

    // Create session for the user
    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, {
      expiresIn: '1h',
    });

    res.setHeader('Authorization', `Bearer ${token}`);
    return res.status(201).json({ message: 'Registration successful', token });
  } catch (error) {
    if (error && (error.code === 'ER_DUP_ENTRY' || error.errno === 1062)) {
      return res.status(409).json({ message: 'Email ID Already Exists....' });
    }
    console.error(error);
    return res.status(500).json({ message: 'Error in Registration' });
  }
}
