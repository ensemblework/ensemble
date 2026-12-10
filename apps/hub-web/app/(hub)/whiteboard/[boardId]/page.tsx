"use client";

import { useParams } from "next/navigation";
import { WhiteboardEditor } from "@/components/whiteboard/whiteboard-editor";
import { isBakedParam, useDesktopParam } from "@/lib/desktop-param";

export default function WhiteboardBoardPage() {
  const params = useParams<{ boardId: string }>();
  const id = useDesktopParam(params.boardId);
  if (isBakedParam(id)) return null;
  return <WhiteboardEditor key={id} id={id} />;
}
