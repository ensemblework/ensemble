"use client";
import HubLayout from "@/app/(hub)/layout";
import { BrandStatus } from "./BrandStatus";

/** The hub's own 404 card with the hub around it, for an unknown address that reaches `app/not-found.tsx` signed in. */
export function HubNotFoundShell() {
  return (
    <HubLayout>
      <BrandStatus kind="404" shell />
    </HubLayout>
  );
}
