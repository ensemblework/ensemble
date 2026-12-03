"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Smartphone, Trash2 } from "lucide-react";
import { confirmAction } from "@/components/ask-dialog";
import { useToast } from "@/components/toast";
import { SectionCard } from "@/components/ui";
import { api } from "@/lib/api";
import { relative } from "@/lib/format";

/** Phones signed in to the Ensemble app, one `mobile` key each, named after the phone. Nothing until one is. */
export function PhonesSection() {
  const client = useQueryClient();
  const toast = useToast();
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const phones = (tokens.data?.tokens ?? []).filter((token) => token.scope === "mobile");
  const signOut = useMutation({
    mutationFn: api.revokeToken,
    onSuccess: () => void client.invalidateQueries({ queryKey: ["tokens"] }),
    onError: (error) => toast((error as Error).message, { tone: "error" }),
  });
  if (!phones.length) return null;
  return (
    <SectionCard
      title="Signed-in phones"
      description="The Ensemble app on your phones."
      info="A phone signed in to the Ensemble app reaches your whole account, as this page does, and the code and terminal on your connected computers. It cannot make keys or approve other sign-ins. Sign it out here if you lose it."
    >
      <ul className="divide-y divide-line">
        {phones.map((phone) => (
          <li key={phone.id} className="flex items-center gap-3 py-2.5">
            <Smartphone size={14} className="shrink-0 text-muted" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13.5px] font-medium">{phone.name}</div>
              <div className="truncate text-[12px] text-faint">
                {phone.lastUsedAt ? `Used ${relative(phone.lastUsedAt)}` : "Not used yet"} · Signed in {relative(phone.createdAt)}
              </div>
            </div>
            <button
              type="button"
              className="btn-ghost py-0 text-[12px]"
              disabled={signOut.isPending}
              onClick={() =>
                void confirmAction({ title: `Sign out ${phone.name}?`, body: "The Ensemble app there stops reaching your account at once. Sign in on the phone again to use it.", confirm: "Sign out", danger: true }).then(
                  (yes) => yes && signOut.mutate(phone.id),
                )
              }
            >
              <Trash2 size={12} /> Sign out
            </button>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
