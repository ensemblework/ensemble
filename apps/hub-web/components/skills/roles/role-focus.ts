/** A blank role opens with its name selected, ready to type over (SPEC §6.4). */
let nameFocus: string | null = null;

export function focusNameOf(roleId: string) {
  nameFocus = roleId;
}

/** True once for the role that asked for it. */
export function takeNameFocus(roleId: string): boolean {
  if (nameFocus !== roleId) return false;
  nameFocus = null;
  return true;
}
