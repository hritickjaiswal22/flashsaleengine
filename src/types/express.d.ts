import type { JwtPayload } from "jsonwebtoken"; // or import your actual payload type from ../utils/Jwt

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload; // replace with your verified payload type if you have one
    }
  }
}
