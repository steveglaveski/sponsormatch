import { randomBytes } from "node:crypto";

/** 25-character id with the same "c" prefix Prisma's cuid() uses. */
export function createId(): string {
  return `c${randomBytes(12).toString("hex")}`;
}
