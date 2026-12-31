import { ActivePlaceGate } from "@node/components/active-place-gate";

export default function WelcomeLayout({ children }: { children: React.ReactNode }) {
  return <ActivePlaceGate>{children}</ActivePlaceGate>;
}
