import type { HTMLAttributes } from "react";
import { cx } from "../lib/cx";

/** A list of rows separated by hairlines, as used inside cards. */
export function Rows({ className, ...rest }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={cx("flex flex-col", className)} {...rest} />;
}

/**
 * One row. Text in it wraps, a long word or a pasted link included, so that it stays inside its card.
 * It is never squeezed below its content: in `Rows` of a greatest height, which scroll, a row would
 * otherwise shrink to its own least height, 36px or 44px, and its lines run over the next.
 */
export function Row({ className, ...rest }: HTMLAttributes<HTMLLIElement>) {
  return (
    <li
      className={cx(
        "flex min-h-9 min-w-0 shrink-0 items-center gap-2.5 border-t border-line py-1.5 wrap-anywhere first:border-t-0 max-md:min-h-11",
        className,
      )}
      {...rest}
    />
  );
}
