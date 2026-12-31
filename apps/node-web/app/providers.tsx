"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError } from "@node/lib/api";
import { AppearanceProvider } from "@node/components/appearance-provider";
import { EmbedLayer } from "@node/components/embed-bridge";

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: true,
            retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}><AppearanceProvider>{children}<EmbedLayer /></AppearanceProvider></QueryClientProvider>;
}
