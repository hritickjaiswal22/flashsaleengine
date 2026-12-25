import jwt, { type SignOptions } from "jsonwebtoken";
import { UserType } from "../db/schema";

export interface JWTPayloadType {
  userId: string;
  role: UserType;
}

const accessSecretKey = process.env.JWT_ACCESS_SECRET as string;
const refreshSecretKey = process.env.JWT_REFRESH_SECRET as string;

export function generateAccessToken(payload: JWTPayloadType) {
  const token = jwt.sign(payload, accessSecretKey, {
    expiresIn: (process.env.ACCESS_TOKEN_EXPIRES_IN ||
      "15m") as SignOptions["expiresIn"],
  });

  return token;
}

export function generateRefreshToken(payload: JWTPayloadType) {
  const token = jwt.sign(payload, refreshSecretKey, {
    expiresIn: (process.env.REFRESH_TOKEN_EXPIRES_IN ||
      "168h") as SignOptions["expiresIn"],
  });

  return token;
}

export function verifyAccessToken(token: string): JWTPayloadType {
  const payload = jwt.verify(token, accessSecretKey);

  return payload as JWTPayloadType;
}

export function verifyRefreshToken(token: string): JWTPayloadType {
  const payload = jwt.verify(token, refreshSecretKey);

  return payload as JWTPayloadType;
}
