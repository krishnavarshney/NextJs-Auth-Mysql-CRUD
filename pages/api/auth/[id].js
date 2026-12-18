import User from "../../../lib/models/user";
import session from "../../../middleware/session";

function sanitizeUser(user) {
  if (!user) {
    return null;
  }
  const safeUser = { ...user };
  delete safeUser.password;
  return safeUser;
}

async function handler(req, res) {
  const rawId = req.query.id;

  if (Array.isArray(rawId) || typeof rawId !== "string" || !/^[1-9]\d*$/.test(rawId)) {
    return res.status(400).json({ error: "Invalid user ID" });
  }

  const targetId = Number(rawId);
  if (!Number.isSafeInteger(targetId)) {
    return res.status(400).json({ error: "Invalid user ID" });
  }

  const sessionUserId = Number(req.userId);
  if (!Number.isSafeInteger(sessionUserId) || sessionUserId !== targetId) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const { method } = req;

  if (method === "DELETE") {
    try {
      // Delete the user with the provided ID
      await User.deleteUser(targetId);

      res.status(200).json({ message: "User deleted successfully" });
    } catch (error) {
      console.error("An error occurred:", error);
      res.status(500).json({ error: "Unable to delete user" });
    }
  } else if (method === "GET") {
    try {
      // Retrieve the user by ID
      const user = await User.findById(targetId);

      if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
      }

      res.status(200).json({ user: sanitizeUser(user) });
    } catch (error) {
      console.error("An error occurred:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  } else if (method === "PUT") {
    const { name, password, confirmPassword } = req.body || {};
    if (password !== confirmPassword) {
      res.status(400).json({ error: "Passwords do not match" });
      return;
    }

    try {
      // Update the user with the provided ID
      const updatedUser = await User.updateUser(targetId, { name, password });

      res.status(200).json({ user: updatedUser });
    } catch (error) {
      console.error("An error occurred:", error);
      res.status(500).json({ error: "Unable to update user" });
    }
  } else {
    res.setHeader("Allow", ["GET", "PUT", "DELETE"]);
    res.status(405).json({ error: "Method not allowed" });
  }
}

export default session(handler);
