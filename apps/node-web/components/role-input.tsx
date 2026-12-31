"use client";

/**
 * A node's role: one of the owner's Roles in Ensemble (Skills › Roles), the one set nodes, crews and Ensemble's
 * teams share. Typing offers those roles; a name that is not one yet becomes a new role there when the node is saved.
 */
import { useId, type InputHTMLAttributes } from "react";
import { ROLE_NAME_MAX } from "@node/lib/roles";
import type { NodeRole } from "@node/lib/types";
import { Input } from "./ui";

export function RoleInput({ roles, ...props }: InputHTMLAttributes<HTMLInputElement> & { roles: readonly NodeRole[] | undefined }) {
  const list = useId();
  return (
    <>
      <Input {...props} list={roles?.length ? list : undefined} maxLength={ROLE_NAME_MAX} autoComplete="off" />
      {roles?.length ? (
        <datalist id={list}>
          {roles.map((role) => (
            <option key={role.id} value={role.name}>
              {role.summary}
            </option>
          ))}
        </datalist>
      ) : null}
    </>
  );
}
