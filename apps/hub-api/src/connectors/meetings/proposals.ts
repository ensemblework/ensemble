import type { Prisma } from "@prisma/client";

/**
 * A meeting's proposed tasks nobody accepted: deleted with the meeting (`deletedAt` null), and back
 * with it on restore (`deletedAt` the meeting's own time). Accepted tasks are the person's and stay.
 */
export function proposalsOf(userId: string, meetingNoteId: string, deletedAt: Date | null): Prisma.TaskWhereInput {
  return { userId, meetingNoteId, status: "proposed", deletedAt };
}
