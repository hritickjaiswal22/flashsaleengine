import { hash, compare } from "bcrypt";
import { eq } from "drizzle-orm";

import { SignupBody, SigninBody, RefreshBody } from "../validators/auth";
import { ConflictError, UnauthorizedError } from "../utils/ApiError";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from "../utils/Jwt";
import { db } from "../db/index";
import { users, NewUser } from "../db/schema";

const SALT_ROUNDS = 10;

export async function signup(data: SignupBody) {
  const hashedPassword = await hash(data.password, SALT_ROUNDS);

  const newUserPayload: NewUser = {
    email: data.email,
    password: hashedPassword,
    type: "USER",
  };

  const [created] = await db.insert(users).values(newUserPayload).returning({
    id: users.id,
    email: users.email,
    type: users.type,
  });

  return {
    user: created,
    refreshToken: generateRefreshToken({
      userId: created.id,
      role: "USER",
    }),
    accessToken: generateAccessToken({
      userId: created.id,
      role: "USER",
    }),
  };
}

export async function signin(data: SigninBody) {
  const [existingUser] = await db
    .select({
      id: users.id,
      email: users.email,
      type: users.type,
      password: users.password,
    })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1);

  if (!existingUser)
    throw new UnauthorizedError(
      "Invalid email or password", // generic message
      "INVALID_CREDENTIALS", // custom error code
    );

  const passwordCheck = await compare(data.password, existingUser.password);

  if (!passwordCheck)
    throw new UnauthorizedError(
      "Invalid email or password", // generic message
      "INVALID_CREDENTIALS", // custom error code
    );

  return {
    user: {
      email: existingUser.email,
      id: existingUser.id,
      role: existingUser.type,
    },
    refreshToken: generateRefreshToken({
      userId: existingUser.id,
      role: existingUser.type,
    }),
    accessToken: generateAccessToken({
      userId: existingUser.id,
      role: existingUser.type,
    }),
  };
}

export async function refresh(data: RefreshBody) {
  try {
    const { role, userId } = verifyRefreshToken(data.refreshToken);

    const [existingUser] = await db
      .select({
        id: users.id,
        email: users.email,
        type: users.type,
        password: users.password,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!existingUser)
      throw new UnauthorizedError(
        "Invalid email or password", // generic message
        "INVALID_CREDENTIALS", // custom error code
      );
    if (existingUser.type !== role)
      throw new UnauthorizedError(
        "Invalid role", // generic message
        "INVALID_ROLE", // custom error code
      );

    return {
      refreshToken: generateRefreshToken({
        userId,
        role,
      }),
      accessToken: generateAccessToken({
        userId,
        role,
      }),
    };
  } catch (error) {
    throw new UnauthorizedError(
      "Invalid refresh token",
      "INVALID_REFRESH_TOKEN",
    );
  }
}
