import { CloudOff, LogIn, TriangleAlert, X } from "lucide-react";
import { useLocation } from "react-router";
import { labelSeparator } from "../../i18n";
import { useDevice, useQueueState, useSignInEnded } from "../../session/device";
import { useI18n } from "../../session/preferences";
import { IconButton, buttonClass } from "../../ui";

/**
 * What the device's queue has to say, above every screen (docs/quantified.md,
 * "Offline, a cold start, and signing in"): that the sign-in has ended, with
 * the way back into Cloudflare Access and how many entries wait for it; how
 * many entries wait once no answer came; and how many Hearth turned down
 * after they were logged here, until the person has read it.
 */
export function QueueBanner() {
  const { t, locale } = useI18n();
  const { queue } = useDevice();
  const state = useQueueState();
  const ended = useSignInEnded();
  const location = useLocation();

  const count = state.waiting.length;
  const kept = count === 1 ? t("queue.keptOne") : t("queue.keptMany", { count });
  const signIn = ended || (count > 0 && state.stuck === "signIn");
  const waiting = !signIn && count > 0 && (state.stuck === "network" || !state.live);
  const refused = state.refused.length;

  return (
    <div role="status" aria-live="polite">
      {signIn ? (
        <div
          data-testid="queue-sign-in"
          className="flex flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-line bg-warn px-6 py-2 text-warn-fg max-md:px-4"
        >
          <LogIn size={16} aria-hidden="true" className="flex-none" />
          <span className="min-w-0 flex-1 basis-60">
            {count > 0 ? (
              <>
                <span className="font-medium">{t("queue.signIn")}</span>
                {labelSeparator(locale)}
                {kept}
              </>
            ) : (
              t("queue.ended")
            )}
          </span>
          {/* A page load, not the router's: Access answers it with its sign-in page, then brings the person back here. */}
          <a href={`${location.pathname}${location.search}`} className={buttonClass({ size: "sm", variant: "primary" })}>
            {t("queue.signInButton")}
          </a>
        </div>
      ) : null}
      {waiting ? (
        <div
          data-testid="queue-waiting"
          className="flex items-center gap-2.5 border-b border-line bg-accent-soft px-6 py-2 text-fg max-md:px-4"
        >
          <CloudOff size={16} aria-hidden="true" className="flex-none" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{t("queue.waiting")}</span>
            {labelSeparator(locale)}
            {kept}
          </span>
        </div>
      ) : null}
      {refused > 0 ? (
        <div
          data-testid="queue-refused"
          className="flex items-center gap-2.5 border-b border-line bg-warn px-6 py-2 text-warn-fg max-md:px-4"
        >
          <TriangleAlert size={16} aria-hidden="true" className="flex-none" />
          <span className="min-w-0 flex-1">{refused === 1 ? t("queue.refusedOne") : t("queue.refusedMany", { count: refused })}</span>
          <IconButton label={t("queue.dismiss")} onClick={() => void queue.dismissRefused()}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
    </div>
  );
}
