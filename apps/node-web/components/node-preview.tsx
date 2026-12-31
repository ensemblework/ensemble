"use client";

/**
 * How a node being made will look in the chat, beside its form: its face at full size, its name in its
 * colour, its handle and role, and a first bubble in its voice. It changes as the form does.
 */
import type { CSSProperties } from "react";
import type { Avatar } from "@node/lib/types";
import { avatarTones, NodeAvatar, nodeTint } from "./node-avatar";

export function NodePreview({ name, handle, role, avatar }: { name: string; handle: string; role: string; avatar: Avatar }) {
  const shown = name.trim() || "Your node";
  const what = role.trim() ? `your ${role.trim().toLowerCase()}` : "your new teammate";
  return (
    <aside aria-label="Preview" className="rounded-[22px] bg-panel p-5 shadow-[inset_0_0_0_1px_rgb(var(--line))]" style={nodeTint(avatar)}>
      <div className="flex flex-col items-center text-center">
        <NodeAvatar avatar={avatar} size={96} title={shown} />
        <p className="node-ink mt-3 max-w-full truncate text-lg font-semibold tracking-[-0.01em]">{shown}</p>
        <p className="max-w-full truncate text-xs text-faint">@{handle || "handle"}{role.trim() ? ` · ${role.trim()}` : ""}</p>
      </div>
      <div className="mt-6 space-y-1.5" aria-hidden>
        <p className="node-ink px-1 text-[12px] font-medium">{shown}</p>
        <div className="flex items-end gap-2">
          <NodeAvatar avatar={avatar} size={28} />
          <p className="w-fit rounded-[18px] rounded-bl-md bg-bubble px-3.5 py-2 text-[14px] leading-5">{name.trim() ? <>Hi, I&apos;m {name.trim()}, {what}.</> : <>Hi, I&apos;m {what}.</>} What are we working on?</p>
        </div>
        <div className="flex justify-end pt-1">
          <p className="chat-bubble-own w-fit rounded-[18px] rounded-br-md px-3.5 py-2 text-[14px] leading-5" style={{ "--chat-tint": avatar.color } as CSSProperties}>Let&apos;s start with the docs.</p>
        </div>
      </div>
      <p className="mt-5 text-center text-[11px] text-faint">A preview of how {name.trim() || "it"} looks in your chats.</p>
      <span className="sr-only">{`${shown}, ${avatarTones(avatar.color).base}`}</span>
    </aside>
  );
}
