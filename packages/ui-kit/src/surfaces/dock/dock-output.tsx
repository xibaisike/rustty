// biome-ignore-all lint/a11y/noNoninteractiveTabindex: the output scroller is a
// tab stop on purpose — without it the keyboard cannot scroll the output.
// The dock's output panel: a channel selector over the active channel's text.
// Every intent belongs to the caller — the panel shows the channels and the
// content it is handed, reports a selection by key, and offers the clear and
// wrap actions only when the caller answers them. It keeps no channel state of
// its own beyond where the reader is: new output scrolls the panel only while
// they were already reading its end.
import { useEffect, useRef, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/select";
import { useUiKitStrings } from "../../i18n";
import { cn } from "../../lib/utils";

/** How far from the end still counts as reading the tail of the output. */
const FOLLOW_THRESHOLD_PX = 24;

/** One output channel, as the caller's model resolves it. */
export interface DockOutputChannel {
  /** Stable key, also the `data-output-channel` anchor and the selection id. */
  key: string;
  /** Visible name of the channel. Truncates rather than growing. */
  label: string;
  /** What the channel belongs to; the selector's hover title. */
  description?: string;
}

export interface DockOutputProps {
  /** Every channel to choose from, in display order. */
  channels: readonly DockOutputChannel[];
  /** The channel whose content shows; null with channels present shows none. */
  activeKey: string | null;
  /** The active channel's content, exactly as its producer wrote it. */
  content: string;
  /** A channel was chosen: its key. */
  onSelect?: (key: string) => void;
  /** The reader cleared the active channel. Omitted, no clear action. */
  onClear?: () => void;
  /** Wrap long lines instead of scrolling sideways. */
  wrap?: boolean;
  /** The reader toggled wrapping. Omitted, no wrap action. */
  onWrapChange?: (wrap: boolean) => void;
  className?: string;
}

/**
 * An output panel: the channels behind a selector (a plain label when there is
 * only one), the active channel's text below, and the caller's actions at the
 * header's end. Output that arrives while the reader is at the end keeps the
 * end in view; scrolling back pins the view until they return to it.
 */
export function DockOutput({
  channels,
  activeKey,
  content,
  onSelect,
  onClear,
  wrap = false,
  onWrapChange,
  className,
}: DockOutputProps) {
  const strings = useUiKitStrings();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const active = channels.find((channel) => channel.key === activeKey) ?? null;

  // Another channel is another document: its end is where reading starts.
  useEffect(() => {
    setFollowing(true);
  }, [activeKey]);

  useEffect(() => {
    const scroller = bodyRef.current;
    if (!scroller || !following) return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [content, activeKey, following]);

  const body = (
    <div
      ref={bodyRef}
      className="ttyd-output__body"
      role="tabpanel"
      aria-label={active?.label ?? strings.output.contentLabel}
      tabIndex={0}
      onScroll={(event) => {
        const scroller = event.currentTarget;
        setFollowing(
          scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <=
            FOLLOW_THRESHOLD_PX,
        );
      }}
    >
      {channels.length === 0 ? (
        <OutputEmpty
          title={strings.output.noChannelsTitle}
          description={strings.output.noChannelsDescription}
        />
      ) : content === "" ? (
        <OutputEmpty
          title={strings.output.emptyTitle}
          description={strings.output.emptyDescription}
        />
      ) : (
        <pre
          className={cn(
            "ttyd-output__content",
            wrap && "ttyd-output__content--wrap",
          )}
          data-output-content=""
        >
          {content}
        </pre>
      )}
    </div>
  );

  return (
    <div
      className={cn("ttyd-output", className)}
      data-output=""
      data-output-follow={following}
    >
      <div className="ttyd-output__header">
        <div className="ttyd-output__channels">
          {channels.length > 1 ? (
            <Select
              value={activeKey ?? undefined}
              onValueChange={(key) => onSelect?.(key)}
            >
              <SelectTrigger
                aria-label={strings.output.channelsLabel}
                title={active?.description ?? active?.label}
                className="min-w-0 max-w-[240px]"
                data-output-selector=""
              >
                <SelectValue>
                  {(current) =>
                    channels.find((channel) => channel.key === current)
                      ?.label ??
                    current ??
                    strings.output.channelsLabel
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {channels.map((channel) => (
                  <SelectItem
                    key={channel.key}
                    value={channel.key}
                    data-output-channel={channel.key}
                    title={channel.description ?? channel.label}
                  >
                    {channel.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : active ? (
            <span
              className="ttyd-output__channel ttyd-output__channel--static"
              data-output-channel={active.key}
              title={active.description ?? active.label}
            >
              {active.label}
            </span>
          ) : null}
        </div>
        {onWrapChange || onClear ? (
          <div className="ttyd-output__actions">
            {onWrapChange ? (
              <button
                type="button"
                className="ttyd-output__action"
                data-output-action="wrap"
                aria-pressed={wrap}
                onClick={() => onWrapChange(!wrap)}
              >
                {strings.output.wrap}
              </button>
            ) : null}
            {onClear ? (
              <button
                type="button"
                className="ttyd-output__action"
                data-output-action="clear"
                disabled={content === ""}
                onClick={onClear}
              >
                {strings.output.clear}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {body}
    </div>
  );
}

function OutputEmpty({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="ttyd-output__empty" data-output-empty="">
      <p className="ttyd-output__empty-title">{title}</p>
      <p className="ttyd-output__empty-description">{description}</p>
    </div>
  );
}
