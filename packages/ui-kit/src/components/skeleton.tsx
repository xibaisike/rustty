// derived from: openchamber/packages/ui/src/components/ui/skeleton.tsx @ 2b94db847
import { cn } from "../lib/utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("bg-accent animate-pulse rounded-xl", className)}
      {...props}
    />
  );
}

export { Skeleton };
