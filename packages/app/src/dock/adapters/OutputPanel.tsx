// The dock's output panel: the kit owns the channel strip, the reader and the
// clear/wrap actions; this adapter resolves the followed session's channels
// through the model and owns which one the reader shows.

import { DockOutput, type DockOutputChannel } from "@ttyx/ui-kit";
import { type ReactElement, useEffect, useMemo, useState } from "react";
import { useExtOutput } from "../../controller/ExtOutputController";
import { onOutputChannelRequest } from "../outputChannelActions";
import { activateSidebarPanel } from "../sidebarActions";

export const OUTPUT_PANEL_ID = "output";

export function OutputPanel(): ReactElement {
  const { channels, reveal, closed, clear } = useExtOutput();
  const [selected, setSelected] = useState<string | null>(null);
  const [requested, setRequested] = useState<string | null>(null);
  const [wrap, setWrap] = useState(false);

  // An extension's `show()` picks the channel and brings the panel forward.
  useEffect(() => {
    if (!reveal) return;
    setSelected(reveal.id);
    activateSidebarPanel("right", OUTPUT_PANEL_ID);
  }, [reveal]);

  // The app asked for a channel by name; it resolves once the session
  // publishes it, so a request that races the channel's arrival still lands.
  useEffect(() => onOutputChannelRequest(setRequested), []);
  useEffect(() => {
    if (requested === null) return;
    const channel = channels.find((candidate) => candidate.name === requested);
    if (channel === undefined) return;
    setSelected(channel.id);
    setRequested(null);
  }, [requested, channels]);

  // `hide()` on the channel being read moves the reader on to another one.
  useEffect(() => {
    if (!closed) return;
    setSelected((current) => (current === closed.id ? null : current));
  }, [closed]);

  // A channel that went away — or none chosen yet — reads as the first one.
  const activeKey = channels.some((channel) => channel.id === selected)
    ? selected
    : (channels[0]?.id ?? null);

  const tabs = useMemo<DockOutputChannel[]>(
    () =>
      channels.map((channel) => ({
        key: channel.id,
        label: channel.name,
        description: channel.extensionId ?? undefined,
      })),
    [channels],
  );

  return (
    <DockOutput
      channels={tabs}
      activeKey={activeKey}
      content={
        channels.find((channel) => channel.id === activeKey)?.content ?? ""
      }
      onSelect={setSelected}
      onClear={activeKey === null ? undefined : () => clear(activeKey)}
      wrap={wrap}
      onWrapChange={setWrap}
    />
  );
}
