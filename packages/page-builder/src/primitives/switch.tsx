import * as SwitchPrimitives from "@radix-ui/react-switch";
import React from "react";
import type { ThemeStyle } from "../models";
import { cn } from "./lib/utils";

export interface SwitchProps
  extends React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root> {
  theme?: ThemeStyle;
}

/**
 * A site-facing switch. Off is an outline with the knob in the muted text
 * color; on is filled with the primary color. The stock switch filled its off
 * track with the input color, which is a pale border tone in some themes and
 * solid foreground in others, so off looked either invisible or on.
 */
export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  SwitchProps
>(({ className = "", theme: _theme, ...props }, ref) => (
  <SwitchPrimitives.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      "disabled:cursor-not-allowed disabled:opacity-50",
      "data-[state=unchecked]:border-muted-foreground data-[state=unchecked]:bg-transparent",
      "data-[state=checked]:border-primary data-[state=checked]:bg-primary",
      className,
    )}
    {...props}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        // No shadow: themes like neobrutalism make shadows hard offsets, which
        // land far off a knob this small.
        "pointer-events-none block size-4 rounded-full shadow-none ring-0 transition-transform",
        "data-[state=unchecked]:translate-x-0.5 data-[state=unchecked]:bg-muted-foreground",
        "data-[state=checked]:translate-x-[1.375rem] data-[state=checked]:bg-primary-foreground",
      )}
    />
  </SwitchPrimitives.Root>
));
Switch.displayName = "Switch";
