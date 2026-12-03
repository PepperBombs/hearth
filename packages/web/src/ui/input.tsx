import { useId, type ComponentProps, type ReactNode } from "react";
import { cx } from "../lib/cx";

/** A width of the caller's own, such as `w-28` or `w-auto`, with no variant before it. */
const OWN_WIDTH = /(?:^|\s)w-\S/;

/**
 * A single-line text box, its `ref` the <input> itself, as wide as its place unless `className` gives it
 * a width: `cx` only joins classes, and of two widths the stylesheet's order would pick `w-full`.
 * On phones it is 44px tall and uses 16px text so iOS does not zoom in.
 */
export function Input({ className, ...rest }: ComponentProps<"input">) {
  return (
    <input
      className={cx(
        "h-9 rounded-ctl border border-line bg-surface px-2.5 text-fg placeholder:text-fg-3",
        "aria-invalid:border-down disabled:opacity-55 max-md:h-11 max-md:text-lg",
        className !== undefined && OWN_WIDTH.test(className) ? null : "w-full",
        className,
      )}
      {...rest}
    />
  );
}

export type FieldProps = {
  label: ReactNode;
  /** Shown under the control in small muted text. */
  hint?: ReactNode;
  className?: string;
  /**
   * The control. A function receives the ids to put on the control, so the label and hint are
   * announced with it. Plain children are for groups that carry their own aria-label.
   */
  children: ReactNode | ((ids: { id: string; hintId: string | undefined }) => ReactNode);
};

/** A label, a control and an optional hint, stacked. */
export function Field({ label, hint, className, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const linked = typeof children === "function";
  return (
    <div className={cx("flex flex-col items-start gap-1.5", className)}>
      {linked ? (
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
      ) : (
        <span className="font-medium">{label}</span>
      )}
      {linked ? children({ id, hintId }) : children}
      {hint ? (
        <span id={hintId} className="text-xs text-fg-3">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
