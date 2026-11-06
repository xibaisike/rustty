// derived from: openchamber/packages/ui/src/lib/utils.ts @ 2b94db847
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
