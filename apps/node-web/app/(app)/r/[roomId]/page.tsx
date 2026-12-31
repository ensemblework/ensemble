"use client";

import { useParams } from "@node/lib/nav";
import { RoomView } from "@node/components/chat/room-view";

export default function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  return <RoomView key={roomId} roomId={roomId} />;
}
