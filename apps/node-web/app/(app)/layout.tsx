import { AppShell } from "@node/components/shell";
import { ActivePlaceGate } from "@node/components/active-place-gate";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <ActivePlaceGate><AppShell>{children}</AppShell></ActivePlaceGate>;
}
