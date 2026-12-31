"use client";

import { SettingRow, Tag, Toggle } from "@/components/ui";
import { setNodesNative, useNodesNative } from "@/lib/nodes-native";

/** Settings › Nodes: draw Node in Ensemble's own page instead of a frame (beta, this browser only). */
export function NodesNativeSetting() {
  const on = useNodesNative();
  return (
    <SettingRow
      title="Show Node without a frame"
      tag={<Tag>Beta</Tag>}
      description="Draws Node in Ensemble's own page."
      info="Off, Node runs in a frame as before. On, the Nodes tab, Settings › Nodes and Routines draw Node's own pages here, with one theme and no frame around them. This browser only."
    >
      <Toggle checked={on} onChange={setNodesNative} label="Show Node without a frame" />
    </SettingRow>
  );
}
