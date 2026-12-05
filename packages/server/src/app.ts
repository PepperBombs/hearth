import {
  LOGGED_BY_HEADER,
  preferencesPatchSchema,
  type Health,
  type Session,
  type User,
} from "@hearth/shared";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { registerAssistantRoutes } from "./assistant/routes";
import { processClock, type Clock } from "./clock";
import { createGithubRuns, type GithubRuns } from "./github/runs";
import { registerGithubRoutes } from "./github/routes";
import { identifyFromConfig, type Identify } from "./auth";
import type { Config } from "./config";
import { knowsTimeZone } from "./days";
import type { Db } from "./db/database";
import { listSpacesForUser, updatePreferences } from "./db/people";
import { registerModelRoutes } from "./model/routes";
import { registerLeaderboardRoutes } from "./numbers/leaderboard-routes";
import { registerNumbersRoutes } from "./numbers/routes";
import { registerWealthRoutes } from "./wealth/routes";
import { groupRights } from "./groups/policy";
import { registerGroupRoutes } from "./groups/routes";
import { readBody } from "./http/body";
import type { Env, RequireMember } from "./http/env";
import { apiError, NOTHING_HERE, Refusal } from "./http/errors";
import { loopbackOnly, noStore, sameOrigin, securityHeaders } from "./http/security";
import { serveWebApp } from "./http/static";
import { resolveMember } from "./membership";
import { NO_WAY_OUT, type Outbound } from "./outbound";

export type AppOptions = {
  config: Config;
  db: Db;
  /** Defaults to the login method named by the configuration. */
  identify?: Identify;
  /** Receives unexpected errors. Defaults to the console. Nothing of them reaches the client. */
  logError?: (error: unknown) => void;
  /** For tests: the fetch every request to a person's model goes through (src/model/providers.ts). */
  modelFetch?: typeof fetch;
  /** For tests: the time now, which each person's today is worked out from, in the chat and for numbers. Defaults to the clock's. */
  now?: () => Date;
  /**
   * GitHub Trending's runs (src/github/runs.ts): the server's own, over its
   * one way out (serve.ts). Left out, the application makes its own over
   * `outbound` and `clock`, and with no `outbound` they reach no host.
   */
  github?: GithubRuns;
  outbound?: Outbound;
  clock?: Clock;
};

const MAX_BODY_BYTES = 64 * 1024;

/** Builds the application without listening, so tests can call it directly. */
export function createApp(options: AppOptions): Hono<Env> {
  const { config, db } = options;
  const identify = options.identify ?? identifyFromConfig(config.auth);
  const logError = options.logError ?? ((error: unknown) => console.error(error));

  /** Lets members through and puts the user on the context. */
  const requireMember: RequireMember = async (c, next) => {
    const identity = await identify(c.req.raw);
    if (!identity) {
      return apiError(c, 401, "unauthenticated", "This request carries no valid sign-in.");
    }
    const user = resolveMember(db, {
      email: identity.email,
      ownerEmail: config.ownerEmail,
      acceptLanguage: c.req.header("accept-language"),
    });
    if (!user) {
      return apiError(c, 403, "not_a_member", "This account has not been invited to this server.");
    }
    // A log a device kept and sends later names who logged it: under anyone else's sign-in, as when someone else
    // signed in on the device since, it is answered as an ended sign-in and waits there for its own person.
    const loggedBy = c.req.header(LOGGED_BY_HEADER);
    if (loggedBy !== undefined && loggedBy !== user.id) {
      return apiError(c, 401, "unauthenticated", "This was logged by someone other than the person signed in.");
    }
    c.set("user", user);
    return next();
  };

  const app = new Hono<Env>();

  app.use(securityHeaders());
  // Dev mode signs everyone in, so it answers this machine only: pages too, not just /api.
  if (config.auth.mode === "dev") app.use(loopbackOnly());

  app.use("/api/*", noStore());
  app.use("/api/*", sameOrigin({ allowLoopbackOrigins: config.auth.mode === "dev" }));
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => apiError(c, 413, "invalid_request", "The request body is too large."),
    }),
  );

  app.get("/api/health", (c) => {
    const body: Health = { ok: true, version: config.version };
    return c.json(body);
  });

  app.get("/api/session", requireMember, (c) => {
    const user = c.get("user");
    const body: Session = {
      user,
      spaces: listSpacesForUser(db, user.id),
      // The same answer the routes that create a group or invite someone ask for.
      ...groupRights(config, user),
      version: config.version,
    };
    return c.json(body);
  });

  app.patch("/api/me", requireMember, async (c) => {
    const patch = await readBody(c, preferencesPatchSchema);
    // Every "today" of the person's is worked out by Intl in this zone, so it must be one Intl knows.
    if (patch.timeZone !== undefined && !knowsTimeZone(patch.timeZone)) {
      throw new Refusal(400, "invalid_request", "timeZone: This server does not know a time zone by that name.", "timeZone");
    }
    const user = updatePreferences(db, c.get("user").id, patch);
    if (!user) throw new Error("The signed-in user disappeared while being updated.");
    return c.json(user satisfies User);
  });

  registerGroupRoutes(app, { db, config, requireMember });
  registerAssistantRoutes(app, { db, requireMember });
  const now = options.now ?? (() => new Date());
  registerNumbersRoutes(app, { db, requireMember, now, logError });
  registerLeaderboardRoutes(app, { db, requireMember, now });
  registerWealthRoutes(app, { db, requireMember, now });
  const runs =
    options.github ??
    createGithubRuns({ db, outbound: options.outbound ?? NO_WAY_OUT, clock: options.clock ?? processClock, now, logError });
  registerGithubRoutes(app, { db, requireMember, now, runs });
  registerModelRoutes(app, {
    db,
    config,
    requireMember,
    logError,
    ...(options.modelFetch ? { fetch: options.modelFetch } : {}),
    now,
  });

  app.all("/api", (c) => apiError(c, 404, "not_found", NOTHING_HERE));
  app.all("/api/*", (c) => apiError(c, 404, "not_found", NOTHING_HERE));

  app.get("*", serveWebApp(config.webDist));

  app.notFound((c) => apiError(c, 404, "not_found", NOTHING_HERE));

  app.onError((error, c) => {
    if (error instanceof Refusal) return apiError(c, error.status, error.code, error.message, error.place);
    if (error instanceof HTTPException && error.status < 500) {
      return apiError(c, error.status, "invalid_request", "The request could not be handled.");
    }
    logError(error);
    return apiError(c, 500, "internal", "Something went wrong on the server.");
  });

  return app;
}
