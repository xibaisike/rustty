import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

export type DanmakuShape = "rect" | "rounded" | "pill";

export interface DanmakuItemConfig {
  text: string;
  color?: string;
  bgColor?: string;
  shape?: DanmakuShape;
}

export interface DanmakuConfig {
  maxCount?: number;
  speed?: number; // px/s
  bgColor?: string;
  shape?: DanmakuShape;
  onClick?: (item: DanmakuItemConfig) => void;
}

export interface DanmakuHandle {
  send: (item: DanmakuItemConfig) => void;
  clear: () => void;
  configure: (config: Partial<DanmakuConfig>) => void;
}

interface ActiveItem extends Required<DanmakuItemConfig> {
  id: number;
  lane: number;
  duration: number;
}

const ITEM_HEIGHT = 26;
const LANE_SPACING = 6;
const LANE_HEIGHT = ITEM_HEIGHT + LANE_SPACING;
const SAFE_LEAD_PX = 100;
let uid = 1;

const BORDER_RADIUS: Record<DanmakuShape, string> = {
  rect: "2px",
  rounded: "6px",
  pill: "999px",
};

export const DanmakuOverlay = forwardRef<
  DanmakuHandle,
  { config?: DanmakuConfig }
>(({ config: initial }, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const cfgRef = useRef<DanmakuConfig>({
    maxCount: 30,
    speed: 120,
    bgColor: "rgba(0,0,0,0.55)",
    shape: "rounded",
    ...initial,
  });
  const lanesClear = useRef<Map<number, number>>(new Map());
  const [items, setItems] = useState<ActiveItem[]>([]);

  const getLanes = () =>
    Math.max(
      1,
      Math.floor((containerRef.current?.offsetHeight ?? 400) / LANE_HEIGHT),
    );
  const getWidth = () => containerRef.current?.offsetWidth ?? 800;

  const pickLane = (now: number) => {
    const n = getLanes();
    for (let i = 0; i < n; i++) {
      if (now >= (lanesClear.current.get(i) ?? 0)) return i;
    }
    let best = 0,
      bestT = Infinity;
    for (let i = 0; i < n; i++) {
      const t = lanesClear.current.get(i) ?? 0;
      if (t < bestT) {
        bestT = t;
        best = i;
      }
    }
    return best;
  };

  const send = useCallback((itemCfg: DanmakuItemConfig) => {
    const cfg = cfgRef.current;
    const now = Date.now();
    const speed = cfg.speed ?? 120;
    const duration = ((getWidth() + 400) / speed) * 1000;
    const lane = pickLane(now);

    lanesClear.current.set(lane, now + (SAFE_LEAD_PX / speed) * 1000);

    const item: ActiveItem = {
      id: uid++,
      text: itemCfg.text,
      color: itemCfg.color ?? "#ffffff",
      bgColor: itemCfg.bgColor ?? cfg.bgColor ?? "rgba(0,0,0,0.55)",
      shape: itemCfg.shape ?? cfg.shape ?? "rounded",
      lane,
      duration,
    };

    setItems((prev) => {
      const max = cfg.maxCount ?? 30;
      const next = [...prev, item];
      return next.length > max ? next.slice(next.length - max) : next;
    });

    setTimeout(
      () => setItems((p) => p.filter((x) => x.id !== item.id)),
      duration + 200,
    );
  }, []);

  const clear = useCallback(() => {
    setItems([]);
    lanesClear.current.clear();
  }, []);

  const configure = useCallback((config: Partial<DanmakuConfig>) => {
    cfgRef.current = { ...cfgRef.current, ...config };
  }, []);

  useImperativeHandle(ref, () => ({ send, clear, configure }), [
    send,
    clear,
    configure,
  ]);

  return (
    <div ref={containerRef} className="danmaku-layer" aria-hidden="true">
      {items.map((item) => (
        <div
          key={item.id}
          className="danmaku-item"
          style={{
            top: item.lane * LANE_HEIGHT + 8,
            color: item.color,
            backgroundColor: item.bgColor,
            borderRadius: BORDER_RADIUS[item.shape],
            animationDuration: `${item.duration}ms`,
            cursor: cfgRef.current.onClick ? "pointer" : "default",
          }}
          onClick={
            cfgRef.current.onClick
              ? () =>
                  cfgRef.current.onClick!({
                    text: item.text,
                    color: item.color,
                    bgColor: item.bgColor,
                    shape: item.shape,
                  })
              : undefined
          }
        >
          {item.text}
        </div>
      ))}
    </div>
  );
});
DanmakuOverlay.displayName = "DanmakuOverlay";
