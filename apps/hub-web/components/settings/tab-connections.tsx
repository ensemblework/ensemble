"use client";
/** @jsxRuntime automatic */
/** @jsxImportSource react */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Settings } from "@ensemble/shared-types";
import { CalendarLinksSection } from "@/components/calendar/calendar-links";
import { ConnectionsOverview } from "@/components/connectors/featured";
import { ImportLauncher } from "@/components/connectors/import-launcher";
import { RecentImports } from "@/components/imports/recent-imports";
import { importsApi } from "@/lib/api-imports";
import { ConnectorStore } from "@/components/connectors/store-dialog";
import { DevicesSection } from "./devices";
import { FetchSection } from "./fetching";
import { PhonesSection } from "./phones";
import { EditorsSection } from "./setup";
import { ToolCatalogSection } from "../agent/tools-picker";
import { FailedJobsSection } from "./sections";
import { navigateSettings, useSettingsLocation } from "./url-state";
import { useSpaceAccess } from "@/lib/access";

type Plain = Record<string, unknown>;

export function ConnectionsTab({ settings, patch }: { settings: Settings; patch: (value: Plain) => void }) {
  const location = useSettingsLocation();
  // In a space shared with you, the connected apps are the owner's; your own computers are yours.
  const guest = useSpaceAccess().guest;
  const [importing, setImporting] = useState<{ source?: string } | null>(null);
  if (guest) {
    return (
      <div id="devices" className="scroll-mt-6">
        <DevicesSection />
      </div>
    );
  }
  return (
    <>
      <div id="connections" className="scroll-mt-6">
        <ConnectionsOverview
          onOpenConnector={(id) => navigateSettings({ connector: id, store: null })}
          onBrowse={(category) => navigateSettings({ store: category ?? "all", connector: null })}
          onImport={() => setImporting({})}
          onCustom={() => navigateSettings({ connector: "custom", store: null })}
        />
      </div>
      <div id="tools" className="scroll-mt-6">
        <ToolCatalogSection />
      </div>
      <div id="calendars" className="scroll-mt-6">
        <CalendarLinksSection />
      </div>
      <div id="editors" className="scroll-mt-6">
        <span id="connect" className="block scroll-mt-6" aria-hidden />
        <EditorsSection settings={settings} patch={patch} />
      </div>
      <div id="devices" className="scroll-mt-6">
        <DevicesSection />
      </div>
      <div id="phones" className="scroll-mt-6 empty:hidden">
        <PhonesSection />
      </div>
      <div id="fetch" className="scroll-mt-6">
        <FetchSection settings={settings} patch={patch} />
      </div>
      <div id="failed" className="scroll-mt-6">
        <FailedJobsSection />
      </div>
      <div id="imports" className="scroll-mt-6 empty:hidden">
        <ImportsCard onImport={() => setImporting({})} />
      </div>
      <ConnectorStore
        open={Boolean(location.store || location.connector)}
        category={location.store}
        connectorId={location.connector}
        settings={settings}
        patch={patch}
        onNavigate={(view) => navigateSettings(view)}
        onClose={() => navigateSettings({ store: null, connector: null })}
        onImport={(source) => setImporting({ source })}
      />
      <ImportLauncher open={importing !== null} source={importing?.source} onClose={() => setImporting(null)} />
    </>
  );
}

/** Recent imports, shown once there is one so Settings stays short. */
function ImportsCard({ onImport }: { onImport: () => void }) {
  const jobs = useQuery({ queryKey: ["imports"], queryFn: importsApi.jobs, retry: false });
  if (!jobs.data?.jobs.length) return null;
  return (
    <div className="tile section">
      <RecentImports limit={3} onImport={onImport} />
    </div>
  );
}
