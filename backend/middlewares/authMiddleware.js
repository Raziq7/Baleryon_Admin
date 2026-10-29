import jwt from "jsonwebtoken";
import prisma from "../lib/prisma.js";
import { toLegacyUser } from "../utils/userMapper.js";

// export const protect = async (req, res, next) => {
//   const token = req.headers.authorization?.split(" ")[1];

//   console.log(token,"tokentokentokentokentokentokentoken");
  

//   if (!token) {
//     return res.status(401).json({ message: "Not authorized, no token" });
//   }

//   try {
//     const decoded = jwt.verify(token, process.env.JWT_SECRET);
//     const user = await prisma.user.findUnique({
//       where: { id: decoded.id },
//       include: { role: true },
//     });

//     if (!user || user.isBlocked) {
//       return res.status(401).json({ message: "Not authorized, user not found" });
//     }

//     req.user = toLegacyUser(user);
//     req.userRecord = user;
//     next();
//   } catch (err){
//     console.log(err,"errerrerrerr");
    
//     res.status(401).json({ message: "Not authorized, token failed" });
//   }
// };



export const protect = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.split(" ")[1]
    : null;

  if (!token) {
    return res.status(401).json({
      message: "Not authorized, no token",
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Your JWT payload uses "userId", not "id".
    const userId = decoded.userId;

    if (!userId) {
      return res.status(401).json({
        message: "Invalid token payload",
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });

    if (!user || user.isBlocked) {
      return res.status(401).json({
        message: "Not authorized, user not found",
      });
    }

    req.user = toLegacyUser(user);
    req.userRecord = user;

    return next();
  } catch (err) {
    console.error("Authentication error:", err.message);

    return res.status(401).json({
      message: "Not authorized, token failed",
    });
  }
};



export const superAdminOnly = (req, res, next) => {
  const admin = req.user?.admin;

  if (!admin || admin.role !== "SUPER_ADMIN") {
    return res.status(403).json({
      success: false,
      message: "Super Admin access required",
    });
  }

  next();
};


export const admin = (req, res, next) => {
  if (req.user && req.user.role === "admin") {
    next();
  } else {
    res.status(403).json({ message: "Not authorized as an admin" });
  }
};
