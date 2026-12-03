import type { ButtonHTMLAttributes } from "react";
import { cx } from "../lib/cx";

/**
 * The chip look as a class string, for links: mark the current one with aria-current="page".
 * On phones a chip in a row of choices is 36px tall; a `tall` one, which does something the moment it is
 * tapped (the number sheet's "Same as yesterday" and its day, Today's kinds to start with), is the 44px
 * every button is there, and grows with its words where they wrap rather than letting them spill out of it.
 */
export function chipClass(className?: string, { tall = false }: { tall?: boolean } = {}): string {
  return cx(
    "inline-flex items-center rounded-full border border-line bg-transparent px-2.5 text-sm text-fg-2 max-md:px-3.5",
    tall ? "min-h-7 py-0.5 max-md:min-h-11" : "h-7 max-md:h-9",
    "aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:font-medium aria-pressed:text-accent-fg",
    "aria-[current=page]:border-accent aria-[current=page]:bg-accent-soft aria-[current=page]:font-medium aria-[current=page]:text-accent-fg",
    className,
  );
}

export type ChipProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-pressed"> & {
  /** Whether this choice is switched on. */
  pressed: boolean;
  /** A 44px touch target on phones, for a chip whose tap does something at once (`chipClass`). */
  tall?: boolean;
};

/** A small pill that toggles one choice among several that can be combined. */
export function Chip({ pressed, tall = false, className, type = "button", ...rest }: ChipProps) {
  return <button type={type} aria-pressed={pressed} className={chipClass(className, { tall })} {...rest} />;
}
