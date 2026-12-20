/**
 * Fixed product limits, the same for every account (docs/29_SHARING.md §1). Nobody changes them in
 * Settings or through the API. Existing records above a limit stay; only additions past it are refused.
 *
 * - `contacts`: unique people an account shares with, across all its spaces and items.
 * - `members`: people a space is shared with; the owner is not counted.
 * - `roomPeople`: people in an Ensemble Node room, the person who made it and open requests to join included.
 * - `spaces`: spaces an account owns, its account's own space included.
 */
export const PRODUCT_LIMITS = { contacts: 5, members: 5, roomPeople: 5, spaces: 3 } as const;
export type ProductLimits = { contacts: number; members: number; roomPeople: number; spaces: number };

/** What a refused addition says, where the person tried. */
export const LIMIT_MESSAGES = {
  contacts: `You can have up to ${PRODUCT_LIMITS.contacts} contacts. Remove one to share with someone new.`,
  members: `A space can be shared with up to ${PRODUCT_LIMITS.members} people. Remove someone to add another.`,
  roomPeople: `A room can have up to ${PRODUCT_LIMITS.roomPeople} people, you and open requests to join included.`,
  roomFull: `This room already has ${PRODUCT_LIMITS.roomPeople} people, the most a room can have, so this request to join has closed.`,
  spaces: `You can have up to ${PRODUCT_LIMITS.spaces} spaces. Delete one to make another.`,
} as const;
