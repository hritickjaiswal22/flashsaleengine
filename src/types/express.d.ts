import { JWTPayloadType } from "../utils/Jwt"; // or import your actual payload type from ../utils/Jwt

declare global {
  namespace Express {
    interface Request {
      user?: JWTPayloadType; // replace with your verified payload type if you have one
    }
  }
}
