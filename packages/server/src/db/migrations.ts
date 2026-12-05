/**
 * Schema changes, in order. Never edit or reorder one that has shipped:
 * add a new entry with the next number instead.
 *
 * They are strings in code, not .sql files, so the bundled server needs no
 * extra files beside it.
 */
export type Migration = {
  /** Positive, unique, ascending. */
  id: number;
  name: string;
  sql: string;
};

export const MIGRATIONS: readonly Migration[] = [
  {
    id: 1,
    name: "users-spaces-invitations",
    sql: `
      CREATE TABLE users (
        id         TEXT PRIMARY KEY,
        email      TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
        name       TEXT NOT NULL,
        locale     TEXT NOT NULL CHECK (locale IN ('en', 'zh')),
        theme      TEXT NOT NULL CHECK (theme IN ('light', 'dark', 'system')),
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE spaces (
        id         TEXT PRIMARY KEY,
        kind       TEXT NOT NULL CHECK (kind IN ('personal', 'group')),
        name       TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users (id),
        created_at TEXT NOT NULL
      ) STRICT;

      -- Each person has exactly one personal space.
      CREATE UNIQUE INDEX spaces_one_personal_per_user
        ON spaces (created_by) WHERE kind = 'personal';

      CREATE TABLE space_members (
        space_id   TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
        user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        role       TEXT NOT NULL CHECK (role IN ('owner', 'member')),
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, user_id)
      ) STRICT;

      CREATE INDEX space_members_by_user ON space_members (user_id);

      -- People the owner has allowed in. A row is removed when its person first arrives.
      CREATE TABLE invitations (
        email      TEXT PRIMARY KEY CHECK (email = lower(email)),
        invited_by TEXT NOT NULL REFERENCES users (id),
        created_at TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    // The tables of the mini-app contract (docs/mini-app-contract.md, section A5).
    id: 2,
    name: "apps-in-spaces",
    sql: `
      -- A member whom an owner allows to add apps to the space. Owners always may.
      ALTER TABLE space_members
        ADD COLUMN can_add_apps INTEGER NOT NULL DEFAULT 0 CHECK (can_add_apps IN (0, 1));

      -- A space may have several owners and always keeps at least one: its
      -- first member is an owner, and the last owner can neither leave nor
      -- stop being one. When the space itself is deleted its row is already
      -- gone by the time its members are, and that is let through.
      CREATE TRIGGER space_members_first_is_owner
        BEFORE INSERT ON space_members
        WHEN NEW.role <> 'owner'
         AND NOT EXISTS (
               SELECT 1 FROM space_members WHERE space_id = NEW.space_id AND role = 'owner')
      BEGIN
        SELECT RAISE(ABORT, 'The first member of a space must be an owner.');
      END;

      CREATE TRIGGER space_members_keep_an_owner_on_delete
        BEFORE DELETE ON space_members
        WHEN OLD.role = 'owner'
         AND EXISTS (SELECT 1 FROM spaces WHERE id = OLD.space_id)
         AND NOT EXISTS (
               SELECT 1 FROM space_members
                WHERE space_id = OLD.space_id AND role = 'owner' AND user_id <> OLD.user_id)
      BEGIN
        SELECT RAISE(ABORT, 'A space must keep at least one owner.');
      END;

      CREATE TRIGGER space_members_keep_an_owner_on_update
        BEFORE UPDATE OF role, space_id ON space_members
        WHEN OLD.role = 'owner'
         AND (NEW.role <> 'owner' OR NEW.space_id <> OLD.space_id)
         AND NOT EXISTS (
               SELECT 1 FROM space_members
                WHERE space_id = OLD.space_id AND role = 'owner' AND user_id <> OLD.user_id)
      BEGIN
        SELECT RAISE(ABORT, 'A space must keep at least one owner.');
      END;

      -- A person added to a group before they first arrived on the server.
      -- The row says what they become when they do, and is removed then.
      CREATE TABLE space_invitations (
        space_id     TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
        email        TEXT NOT NULL CHECK (email = lower(email)),
        role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
        can_add_apps INTEGER NOT NULL DEFAULT 0 CHECK (can_add_apps IN (0, 1)),
        invited_by   TEXT NOT NULL REFERENCES users (id),
        created_at   TEXT NOT NULL,
        PRIMARY KEY (space_id, email)
      ) STRICT;

      -- An app added to a space: the saved setting that needs no redeploy.
      CREATE TABLE space_apps (
        -- No cascade: a space with app data is never deleted silently.
        space_id      TEXT NOT NULL REFERENCES spaces (id),
        -- The manifest's ID. There is no table of apps: code comes and goes with deploys.
        app_id        TEXT NOT NULL,
        -- What members of a group get unless app_access says otherwise.
        member_access TEXT NOT NULL DEFAULT 'none' CHECK (member_access IN ('none', 'view', 'edit')),
        created_by    TEXT NOT NULL REFERENCES users (id),
        created_at    TEXT NOT NULL,
        -- Set when the app is removed from the space. Its data is kept until deleted on purpose.
        removed_at    TEXT,
        PRIMARY KEY (space_id, app_id)
      ) STRICT;

      -- Every table below belongs to one app in one space and refers to
      -- space_apps with ON UPDATE CASCADE: moving an app to another space is
      -- one UPDATE of space_apps.space_id, which carries all of it along.
      -- Rows about one person also refer to space_members, so they go when
      -- the person leaves the space, and cannot follow an app into a space
      -- the person is not in.

      -- An owner's exception for one member. No row means space_apps.member_access.
      -- Owners always have edit.
      CREATE TABLE app_access (
        space_id   TEXT NOT NULL,
        app_id     TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        level      TEXT NOT NULL CHECK (level IN ('none', 'view', 'edit')),
        created_by TEXT NOT NULL REFERENCES users (id),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (space_id, app_id, user_id),
        FOREIGN KEY (space_id, app_id) REFERENCES space_apps (space_id, app_id)
          ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (space_id, user_id) REFERENCES space_members (space_id, user_id)
          ON DELETE CASCADE
      ) STRICT;

      -- Each person's own switch and pin. No row means switched on and not pinned.
      CREATE TABLE app_prefs (
        space_id TEXT NOT NULL,
        app_id   TEXT NOT NULL,
        user_id  TEXT NOT NULL,
        enabled  INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        pinned   INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
        PRIMARY KEY (space_id, app_id, user_id),
        FOREIGN KEY (space_id, app_id) REFERENCES space_apps (space_id, app_id)
          ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (space_id, user_id) REFERENCES space_members (space_id, user_id)
          ON DELETE CASCADE
      ) STRICT;

      -- Settings values: one JSON object for the space (user_id NULL) and one per person.
      -- RESTRICT: deleting a space_apps row cannot wipe settings by accident.
      CREATE TABLE app_settings (
        space_id   TEXT NOT NULL,
        app_id     TEXT NOT NULL,
        user_id    TEXT,
        data       TEXT NOT NULL CHECK (json_valid(data)),
        created_by TEXT NOT NULL REFERENCES users (id),
        updated_by TEXT NOT NULL REFERENCES users (id),
        updated_at TEXT NOT NULL,
        FOREIGN KEY (space_id, app_id) REFERENCES space_apps (space_id, app_id)
          ON UPDATE CASCADE ON DELETE RESTRICT,
        FOREIGN KEY (space_id, user_id) REFERENCES space_members (space_id, user_id)
          ON DELETE CASCADE
      ) STRICT;

      CREATE UNIQUE INDEX app_settings_one
        ON app_settings (space_id, app_id, coalesce(user_id, ''));

      -- Every mini-app's data, one JSON document per row.
      -- RESTRICT: deleting a space_apps row cannot wipe data by accident.
      CREATE TABLE app_rows (
        id         TEXT PRIMARY KEY,
        space_id   TEXT NOT NULL,
        app_id     TEXT NOT NULL,
        collection TEXT NOT NULL,
        data       TEXT NOT NULL CHECK (json_valid(data)),
        created_by TEXT NOT NULL REFERENCES users (id),
        updated_by TEXT NOT NULL REFERENCES users (id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (space_id, app_id) REFERENCES space_apps (space_id, app_id)
          ON UPDATE CASCADE ON DELETE RESTRICT
      ) STRICT;

      CREATE INDEX app_rows_by_scope ON app_rows (space_id, app_id, collection, created_at, id);
    `,
  },
  {
    // Scheduled jobs (docs/mini-app-contract.md, section C, "Table"). Its SQL
    // is in src/apps/jobs.ts.
    id: 3,
    name: "app-jobs",
    sql: `
      -- One app's job in one space: when it runs next and how its runs went. No row: it has not
      -- run there yet. Status, not data: it follows the app to another space and goes with its entry.
      CREATE TABLE app_jobs (
        space_id          TEXT NOT NULL,
        app_id            TEXT NOT NULL,
        job               TEXT NOT NULL,     -- its name in the app's server.ts
        next_run_at       TEXT NOT NULL,
        requested_at      TEXT,              -- someone asked for a run that has not started
        run_id            TEXT,              -- the run that holds the job now
        run_until         TEXT,              -- when that run counts as lost: its start + the time limit + 1 minute
        last_started_at   TEXT,
        last_succeeded_at TEXT,              -- when the last run that went well ended
        last_failed_at    TEXT,              -- when the last run that went wrong ended
        last_error        TEXT CHECK (last_error IS NULL OR length(last_error) <= 200),
        failures          INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),   -- in a row, for the backoff
        PRIMARY KEY (space_id, app_id, job),
        CHECK ((run_id IS NULL) = (run_until IS NULL)),
        FOREIGN KEY (space_id, app_id) REFERENCES space_apps (space_id, app_id)
          ON UPDATE CASCADE ON DELETE CASCADE
      ) STRICT;
    `,
  },
  {
    // The assistant (docs/mini-app-contract.md, section F, "The switches").
    // What it may do is worked out in VISIBLE (src/apps/installs.ts).
    id: 4,
    name: "assistant",
    sql: `
      -- What an assistant may do in the space, for the people in it: nothing, read, or read and
      -- change. Its owners choose; every space starts with nothing.
      ALTER TABLE spaces ADD COLUMN assistant TEXT NOT NULL DEFAULT 'none'
        CHECK (assistant IN ('none', 'view', 'edit'));

      -- 0 when the space's owners left the app out: an assistant gets nothing of it there.
      ALTER TABLE space_apps ADD COLUMN assistant INTEGER NOT NULL DEFAULT 1
        CHECK (assistant IN (0, 1));
    `,
  },
  {
    // Apps made in Hearth, and each person's own model (docs/platform.md).
    // Their SQL is in src/made/apps.ts and src/model/settings.ts.
    id: 5,
    name: "made-apps",
    sql: `
      -- An app made in Hearth: what it is, as a person's model wrote it. Its install is the
      -- space_apps row of the same app, so VISIBLE decides who may use it like any other app,
      -- and its rows are in app_rows. Deferred, so that the app and its install can be written
      -- in one transaction in either order; deleting the install deletes the app, which exists
      -- nowhere else.
      CREATE TABLE made_apps (
        app_id     TEXT PRIMARY KEY,
        space_id   TEXT NOT NULL,
        manifest   TEXT NOT NULL CHECK (json_valid(manifest)),
        html       TEXT NOT NULL,
        version    INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_by TEXT NOT NULL REFERENCES users (id),
        updated_by TEXT NOT NULL REFERENCES users (id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (space_id, app_id) REFERENCES space_apps (space_id, app_id)
          ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
      ) STRICT;

      -- Each person's own model: how to reach it and which one. The key is sealed with the
      -- server's secret (HEARTH_SECRET) and never leaves the server again.
      CREATE TABLE user_models (
        user_id    TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
        protocol   TEXT NOT NULL CHECK (protocol IN ('openai', 'anthropic')),
        base_url   TEXT NOT NULL,
        model      TEXT NOT NULL,
        sealed_key TEXT,
        updated_at TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    // Every version of an app made in Hearth, so that a change can be undone
    // (docs/platform.md, "Changing an app"). Its SQL is in src/made/apps.ts.
    id: 6,
    name: "made-app-versions",
    sql: `
      -- One version of a made app: what it was, who made it so, and what changed, in their words.
      -- made_apps holds the version in use; this table holds it too, and the ones before.
      CREATE TABLE made_app_versions (
        app_id     TEXT NOT NULL REFERENCES made_apps (app_id) ON DELETE CASCADE,
        version    INTEGER NOT NULL CHECK (version >= 1),
        manifest   TEXT NOT NULL CHECK (json_valid(manifest)),
        html       TEXT NOT NULL,
        note       TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
        created_by TEXT NOT NULL REFERENCES users (id),
        created_at TEXT NOT NULL,
        PRIMARY KEY (app_id, version)
      ) STRICT;

      -- Apps made before this have the one version they are at.
      INSERT INTO made_app_versions (app_id, version, manifest, html, note, created_by, created_at)
        SELECT app_id, version, manifest, html, '', updated_by, updated_at FROM made_apps;
    `,
  },
  {
    // The apps shipped with Hearth, which every install of the build's own
    // apps of the same name moves to (docs/platform.md, "Built-in apps").
    id: 7,
    name: "made-app-templates",
    sql: `
      -- The built-in app a made app was added from (src/made/catalog.ts), or NULL for one a model made.
      ALTER TABLE made_apps ADD COLUMN template TEXT;
      -- What the built-in app was (a hash of its manifest and page) when this copy was made or last
      -- brought up to date by Hearth; NULL once a person or their model changed the copy, which
      -- Hearth then leaves as it is (src/made/builtin.ts).
      ALTER TABLE made_apps ADD COLUMN template_hash TEXT;
    `,
  },
  {
    // The chat's history (docs/platform.md, "The chat"): each person's own
    // conversations with their model, per space. Its SQL is in src/model/chats.ts.
    id: 8,
    name: "chats",
    sql: `
      -- One conversation of a person's in a space. Only they ever read it, in a group too. It
      -- goes when they leave the space or are removed from it, as their other rows about it do.
      CREATE TABLE chats (
        id         TEXT PRIMARY KEY,
        space_id   TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,     -- when something was last said in it
        UNIQUE (id, space_id, user_id),
        FOREIGN KEY (space_id, user_id) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE
      ) STRICT;

      CREATE INDEX chats_of_person ON chats (space_id, user_id, updated_at);

      -- What was said and done in a conversation, in order: the person's message, the model's
      -- text of one step, a change it made, or why a turn ended. data is the entry without its kind.
      CREATE TABLE chat_entries (
        chat_id    TEXT NOT NULL,
        seq        INTEGER NOT NULL CHECK (seq >= 1),
        space_id   TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        kind       TEXT NOT NULL CHECK (kind IN ('user', 'model', 'action', 'failure')),
        data       TEXT NOT NULL CHECK (json_valid(data)),
        created_at TEXT NOT NULL,
        PRIMARY KEY (chat_id, seq),
        FOREIGN KEY (chat_id, space_id, user_id) REFERENCES chats (id, space_id, user_id) ON DELETE CASCADE
      ) STRICT;
    `,
  },
  {
    // What the model asks before it deletes (docs/platform.md, owner's decision 7): rows it
    // would delete, which go only when the person confirms. Its SQL is in src/model/confirmations.ts.
    id: 9,
    name: "chat-confirmations",
    sql: `
      -- One request of the model's to delete rows of an app, in a conversation of a person's, and
      -- where it stands. It belongs to the conversation, not to the app: it names the app by ID
      -- only, with no key to space_apps, so that it outlives the app (expired) and stays where
      -- it was asked when the app is moved. It goes with its conversation.
      CREATE TABLE chat_confirmations (
        id         TEXT PRIMARY KEY,
        chat_id    TEXT NOT NULL,
        space_id   TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        app_id     TEXT NOT NULL,
        collection TEXT NOT NULL,
        row_ids    TEXT NOT NULL CHECK (json_valid(row_ids)),   -- a JSON list of the rows' IDs
        status     TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'declined', 'expired')),
        deleted    INTEGER CHECK (deleted >= 0),                -- how many rows went, once confirmed
        created_at TEXT NOT NULL,
        decided_at TEXT,
        FOREIGN KEY (chat_id, space_id, user_id) REFERENCES chats (id, space_id, user_id) ON DELETE CASCADE
      ) STRICT;

      CREATE INDEX chat_confirmations_of_chat ON chat_confirmations (chat_id, space_id, user_id);
      CREATE INDEX chat_confirmations_of_app ON chat_confirmations (space_id, app_id, status);
    `,
  },
  {
    // The app center (docs/center.md): apps published to a group, and the copies made of them.
    // The SQL about published_apps is in src/center/published.ts, the SQL about copies in
    // src/made/apps.ts.
    id: 10,
    name: "published-apps",
    sql: `
      -- An app published to a group (docs/center.md): a snapshot of its manifest and page.
      -- It goes when its publisher leaves the group or is removed from it, and when
      -- the group is deleted, by the key to space_members, as chats do.
      CREATE TABLE published_apps (
        id              TEXT PRIMARY KEY,              -- 'p-' and 10 of [a-z0-9]
        space_id        TEXT NOT NULL,                 -- the group it is published to
        created_by      TEXT NOT NULL,                 -- the publisher
        source_space_id TEXT NOT NULL,                 -- where it was last published from, no key:
        source_app_id   TEXT NOT NULL,                 --   the source may move or go
        manifest        TEXT NOT NULL CHECK (json_valid(manifest)),
        html            TEXT NOT NULL,
        hash            TEXT NOT NULL,                 -- templateHash(manifest, html)
        revision        INTEGER NOT NULL CHECK (revision >= 1),
        note            TEXT NOT NULL CHECK (length(note) <= 200),   -- what changed, '' for none
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        -- A made app's ID is unique on the server and kept when it moves, so one app has one
        -- listing per group, wherever it lives now.
        UNIQUE (space_id, source_app_id),
        FOREIGN KEY (space_id, created_by) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE
      ) STRICT;

      CREATE INDEX published_apps_of_source ON published_apps (source_app_id);

      -- The published app a made app was copied from, NULL once it is unpublished.
      ALTER TABLE made_apps ADD COLUMN origin TEXT REFERENCES published_apps (id) ON DELETE SET NULL;
      -- So that unpublishing finds the copies to set NULL without reading every made app.
      CREATE INDEX made_apps_by_origin ON made_apps (origin);
      -- The hash of the snapshot it was copied from (or last updated to). It stays when the
      -- listing goes, so a copy is still known as one.
      ALTER TABLE made_apps ADD COLUMN origin_hash TEXT;
      -- The revision it was copied from (or last updated to).
      ALTER TABLE made_apps ADD COLUMN origin_revision INTEGER;
    `,
  },
  {
    // The platform of apps deleted, with its data, unexported (docs/quantified.md, "What goes"):
    // all but Money's and GitHub Trending's, held until Hearth's own pages take them in. The only
    // SQL that names held_apps beside this is in src/groups/members.ts.
    id: 11,
    name: "apps-deleted",
    sql: `
      -- Migration 11: the platform of apps deleted (docs/quantified.md). Money's and GitHub
      -- Trending's installs are held, untouched, until migrations 15 and 17 move them; a group's
      -- Trending is never moved, and goes when migration 18 drops the held tables.
      CREATE TABLE held_apps (
        space_id   TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
        app_id     TEXT NOT NULL,
        what       TEXT NOT NULL CHECK (what IN ('money', 'trending')),
        created_by TEXT NOT NULL REFERENCES users (id),
        PRIMARY KEY (space_id, app_id)
      ) STRICT;

      -- Held by what the app is: the built-in's template; an old install keyed 'trending'; or a
      -- copy from the app center (origin_hash stays when its listing goes) of Money's or
      -- Trending's shape, a copy of a copy among them.
      INSERT INTO held_apps (space_id, app_id, what, created_by)
      SELECT a.space_id, a.app_id,
             CASE WHEN m.app_id IS NULL THEN 'trending'
                  WHEN m.template IN ('money', 'trending') THEN m.template
                  WHEN json_type(m.manifest, '$.collections.hidden.fields.githubId') IS NOT NULL THEN 'trending'
                  ELSE 'money' END,
             a.created_by
        FROM space_apps a
        LEFT JOIN made_apps m ON m.space_id = a.space_id AND m.app_id = a.app_id
       WHERE (m.app_id IS NULL AND a.app_id = 'trending')
          OR m.template IN ('money', 'trending')
          OR (m.origin_hash IS NOT NULL
              AND ((json_type(m.manifest, '$.collections.accounts.fields.currency') IS NOT NULL
                    AND json_type(m.manifest, '$.collections.transactions.fields.kind') IS NOT NULL)
                OR json_type(m.manifest, '$.collections.hidden.fields.githubId') IS NOT NULL));

      -- The chat: every action entry is about apps, and so is every request to delete rows.
      DELETE FROM chat_entries WHERE kind = 'action';
      DROP TABLE chat_confirmations;

      -- Every other app's data, children first: app_rows and app_settings are RESTRICT.
      DELETE FROM app_rows WHERE NOT EXISTS
        (SELECT 1 FROM held_apps h WHERE h.space_id = app_rows.space_id AND h.app_id = app_rows.app_id);
      DELETE FROM app_settings WHERE NOT EXISTS
        (SELECT 1 FROM held_apps h WHERE h.space_id = app_settings.space_id AND h.app_id = app_settings.app_id);
      DELETE FROM app_access WHERE NOT EXISTS
        (SELECT 1 FROM held_apps h WHERE h.space_id = app_access.space_id AND h.app_id = app_access.app_id);
      DROP TABLE made_app_versions;
      DROP TABLE made_apps;
      DROP TABLE published_apps;
      DROP TABLE app_jobs;
      DROP TABLE app_prefs;
      DELETE FROM space_apps WHERE NOT EXISTS
        (SELECT 1 FROM held_apps h WHERE h.space_id = space_apps.space_id AND h.app_id = space_apps.app_id);
      ALTER TABLE space_members DROP COLUMN can_add_apps;
      ALTER TABLE space_invitations DROP COLUMN can_add_apps;
    `,
  },
  {
    // Each person's own day, units and currency (docs/quantified.md, "Days, weeks and units").
    // Everyone already on the server starts with metric, no zone and no currency of their own.
    id: 12,
    name: "days-and-units",
    sql: `
      -- Migration 12: each person's own day, units and currency (docs/quantified.md).
      -- An IANA name that the server's Intl knows, such as 'Asia/Shanghai'; NULL until first set.
      ALTER TABLE users ADD COLUMN time_zone TEXT CHECK (time_zone IS NULL OR length(time_zone) BETWEEN 1 AND 64);
      -- How numbers are shown to them and read from them; what is stored is always metric.
      ALTER TABLE users ADD COLUMN units TEXT NOT NULL DEFAULT 'metric' CHECK (units IN ('metric', 'us'));
      ALTER TABLE users ADD COLUMN jin INTEGER NOT NULL DEFAULT 0 CHECK (jin IN (0, 1));  -- body weight in 斤
      -- The currency totals are shown to them in; NULL: by their language (zh: CNY, en: USD).
      ALTER TABLE users ADD COLUMN currency TEXT CHECK (currency IS NULL OR length(currency) = 3);
    `,
  },
  {
    // The numbers core (docs/quantified.md, "Data model"): metrics and their entries, one entry
    // per log, added up when read. Their SQL is in src/numbers alone (numbers/seen.test.ts).
    id: 13,
    name: "numbers",
    sql: `
      -- Migration 13: numbers, in a person's own space or, Wealth's alone, a group's (docs/quantified.md).
      -- No cascade from spaces: deleteGroup deletes a group's metrics on purpose.
      CREATE TABLE metrics (
        space_id    TEXT NOT NULL REFERENCES spaces (id),
        id          TEXT NOT NULL,                       -- 'k-' and 10 of [a-z0-9]
        created_by  TEXT NOT NULL REFERENCES users (id),
        kind        TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 24),        -- 'sleep', 'steps', ..., 'own'
        name        TEXT CHECK (name IS NULL OR length(name) BETWEEN 1 AND 60), -- their words; NULL: the kind's
        unit        TEXT CHECK (unit IS NULL OR length(unit) BETWEEN 1 AND 16), -- a label, for 'own' alone
        currency    TEXT CHECK (currency IS NULL OR length(currency) = 3),      -- a balance's: its account's
        daily       TEXT NOT NULL CHECK (daily IN ('sum', 'mean', 'last')),
        better      TEXT NOT NULL CHECK (better IN ('higher', 'lower', 'neither')),
        target      REAL CHECK (target IS NULL OR target >= 0),                 -- in the stored unit
        target_per  TEXT NOT NULL DEFAULT 'day' CHECK (target_per IN ('day', 'week', 'month')),
        color       TEXT NOT NULL CHECK (length(color) BETWEEN 1 AND 16),       -- one of COLORS
        model       TEXT NOT NULL DEFAULT 'log' CHECK (model IN ('hidden', 'log', 'read')),
        loggers     TEXT NOT NULL DEFAULT 'members' CHECK (loggers IN ('members', 'owners')),  -- a group's own
        position    INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        PRIMARY KEY (space_id, id)
      ) STRICT;

      CREATE TABLE entries (
        space_id   TEXT NOT NULL,
        id         TEXT NOT NULL,                        -- 'e-' and 10 of [a-z0-9], made by the server
        metric_id  TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users (id),  -- who logged it; users are never deleted
        day        TEXT NOT NULL CHECK (date(day) IS day),   -- the writer's own date; refuses 2026-02-30
        at         TEXT,                                 -- the writer's time, with its offset
        value      REAL NOT NULL,                        -- in the stored unit; money in cents or fen
        currency   TEXT CHECK (currency IS NULL OR length(currency) = 3),
        tag        TEXT CHECK (tag IS NULL OR length(tag) BETWEEN 1 AND 40),   -- a category; a workout's name
        note       TEXT CHECK (note IS NULL OR length(note) <= 500),
        source     TEXT NOT NULL CHECK (length(source) BETWEEN 1 AND 24),       -- hand, chat, money, ...
        source_key TEXT NOT NULL CHECK (length(source_key) BETWEEN 1 AND 100),  -- a resend is the same entry
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (space_id, id),
        FOREIGN KEY (space_id, metric_id) REFERENCES metrics (space_id, id) ON DELETE CASCADE
      ) STRICT;

      CREATE INDEX entries_by_day ON entries (space_id, metric_id, day);
      CREATE UNIQUE INDEX entries_once ON entries (space_id, metric_id, source, source_key);

      -- A group keeps Wealth's numbers alone: its accounts' balances, Spending and Income (decision 9).
      CREATE TRIGGER metrics_in_a_group BEFORE INSERT ON metrics
        WHEN NEW.kind NOT IN ('balance', 'spending', 'income')
         AND EXISTS (SELECT 1 FROM spaces WHERE id = NEW.space_id AND kind = 'group')
      BEGIN
        SELECT RAISE(ABORT, 'A group keeps Wealth''s metrics alone: balances, Spending and Income.');
      END;
      -- A place on a leaderboard names its metric's kind and counts its days by their sum (migration 20).
      CREATE TRIGGER metrics_keep_kind BEFORE UPDATE OF space_id, kind, daily ON metrics
        WHEN NEW.space_id IS NOT OLD.space_id OR NEW.kind IS NOT OLD.kind OR NEW.daily IS NOT OLD.daily
      BEGIN
        SELECT RAISE(ABORT, 'A metric keeps its space, its kind and how its day adds up.');
      END;
    `,
  },
  {
    // Wealth (docs/quantified.md, "Wealth" and "Data model"): an account's type, who in a group
    // sees and logs its money, a space's rate, budgets, and what a move from a deleted app did.
    // Their SQL is in src/numbers alone (numbers/seen.test.ts).
    id: 14,
    name: "wealth",
    sql: `
      -- Migration 14: wealth (docs/quantified.md).
      ALTER TABLE metrics ADD COLUMN account TEXT CHECK (account IS NULL      -- a balance's type
        OR account IN ('cash', 'checking', 'savings', 'credit', 'investment', 'loan', 'other'));
      -- Who in a group sees its own money metric: every member, its owners, or its owners and the
      -- people metric_people lists. Always 'members' in a personal space.
      ALTER TABLE metrics ADD COLUMN seen_by TEXT NOT NULL DEFAULT 'members'
        CHECK (seen_by IN ('members', 'owners', 'listed'));

      -- Members, besides its owners, who see a group's money metric ('listed'), or log one its
      -- owners log ('may_log'). Leaving the group takes them off.
      CREATE TABLE metric_people (
        space_id   TEXT NOT NULL,
        metric_id  TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        may_log    INTEGER NOT NULL DEFAULT 0 CHECK (may_log IN (0, 1)),
        created_by TEXT NOT NULL REFERENCES users (id),   -- the owner who chose them, or who added Money
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, metric_id, user_id),
        FOREIGN KEY (space_id, metric_id) REFERENCES metrics (space_id, id) ON DELETE CASCADE,
        FOREIGN KEY (space_id, user_id) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE
      ) STRICT;

      -- Yuan to a dollar, for totals across the two; set by the space's owners.
      ALTER TABLE spaces ADD COLUMN cny_per_usd REAL CHECK (cny_per_usd IS NULL OR cny_per_usd BETWEEN 0.01 AND 1000);

      CREATE TABLE budgets (                             -- a month's, for one category of spending
        space_id   TEXT NOT NULL,
        metric_id  TEXT NOT NULL,
        category   TEXT NOT NULL CHECK (length(category) BETWEEN 1 AND 40),
        amount     REAL NOT NULL CHECK (amount >= 0),    -- in cents or fen
        currency   TEXT NOT NULL CHECK (length(currency) = 3),
        created_by TEXT NOT NULL REFERENCES users (id),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (space_id, metric_id, category),
        FOREIGN KEY (space_id, metric_id) REFERENCES metrics (space_id, id) ON DELETE CASCADE
      ) STRICT;

      CREATE TABLE moves (                               -- what a move from a deleted app did
        space_id      TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
        source_app_id TEXT NOT NULL,                     -- the held install, no key: it goes
        what          TEXT NOT NULL CHECK (what IN ('money', 'trending')),
        created_by    TEXT NOT NULL REFERENCES users (id),             -- who had added the app
        counts        TEXT NOT NULL CHECK (json_valid(counts)),        -- counts, never values
        moved_at      TEXT NOT NULL,
        PRIMARY KEY (space_id, source_app_id)
      ) STRICT;
    `,
  },
  {
    // Money's data moved into Wealth (docs/quantified.md, "Wealth", "The move, settled"): read
    // once from the held rows, which stay until migration 18 drops them. Tried against a port of
    // Money's own ledger in src/db/money-moved.test.ts.
    id: 15,
    name: "money-moved",
    sql: `
      -- Migration 15: Money's data moved into Wealth (docs/quantified.md, "Wealth", "The move, settled").
      -- For each held Money: its accounts become Balance metrics in its space; its balances are Money's
      -- balanceOn on every day its ledger changed, up to the day after the move in UTC; its expenses and
      -- income become entries of Spending and Income; its budgets merge into that Spending. Each is seen
      -- by exactly who could open that Money and logged by who could change it. It reads the held rows
      -- once and changes none of them (migration 18 drops them), never fails on a value Money's store
      -- took, and counts in moves, never as a value, what it could not carry. Its working tables (mm_*)
      -- are temporary and dropped at its end.

      -- When: the move's time and the last day a balance is carried to; and the white space
      -- JavaScript's trim() takes off, as Money trimmed a name.
      CREATE TEMP TABLE mm_when AS
      SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS at, date('now', '+1 day') AS horizon,
             char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202,
                  8232, 8233, 8239, 8287, 12288, 65279) AS ws;

      -- The held Moneys. A held one without its install (none is) is read as the narrowest: seen by
      -- owners alone, hidden from the model.
      CREATE TEMP TABLE mm_apps AS
      SELECT h.space_id, h.app_id, h.created_by, s.kind AS space_kind,
             coalesce(a.member_access, 'none') AS member_access, a.removed_at,
             coalesce(a.assistant, 0) AS assistant, coalesce(a.created_at, '') AS added_at,
             st.data AS settings, st.updated_at AS settings_at
        FROM held_apps h
        JOIN spaces s ON s.id = h.space_id
        LEFT JOIN space_apps a ON a.space_id = h.space_id AND a.app_id = h.app_id
        LEFT JOIN app_settings st ON st.space_id = h.space_id AND st.app_id = h.app_id AND st.user_id IS NULL
       WHERE h.what = 'money';

      -- Their rows, numbered as Money listed them (n), of which it read the first 5000 of each
      -- collection; NUL characters taken out of the JSON, where each is a backslash and u0000, an
      -- escaped backslash being two (SQLite's length() stops at a NUL).
      CREATE TEMP TABLE mm_rows AS
      SELECT space_id, app_id, id, collection, created_by, updated_by, created_at, updated_at, n,
             CASE WHEN json_valid(cleaned) THEN cleaned ELSE data END AS data
        FROM (SELECT r.space_id, r.app_id, r.id, r.collection, r.created_by, r.updated_by, r.created_at, r.updated_at, r.data,
                     replace(replace(replace(r.data, char(92, 92), char(1)), char(92) || 'u0000', ''), char(1), char(92, 92)) AS cleaned,
                     row_number() OVER (PARTITION BY r.space_id, r.app_id, r.collection ORDER BY r.created_at, r.rowid) AS n
                FROM app_rows r
                JOIN mm_apps m ON m.space_id = r.space_id AND m.app_id = r.app_id
               WHERE r.collection IN ('accounts', 'transactions', 'balances', 'budgets'));

      -- Accounts, read as Money read them (page.html:569-575, 641): an empty name is none ("Unknown
      -- account"), an unknown type "other", an unknown currency US dollars; the opening, 0 when it is
      -- not a number, is what it held at the end of the day it was added, timed by created_at.
      -- y is an amount in cents before rounding; a day is the real date, else its month's last day,
      -- else the day the row was written.
      CREATE TEMP TABLE mm_accounts AS
      SELECT a.*,
             CASE WHEN raw_day IS NULL THEN substr(created_at, 1, 10)
                  WHEN date(raw_day) IS raw_day THEN raw_day
                  ELSE coalesce(date(substr(raw_day, 1, 7) || '-01', '+1 month', '-1 day'), substr(created_at, 1, 10))
             END AS day,
             raw_day IS NOT NULL AND date(raw_day) IS NOT raw_day AS day_moved,
             CAST(CASE WHEN y - floor(y) >= 0.5 THEN floor(y) + 1 ELSE floor(y) END AS INTEGER) AS cents
        FROM (SELECT r.space_id, r.app_id, r.id AS row_id, r.n, r.created_by, r.created_at, r.updated_at,
                     CASE WHEN json_type(r.data, '$.name') = 'text' THEN trim(json_extract(r.data, '$.name'), w.ws) END AS full_name,
                     CASE WHEN json_type(r.data, '$.type') = 'text'
                           AND json_extract(r.data, '$.type') IN ('cash', 'checking', 'savings', 'credit', 'investment', 'loan', 'other')
                          THEN json_extract(r.data, '$.type') ELSE 'other' END AS account,
                     CASE WHEN json_type(r.data, '$.currency') = 'text' AND json_extract(r.data, '$.currency') = 'CNY' THEN 'CNY' ELSE 'USD' END AS currency,
                     CASE WHEN json_type(r.data, '$.opening') IN ('integer', 'real') THEN json_extract(r.data, '$.opening') * 100 ELSE 0 END AS y,
                     CASE WHEN json_type(r.data, '$.openedOn') = 'text'
                           AND json_extract(r.data, '$.openedOn') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
                          THEN substr(json_extract(r.data, '$.openedOn'), 1, 10) END AS raw_day,
                     json_type(r.data, '$.archived') = 'true' AS closed
                FROM mm_rows r, mm_when w
               WHERE r.collection = 'accounts' AND r.n <= 5000) a;

      -- Balances written down: of an account Money knew, on a date, with a number (else Money skipped it).
      -- Cents are compared by range, never by abs(): an amount of 10^17 or more makes them SQLite's
      -- smallest whole number, whose abs() stops the migration with "integer overflow".
      CREATE TEMP TABLE mm_written AS
      SELECT b.*,
             CASE WHEN raw_day IS NULL THEN substr(created_at, 1, 10)
                  WHEN date(raw_day) IS raw_day THEN raw_day
                  ELSE coalesce(date(substr(raw_day, 1, 7) || '-01', '+1 month', '-1 day'), substr(created_at, 1, 10))
             END AS day,
             raw_day IS NOT NULL AND date(raw_day) IS NOT raw_day AS day_moved,
             CAST(CASE WHEN y - floor(y) >= 0.5 THEN floor(y) + 1 ELSE floor(y) END AS INTEGER) AS cents
        FROM (SELECT r.space_id, r.app_id, r.id AS row_id, r.n, r.created_by, r.updated_by, r.created_at, r.updated_at,
                     CASE WHEN json_type(r.data, '$.account') = 'text' THEN json_extract(r.data, '$.account') END AS account,
                     CASE WHEN json_type(r.data, '$.date') = 'text'
                           AND json_extract(r.data, '$.date') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
                          THEN substr(json_extract(r.data, '$.date'), 1, 10) END AS raw_day,
                     CASE WHEN json_type(r.data, '$.balance') IN ('integer', 'real') THEN json_extract(r.data, '$.balance') * 100 END AS y
                FROM mm_rows r
               WHERE r.collection = 'balances') b;
      ALTER TABLE mm_written ADD COLUMN ok INTEGER NOT NULL DEFAULT 0;
      UPDATE mm_written SET ok = 1
       WHERE n <= 5000 AND raw_day IS NOT NULL AND y IS NOT NULL AND cents > -1000000000000 AND cents < 1000000000000
         AND EXISTS (SELECT 1 FROM mm_accounts a WHERE a.space_id = mm_written.space_id AND a.app_id = mm_written.app_id AND a.row_id = mm_written.account);

      -- Entries: expense, income, transfer or adjust, each moving the accounts Money knew of by
      -- Money's effects() (page.html:590-607), y the first account's, y_to a transfer's other's.
      CREATE TEMP TABLE mm_txs AS
      SELECT t.*,
             CASE WHEN raw_day IS NULL THEN substr(created_at, 1, 10)
                  WHEN date(raw_day) IS raw_day THEN raw_day
                  ELSE coalesce(date(substr(raw_day, 1, 7) || '-01', '+1 month', '-1 day'), substr(created_at, 1, 10))
             END AS day,
             raw_day IS NOT NULL AND date(raw_day) IS NOT raw_day AS day_moved,
             CAST(CASE WHEN y - floor(y) >= 0.5 THEN floor(y) + 1 ELSE floor(y) END AS INTEGER) AS cents,
             CAST(CASE WHEN y_to - floor(y_to) >= 0.5 THEN floor(y_to) + 1 ELSE floor(y_to) END AS INTEGER) AS cents_to,
             EXISTS (SELECT 1 FROM mm_accounts a WHERE a.space_id = t.space_id AND a.app_id = t.app_id AND a.row_id = t.account) AS from_known,
             kind = 'transfer' AND EXISTS (SELECT 1 FROM mm_accounts a WHERE a.space_id = t.space_id AND a.app_id = t.app_id AND a.row_id = t.to_account) AS to_known
        FROM (SELECT r.space_id, r.app_id, r.id AS row_id, r.n, r.created_by, r.created_at, r.updated_at, kind, account, to_account, category, note, raw_day,
                     CASE kind WHEN 'expense' THEN -abs(amount) WHEN 'income' THEN abs(amount) WHEN 'transfer' THEN -abs(amount) ELSE amount END * 100 AS y,
                     CASE WHEN kind = 'transfer' THEN abs(coalesce(to_amount, amount)) * 100 END AS y_to
                FROM (SELECT r.*,
                             CASE WHEN json_type(r.data, '$.kind') = 'text' THEN json_extract(r.data, '$.kind') END AS kind,
                             CASE WHEN json_type(r.data, '$.amount') IN ('integer', 'real') THEN json_extract(r.data, '$.amount') END AS amount,
                             CASE WHEN json_type(r.data, '$.account') = 'text' THEN json_extract(r.data, '$.account') END AS account,
                             CASE WHEN json_type(r.data, '$.toAccount') = 'text' THEN json_extract(r.data, '$.toAccount') END AS to_account,
                             CASE WHEN json_type(r.data, '$.toAmount') IN ('integer', 'real') THEN json_extract(r.data, '$.toAmount') END AS to_amount,
                             CASE WHEN json_type(r.data, '$.category') = 'text' THEN trim(json_extract(r.data, '$.category'), w.ws) END AS category,
                             CASE WHEN json_type(r.data, '$.note') = 'text' THEN trim(json_extract(r.data, '$.note'), w.ws) END AS note,
                             CASE WHEN json_type(r.data, '$.date') = 'text'
                                   AND json_extract(r.data, '$.date') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
                                  THEN substr(json_extract(r.data, '$.date'), 1, 10) END AS raw_day
                        FROM mm_rows r, mm_when w
                       WHERE r.collection = 'transactions') r) t;
      -- Read: a kind Money knew, a number under 10^12 cents, and an account Money knew (one of a
      -- transfer's two at least).
      ALTER TABLE mm_txs ADD COLUMN ok INTEGER NOT NULL DEFAULT 0;
      UPDATE mm_txs SET ok = 1
       WHERE n <= 5000 AND kind IN ('expense', 'income', 'transfer', 'adjust') AND y IS NOT NULL
         AND cents > -1000000000000 AND cents < 1000000000000
         AND (kind <> 'transfer' OR (cents_to > -1000000000000 AND cents_to < 1000000000000))
         AND (from_known OR to_known);

      -- What moved each account on each day up to the day after the move: every entry read, upcoming
      -- expenses and income kept out of balances, later transfers and corrections not carried.
      CREATE TEMP TABLE mm_moves AS
      SELECT t.space_id, t.app_id, t.account, t.day, t.created_at AS at, t.created_by, t.n, t.cents
        FROM mm_txs t, mm_when w WHERE t.ok AND t.from_known AND t.day <= w.horizon
      UNION ALL
      SELECT t.space_id, t.app_id, t.to_account, t.day, t.created_at, t.created_by, t.n, t.cents_to
        FROM mm_txs t, mm_when w WHERE t.ok AND t.to_known AND t.day <= w.horizon;
      CREATE INDEX temp.mm_moves_by_day ON mm_moves (space_id, app_id, account, day);

      -- The balances Money's balanceOn starts from: each account's written balance of a day, the last
      -- Money listed, and its opening on the day it was added unless a balance was written for that day.
      CREATE TEMP TABLE mm_snaps AS
      SELECT space_id, app_id, account, day, cents AS value, updated_at AS at, updated_by AS writer
        FROM (SELECT b.*, row_number() OVER (PARTITION BY b.space_id, b.app_id, b.account, b.day ORDER BY b.n DESC) AS last
                FROM mm_written b, mm_when w WHERE b.ok AND b.day <= w.horizon)
       WHERE last = 1
      UNION ALL
      SELECT a.space_id, a.app_id, a.row_id, a.day, CASE WHEN a.cents > -1000000000000 AND a.cents < 1000000000000 THEN a.cents ELSE 0 END, a.created_at, a.created_by
        FROM mm_accounts a, mm_when w
       WHERE a.day <= w.horizon
         AND NOT EXISTS (SELECT 1 FROM mm_written b WHERE b.ok AND b.space_id = a.space_id AND b.app_id = a.app_id
                            AND b.account = a.row_id AND b.day = a.day);
      CREATE INDEX temp.mm_snaps_by_day ON mm_snaps (space_id, app_id, account, day);

      -- An account's balance at the end of day p.day, up to the day after the move: Money's balanceOn.
      -- s is the last balance written on or before it (an opening counts, timed by created_at); before
      -- any, what entries moved up to then. A day an entry moved it is money_ledger, else money.
      CREATE TEMP TABLE mm_points AS
      SELECT p.space_id, p.app_id, p.account, p.day,
             coalesce(s.value
                        + (SELECT coalesce(sum(e.cents), 0) FROM mm_moves e WHERE e.space_id = p.space_id
                            AND e.app_id = p.app_id AND e.account = p.account AND e.day = s.day AND e.at > s.at)
                        + (SELECT coalesce(sum(e.cents), 0) FROM mm_moves e WHERE e.space_id = p.space_id
                            AND e.app_id = p.app_id AND e.account = p.account AND e.day > s.day AND e.day <= p.day),
                      (SELECT coalesce(sum(e.cents), 0) FROM mm_moves e WHERE e.space_id = p.space_id
                          AND e.app_id = p.app_id AND e.account = p.account AND e.day <= p.day)) AS value,
             CASE WHEN EXISTS (SELECT 1 FROM mm_moves e WHERE e.space_id = p.space_id AND e.app_id = p.app_id
                                  AND e.account = p.account AND e.day = p.day) THEN 'money_ledger' ELSE 'money' END AS source,
             -- Written by whoever wrote the day's last balance or entry, at that time.
             (SELECT writer FROM (SELECT x.at, 1 AS written, 0 AS n, x.writer FROM mm_snaps x
                                    WHERE x.space_id = p.space_id AND x.app_id = p.app_id AND x.account = p.account AND x.day = p.day
                                  UNION ALL
                                  SELECT e.at, 0, e.n, e.created_by FROM mm_moves e
                                    WHERE e.space_id = p.space_id AND e.app_id = p.app_id AND e.account = p.account AND e.day = p.day)
               ORDER BY at DESC, written DESC, n DESC LIMIT 1) AS writer,
             (SELECT max(at) FROM (SELECT x.at FROM mm_snaps x
                                    WHERE x.space_id = p.space_id AND x.app_id = p.app_id AND x.account = p.account AND x.day = p.day
                                  UNION ALL
                                  SELECT e.at FROM mm_moves e
                                    WHERE e.space_id = p.space_id AND e.app_id = p.app_id AND e.account = p.account AND e.day = p.day)) AS at
        FROM (SELECT space_id, app_id, account, day FROM mm_snaps
              UNION
              SELECT space_id, app_id, account, day FROM mm_moves) p
        LEFT JOIN mm_snaps s ON s.space_id = p.space_id AND s.app_id = p.app_id AND s.account = p.account
         AND s.day = (SELECT max(x.day) FROM mm_snaps x WHERE x.space_id = p.space_id AND x.app_id = p.app_id
                         AND x.account = p.account AND x.day <= p.day);

      -- Who could open each Money in a group, and who could change it: its owners always, any other
      -- member by their exception, else by what members got (member_access).
      CREATE TEMP TABLE mm_levels AS
      SELECT a.space_id, a.app_id, m.user_id,
             CASE WHEN m.role = 'owner' THEN 'owner' ELSE coalesce(x.level, a.member_access) END AS level
        FROM mm_apps a
        JOIN space_members m ON m.space_id = a.space_id
        LEFT JOIN app_access x ON x.space_id = a.space_id AND x.app_id = a.app_id AND x.user_id = m.user_id
       WHERE a.space_kind = 'group';

      -- Who sees what was moved: every member where every member could open it, newcomers too; its
      -- owners where no one else could; else its owners and the people listed. Who logs it: everyone
      -- who sees it where each of them could change it, newcomers too; else its owners and each person
      -- who could, may_log. No audience grows or shrinks.
      CREATE TEMP TABLE mm_audiences AS
      SELECT space_id, app_id, seen_by,
             CASE WHEN space_kind = 'personal' THEN 'members'
                  WHEN seen_by = 'members' AND member_access = 'edit' AND NOT viewers THEN 'members'
                  WHEN seen_by = 'listed' AND NOT viewers THEN 'members'
                  ELSE 'owners' END AS loggers
        FROM (SELECT a.space_id, a.app_id, a.space_kind, a.member_access,
                     CASE WHEN a.space_kind = 'personal' THEN 'members'
                          WHEN a.member_access IN ('view', 'edit') AND NOT EXISTS (SELECT 1 FROM mm_levels l
                                 WHERE l.space_id = a.space_id AND l.app_id = a.app_id AND l.level = 'none') THEN 'members'
                          WHEN NOT EXISTS (SELECT 1 FROM mm_levels l
                                 WHERE l.space_id = a.space_id AND l.app_id = a.app_id AND l.level IN ('view', 'edit')) THEN 'owners'
                          ELSE 'listed' END AS seen_by,
                     EXISTS (SELECT 1 FROM mm_levels l WHERE l.space_id = a.space_id AND l.app_id = a.app_id AND l.level = 'view') AS viewers
                FROM mm_apps a);

      CREATE TEMP TABLE mm_listed AS
      SELECT l.space_id, l.app_id, l.user_id, l.level = 'edit' AS may_log
        FROM mm_levels l JOIN mm_audiences d ON d.space_id = l.space_id AND d.app_id = l.app_id
       WHERE (d.seen_by = 'listed' AND l.level IN ('view', 'edit'))
          OR (d.seen_by = 'members' AND d.loggers = 'owners' AND l.level = 'edit');

      -- Each Money's audience as one text: Moneys of a space with the same one share one pair of
      -- Spending and Income; a narrower one gets its own.
      CREATE TEMP TABLE mm_keys AS
      SELECT d.space_id, d.app_id, d.seen_by, d.loggers,
             d.seen_by || '|' || d.loggers || '|' || coalesce((SELECT group_concat(l.user_id || ':' || l.may_log, ',' ORDER BY l.user_id)
                                                                FROM mm_listed l WHERE l.space_id = d.space_id AND l.app_id = d.app_id), '') AS audience
        FROM mm_audiences d;

      -- Expenses and income, as entries of Spending and Income: of an account Money knew, in its
      -- currency, on their own days, upcoming ones too; a category is a tag, cut to 40, a note cut to 500.
      CREATE TEMP TABLE mm_flows AS
      SELECT t.space_id, t.app_id, k.audience, t.kind, t.row_id, t.n, t.created_by, t.created_at, t.updated_at, t.day, t.day_moved,
             CASE t.kind WHEN 'expense' THEN -t.cents ELSE t.cents END AS value, a.currency,
             CASE WHEN t.category = '' THEN NULL ELSE trim(substr(t.category, 1, 40), w.ws) END AS tag,
             CASE WHEN t.note = '' THEN NULL ELSE trim(substr(t.note, 1, 500), w.ws) END AS note,
             coalesce(length(t.category) > 40, 0) + coalesce(length(t.note) > 500, 0) AS cut
        FROM mm_txs t
        JOIN mm_accounts a ON a.space_id = t.space_id AND a.app_id = t.app_id AND a.row_id = t.account
        JOIN mm_keys k ON k.space_id = t.space_id AND k.app_id = t.app_id, mm_when w
       WHERE t.ok AND t.kind IN ('expense', 'income');

      -- Budgets: a category and a number from 0 up, in Money's main currency (base); the last written
      -- of a category wins among the Moneys that share a Spending.
      CREATE TEMP TABLE mm_budgets AS
      SELECT b.*, CAST(CASE WHEN y - floor(y) >= 0.5 THEN floor(y) + 1 ELSE floor(y) END AS INTEGER) AS cents
        FROM (SELECT r.space_id, r.app_id, k.audience, r.id AS row_id, r.n, r.created_by, r.updated_at,
                     CASE WHEN json_type(r.data, '$.category') = 'text' THEN trim(json_extract(r.data, '$.category'), w.ws) END AS full_category,
                     CASE WHEN json_type(r.data, '$.amount') IN ('integer', 'real') THEN json_extract(r.data, '$.amount') * 100 END AS y,
                     CASE WHEN json_extract(m.settings, '$.base') = 'CNY' THEN 'CNY' ELSE 'USD' END AS currency
                FROM mm_rows r
                JOIN mm_apps m ON m.space_id = r.space_id AND m.app_id = r.app_id
                JOIN mm_keys k ON k.space_id = r.space_id AND k.app_id = r.app_id, mm_when w
               WHERE r.collection = 'budgets') b;
      ALTER TABLE mm_budgets ADD COLUMN ok INTEGER NOT NULL DEFAULT 0;
      UPDATE mm_budgets SET ok = 1
       WHERE n <= 5000 AND full_category IS NOT NULL AND full_category <> '' AND y IS NOT NULL AND y >= 0 AND cents < 1000000000000;

      -- The metrics to make: an account each, in the order Money listed them, then each audience's
      -- Spending (where it has expenses or budgets) and Income (where it has income), archived when
      -- every Money behind it was removed, hidden from the model when any was left out for it.
      CREATE TEMP TABLE mm_new AS
      SELECT a.space_id, 0 AS ord, m.added_at AS ord_at, a.n AS ord_n, a.row_id AS ref, k.audience, a.app_id,
             'balance' AS kind,
             CASE WHEN a.full_name IS NULL OR a.full_name = '' THEN NULL ELSE trim(substr(a.full_name, 1, 60), w.ws) END AS name,
             a.currency, a.account, 'last' AS daily, 'higher' AS better,
             CASE WHEN m.assistant = 0 THEN 'hidden' ELSE 'log' END AS model,
             k.seen_by, k.loggers,
             CASE WHEN a.closed THEN a.updated_at ELSE m.removed_at END AS archived_at,
             a.created_by, a.created_at, a.updated_at
        FROM mm_accounts a
        JOIN mm_apps m ON m.space_id = a.space_id AND m.app_id = a.app_id
        JOIN mm_keys k ON k.space_id = a.space_id AND k.app_id = a.app_id, mm_when w
      UNION ALL
      SELECT g.space_id, CASE g.kind WHEN 'spending' THEN 1 ELSE 2 END, g.first_at, 0, g.kind || '|' || g.audience, g.audience, g.first_app,
             g.kind, NULL, NULL, NULL, 'sum', CASE g.kind WHEN 'spending' THEN 'lower' ELSE 'higher' END,
             CASE WHEN g.hidden THEN 'hidden' ELSE 'log' END, g.seen_by, g.loggers,
             CASE WHEN g.open = 0 THEN g.removed_at END, g.created_by, w.at, w.at
        FROM (SELECT k.space_id, k.audience, f.kind, k.seen_by, k.loggers,
                     min(m.added_at) AS first_at, min(m.assistant) = 0 AS hidden,
                     sum(m.removed_at IS NULL) AS open, max(m.removed_at) AS removed_at,
                     (SELECT m2.app_id FROM mm_apps m2 JOIN mm_keys k2 ON k2.space_id = m2.space_id AND k2.app_id = m2.app_id
                       WHERE k2.space_id = k.space_id AND k2.audience = k.audience ORDER BY m2.added_at, m2.app_id LIMIT 1) AS first_app,
                     (SELECT m2.created_by FROM mm_apps m2 JOIN mm_keys k2 ON k2.space_id = m2.space_id AND k2.app_id = m2.app_id
                       WHERE k2.space_id = k.space_id AND k2.audience = k.audience ORDER BY m2.added_at, m2.app_id LIMIT 1) AS created_by
                FROM mm_keys k
                JOIN mm_apps m ON m.space_id = k.space_id AND m.app_id = k.app_id
                JOIN (SELECT 'spending' AS kind UNION ALL SELECT 'income') f
               WHERE (f.kind = 'spending' AND (EXISTS (SELECT 1 FROM mm_flows x WHERE x.space_id = k.space_id AND x.audience = k.audience AND x.kind = 'expense')
                                             OR EXISTS (SELECT 1 FROM mm_budgets x WHERE x.ok AND x.space_id = k.space_id AND x.audience = k.audience)))
                  OR (f.kind = 'income' AND EXISTS (SELECT 1 FROM mm_flows x WHERE x.space_id = k.space_id AND x.audience = k.audience AND x.kind = 'income'))
               GROUP BY k.space_id, k.audience, f.kind, k.seen_by, k.loggers) g, mm_when w;

      -- Their IDs, 'k-u' and a number: shortId never writes a "u", so none is taken already; their
      -- places after the space's other metrics, and the seven colours in turn.
      CREATE TEMP TABLE mm_metrics AS
      SELECT n.*, 'k-u' || printf('%09d', n.rn) AS id,
             coalesce((SELECT max(x.position) + 1 FROM metrics x WHERE x.space_id = n.space_id), 0) + n.rn - 1 AS position,
             json_extract('["green", "purple", "teal", "amber", "pink", "orange", "blue"]', '$[' || ((n.rn - 1) % 7) || ']') AS color
        FROM (SELECT *, row_number() OVER (PARTITION BY space_id ORDER BY ord, ord_at, app_id, ord_n, ref) AS rn FROM mm_new) n;

      INSERT INTO metrics (space_id, id, created_by, kind, name, unit, currency, daily, better, target, target_per, color, model,
                           loggers, position, archived_at, created_at, updated_at, account, seen_by)
      SELECT space_id, id, created_by, kind, name, NULL, currency, daily, better, NULL, 'day', color, model,
             loggers, position, archived_at, created_at, updated_at, account, seen_by
        FROM mm_metrics;

      -- Who is listed on each, chosen by whoever had added that Money.
      INSERT INTO metric_people (space_id, metric_id, user_id, may_log, created_by, created_at)
      SELECT x.space_id, x.id, l.user_id, l.may_log, m.created_by, w.at
        FROM mm_metrics x
        JOIN mm_listed l ON l.space_id = x.space_id AND l.app_id = x.app_id
        JOIN mm_apps m ON m.space_id = x.space_id AND m.app_id = x.app_id, mm_when w;

      -- The entries: each account's balances, then Spending and Income, 'e-u' and a number each.
      CREATE TEMP TABLE mm_entries AS
      SELECT x.space_id, x.id AS metric_id, p.writer AS created_by, p.day, p.value, a.currency, NULL AS tag, NULL AS note,
             p.source, p.day AS source_key, p.at AS created_at, p.at AS updated_at, 0 AS ord, p.account AS ref
        FROM mm_points p
        JOIN mm_accounts a ON a.space_id = p.space_id AND a.app_id = p.app_id AND a.row_id = p.account
        JOIN mm_metrics x ON x.space_id = p.space_id AND x.ref = p.account AND x.kind = 'balance'
      UNION ALL
      SELECT f.space_id, x.id, f.created_by, f.day, f.value, f.currency, f.tag, f.note,
             'money', f.row_id, f.created_at, f.updated_at, 1, f.row_id
        FROM mm_flows f
        JOIN mm_metrics x ON x.space_id = f.space_id AND x.ref = CASE f.kind WHEN 'expense' THEN 'spending' ELSE 'income' END || '|' || f.audience;

      INSERT INTO entries (space_id, id, metric_id, created_by, day, at, value, currency, tag, note, source, source_key, created_at, updated_at)
      SELECT space_id, 'e-u' || printf('%09d', row_number() OVER (PARTITION BY space_id ORDER BY ord, metric_id, day, ref)), metric_id,
             created_by, day, NULL, value, currency, tag, note, source,
             CASE WHEN length(source_key) <= 100 THEN source_key
                  ELSE 'e-u' || printf('%09d', row_number() OVER (PARTITION BY space_id ORDER BY ord, metric_id, day, ref)) END,
             created_at, updated_at
        FROM mm_entries;

      -- Budgets, into each audience's Spending.
      INSERT INTO budgets (space_id, metric_id, category, amount, currency, created_by, updated_at)
      SELECT space_id, metric_id, category, cents, currency, created_by, updated_at
        FROM (SELECT b.space_id, x.id AS metric_id, trim(substr(b.full_category, 1, 40), w.ws) AS category, b.cents, b.currency,
                     b.created_by, b.updated_at,
                     row_number() OVER (PARTITION BY b.space_id, x.id, trim(substr(b.full_category, 1, 40), w.ws)
                                        ORDER BY b.updated_at DESC, b.n DESC, b.app_id DESC) AS last
                FROM mm_budgets b
                JOIN mm_metrics x ON x.space_id = b.space_id AND x.ref = 'spending|' || b.audience, mm_when w
               WHERE b.ok)
       WHERE last = 1;

      -- Each space's rate: the newest in range among its Moneys; 7.2, what Money showed, where one set
      -- none; none where each was out of range.
      CREATE TEMP TABLE mm_rates AS
      SELECT space_id,
             (SELECT json_extract(m.settings, '$.rate') FROM mm_apps m
               WHERE m.space_id = s.space_id AND json_type(m.settings, '$.rate') IN ('integer', 'real')
                 AND json_extract(m.settings, '$.rate') BETWEEN 0.01 AND 1000
               ORDER BY m.settings_at DESC, m.added_at DESC, m.app_id DESC LIMIT 1) AS in_range,
             EXISTS (SELECT 1 FROM mm_apps m WHERE m.space_id = s.space_id
                       AND coalesce(json_type(m.settings, '$.rate'), '') NOT IN ('integer', 'real')) AS unset
        FROM (SELECT DISTINCT space_id FROM mm_apps) s;

      UPDATE spaces
         SET cny_per_usd = (SELECT coalesce(r.in_range, CASE WHEN r.unset THEN 7.2 END) FROM mm_rates r WHERE r.space_id = spaces.id)
       WHERE id IN (SELECT space_id FROM mm_rates);

      -- Each person's currency, from their own Money's main currency (the newest set), where they have
      -- chosen none.
      UPDATE users
         SET currency = (SELECT CASE WHEN json_extract(m.settings, '$.base') = 'CNY' THEN 'CNY' ELSE 'USD' END
                           FROM mm_apps m JOIN spaces s ON s.id = m.space_id
                          WHERE s.kind = 'personal' AND s.created_by = users.id
                          ORDER BY m.settings_at IS NULL, m.settings_at DESC, m.added_at DESC, m.app_id DESC LIMIT 1)
       WHERE currency IS NULL
         AND EXISTS (SELECT 1 FROM mm_apps m JOIN spaces s ON s.id = m.space_id WHERE s.kind = 'personal' AND s.created_by = users.id);

      -- What each move did, for its space's owners: counts, never values.
      INSERT INTO moves (space_id, source_app_id, what, created_by, counts, moved_at)
      SELECT m.space_id, m.app_id, 'money', m.created_by,
             json_object(
               'accounts', (SELECT count(*) FROM mm_accounts a WHERE a.space_id = m.space_id AND a.app_id = m.app_id),
               'entries', (SELECT count(*) FROM mm_txs t WHERE t.space_id = m.space_id AND t.app_id = m.app_id AND t.ok
                             AND (t.kind IN ('expense', 'income') AND t.from_known OR t.day <= w.horizon)),
               'upcoming', (SELECT count(*) FROM mm_flows f WHERE f.space_id = m.space_id AND f.app_id = m.app_id AND f.day > w.horizon),
               'notes', (SELECT count(*) FROM mm_txs t WHERE t.space_id = m.space_id AND t.app_id = m.app_id AND t.ok
                           AND t.kind IN ('transfer', 'adjust') AND t.day <= w.horizon AND t.note <> ''),
               'later', (SELECT count(*) FROM mm_written b WHERE b.space_id = m.space_id AND b.app_id = m.app_id AND b.ok AND b.day > w.horizon)
                      + (SELECT count(*) FROM mm_txs t WHERE t.space_id = m.space_id AND t.app_id = m.app_id AND t.ok
                           AND t.kind IN ('transfer', 'adjust') AND t.day > w.horizon)
                      + (SELECT count(*) FROM mm_accounts a WHERE a.space_id = m.space_id AND a.app_id = m.app_id AND a.day > w.horizon
                           AND NOT EXISTS (SELECT 1 FROM mm_written b WHERE b.ok AND b.space_id = a.space_id AND b.app_id = a.app_id
                                             AND b.account = a.row_id AND b.day = a.day)),
               'after', w.horizon,
               'unread', (SELECT count(*) FROM mm_rows r WHERE r.space_id = m.space_id AND r.app_id = m.app_id AND r.n > 5000)
                       + (SELECT count(*) FROM mm_written b WHERE b.space_id = m.space_id AND b.app_id = m.app_id AND NOT b.ok AND b.n <= 5000)
                       + (SELECT count(*) FROM mm_txs t WHERE t.space_id = m.space_id AND t.app_id = m.app_id AND t.n <= 5000
                            AND (NOT t.ok OR (t.kind IN ('expense', 'income') AND NOT t.from_known)))
                       + (SELECT count(*) FROM mm_budgets b WHERE b.space_id = m.space_id AND b.app_id = m.app_id AND NOT b.ok AND b.n <= 5000)
                       + (SELECT count(*) FROM mm_accounts a WHERE a.space_id = m.space_id AND a.app_id = m.app_id AND NOT (a.cents > -1000000000000 AND a.cents < 1000000000000)),
               'shortened', (SELECT count(*) FROM mm_accounts a WHERE a.space_id = m.space_id AND a.app_id = m.app_id AND length(a.full_name) > 60)
                          + (SELECT coalesce(sum(f.cut), 0) FROM mm_flows f WHERE f.space_id = m.space_id AND f.app_id = m.app_id)
                          + (SELECT count(*) FROM mm_budgets b WHERE b.space_id = m.space_id AND b.app_id = m.app_id AND b.ok AND length(b.full_category) > 40),
               'dates', (SELECT count(*) FROM mm_accounts a WHERE a.space_id = m.space_id AND a.app_id = m.app_id AND a.day_moved)
                      + (SELECT count(*) FROM mm_written b WHERE b.space_id = m.space_id AND b.app_id = m.app_id AND b.ok AND b.day_moved)
                      + (SELECT count(*) FROM mm_txs t WHERE t.space_id = m.space_id AND t.app_id = m.app_id AND t.ok AND t.day_moved),
               'rateDropped', json(CASE WHEN r.in_range IS NULL AND NOT r.unset THEN 'true' ELSE 'false' END),
               'seenBy', k.seen_by,
               'listed', json((SELECT json_group_array(l.user_id) FROM (SELECT l.user_id FROM mm_listed l
                            WHERE l.space_id = m.space_id AND l.app_id = m.app_id AND k.seen_by = 'listed' ORDER BY l.user_id) l))),
             w.at
        FROM mm_apps m
        JOIN mm_keys k ON k.space_id = m.space_id AND k.app_id = m.app_id
        JOIN mm_rates r ON r.space_id = m.space_id, mm_when w;

      DROP TABLE mm_when;
      DROP TABLE mm_apps;
      DROP TABLE mm_rows;
      DROP TABLE mm_accounts;
      DROP TABLE mm_written;
      DROP TABLE mm_txs;
      DROP TABLE mm_moves;
      DROP TABLE mm_snaps;
      DROP TABLE mm_points;
      DROP TABLE mm_levels;
      DROP TABLE mm_audiences;
      DROP TABLE mm_listed;
      DROP TABLE mm_keys;
      DROP TABLE mm_flows;
      DROP TABLE mm_budgets;
      DROP TABLE mm_new;
      DROP TABLE mm_metrics;
      DROP TABLE mm_entries;
      DROP TABLE mm_rates;
    `,
  },
  {
    // GitHub Trending's lists, Hearth's own (docs/quantified.md, "GitHub Trending, as Hearth's own"
    // and "Data model"), in a person's own space alone. Their SQL is in src/github/store.ts alone
    // (numbers/seen.test.ts).
    id: 16,
    name: "github",
    sql: `
      -- Migration 16: GitHub Trending's lists, Hearth's own (docs/quantified.md). Public data: it
      -- all goes with its space.
      CREATE TABLE github_spaces (
        space_id   TEXT PRIMARY KEY REFERENCES spaces (id) ON DELETE CASCADE,
        created_by TEXT NOT NULL REFERENCES users (id),          -- who turned it on
        languages  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(languages) AND json_array_length(languages) <= 10),
        off_at     TEXT,                                         -- turned off: kept, with its Hide list
        started_at TEXT,                                         -- the last run
        started_by TEXT REFERENCES users (id),                   -- whose look asked for it
        beat_at    TEXT,                                         -- written every 15 seconds while it runs
        done       INTEGER NOT NULL DEFAULT 0 CHECK (done >= 0),
        total      INTEGER NOT NULL DEFAULT 0 CHECK (total >= done),
        ok         INTEGER CHECK (ok IS NULL OR ok IN (0, 1)),    -- NULL while it runs
        error      TEXT CHECK (error IS NULL OR length(error) <= 200),
        good_at    TEXT,                                         -- when the lists were last replaced whole
        created_at TEXT NOT NULL
      ) STRICT;
      -- In a person's own space alone (decision 18), and never moved out of it. The other GitHub
      -- tables' rows need this one and go with it: write it by upsert, never INSERT OR REPLACE.
      CREATE TRIGGER github_spaces_personal BEFORE INSERT ON github_spaces
        WHEN EXISTS (SELECT 1 FROM spaces WHERE id = NEW.space_id AND kind = 'group')
      BEGIN
        SELECT RAISE(ABORT, 'GitHub Trending is in personal spaces alone.');
      END;
      CREATE TRIGGER github_spaces_keep_space BEFORE UPDATE OF space_id ON github_spaces
        WHEN NEW.space_id IS NOT OLD.space_id
      BEGIN
        SELECT RAISE(ABORT, 'GitHub Trending keeps its space.');
      END;

      CREATE TABLE github_repos (
        space_id        TEXT NOT NULL REFERENCES github_spaces (space_id) ON DELETE CASCADE,
        range           TEXT NOT NULL CHECK (range IN ('day', 'week', 'month')),
        language        TEXT NOT NULL CHECK (length(language) <= 16),   -- '' for every language
        position        INTEGER NOT NULL CHECK (position BETWEEN 1 AND 25),
        github_id       INTEGER NOT NULL CHECK (github_id > 0),
        full_name       TEXT NOT NULL CHECK (length(full_name) BETWEEN 3 AND 140),
        description     TEXT CHECK (description IS NULL OR length(description) <= 350),
        repo_language   TEXT CHECK (repo_language IS NULL OR length(repo_language) <= 60),
        stars           INTEGER NOT NULL CHECK (stars >= 0),
        forks           INTEGER NOT NULL CHECK (forks >= 0),
        repo_created_at TEXT NOT NULL,
        created_by      TEXT NOT NULL REFERENCES users (id),      -- whose look started the run
        PRIMARY KEY (space_id, range, language, position)
      ) STRICT;

      CREATE TABLE github_hidden (
        space_id   TEXT NOT NULL REFERENCES github_spaces (space_id) ON DELETE CASCADE,
        github_id  INTEGER NOT NULL CHECK (github_id > 0),
        full_name  TEXT NOT NULL CHECK (length(full_name) BETWEEN 3 AND 140),
        created_by TEXT NOT NULL REFERENCES users (id),
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, github_id)
      ) STRICT;

      CREATE TABLE github_prefs (
        space_id          TEXT NOT NULL REFERENCES github_spaces (space_id) ON DELETE CASCADE,
        created_by        TEXT NOT NULL,                          -- whose
        range             TEXT NOT NULL DEFAULT 'week' CHECK (range IN ('day', 'week', 'month')),
        hide_descriptions INTEGER NOT NULL DEFAULT 0 CHECK (hide_descriptions IN (0, 1)),
        PRIMARY KEY (space_id, created_by),
        FOREIGN KEY (space_id, created_by) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE
      ) STRICT;
    `,
  },
  {
    // GitHub Trending's held data moved into Hearth's own tables (docs/quantified.md, "GitHub
    // Trending, as Hearth's own", "The move: migration 17"): each personal space's alone, read once
    // from the held rows, which migration 18 then drops with a group's. Tried in
    // src/db/trending-moved.test.ts.
    id: 17,
    name: "trending-moved",
    sql: `
      -- Migration 17: GitHub Trending's held data in each person's own space, moved into Hearth's own
      -- tables (docs/quantified.md, "The move: migration 17"). One github_spaces row per personal space
      -- that held one or more: made from the newest install not removed, else the newest of all, then
      -- turned off at its removal; the languages of every install in use (of the kept one alone when
      -- all were removed), Trending's ten keys alone; every Hide list merged, a row that is not a
      -- positive ID and an owner/name skipped, each repository once, the newest 1000; the person's
      -- range and descriptions from the kept install, else the next that has them. Lists and refreshes
      -- are not moved: the next look fills them. Nothing of a group's: it goes with migration 18. It
      -- never fails on a stored value, and counts in moves, never as a value, what it did. Its working
      -- tables (tm_*) are temporary and dropped at its end.
      CREATE TEMP TABLE tm_when AS SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS at;

      -- Trending's ten keys, in the order of its setting's options.
      CREATE TEMP TABLE tm_keys (key TEXT NOT NULL, ord INTEGER NOT NULL);
      INSERT INTO tm_keys (key, ord) VALUES ('typescript', 1), ('javascript', 2), ('python', 3), ('go', 4), ('rust', 5),
        ('java', 6), ('cpp', 7), ('csharp', 8), ('swift', 9), ('kotlin', 10);

      -- The held GitHub Trendings of personal spaces, with the space's settings and its person's own,
      -- in order: the installs not removed first, the newest added first. The first (n = 1) is kept.
      CREATE TEMP TABLE tm_apps AS
      SELECT h.space_id, h.app_id, h.created_by, s.created_by AS person, a.created_at AS added_at, a.removed_at,
             st.data AS settings, own.data AS own,
             row_number() OVER (PARTITION BY h.space_id
                                ORDER BY a.removed_at IS NOT NULL, coalesce(a.created_at, '') DESC, h.app_id DESC) AS n
        FROM held_apps h
        JOIN spaces s ON s.id = h.space_id AND s.kind = 'personal'
        LEFT JOIN space_apps a ON a.space_id = h.space_id AND a.app_id = h.app_id
        LEFT JOIN app_settings st ON st.space_id = h.space_id AND st.app_id = h.app_id AND st.user_id IS NULL
        LEFT JOIN app_settings own ON own.space_id = h.space_id AND own.app_id = h.app_id AND own.user_id = s.created_by
       WHERE h.what = 'trending';

      -- The languages each one followed, as texts; known when one of the ten keys, as Trending read them.
      CREATE TEMP TABLE tm_languages AS
      SELECT a.space_id, a.app_id, a.n, a.removed_at, j.value AS language,
             j.type = 'text' AND j.value IN (SELECT key FROM tm_keys) AS known
        FROM tm_apps a,
             json_each(CASE WHEN json_type(a.settings, '$.languages') = 'array' THEN json_extract(a.settings, '$.languages') ELSE '[]' END) j;
      -- In use: every install not removed; the kept one alone when all were removed.
      ALTER TABLE tm_languages ADD COLUMN used INTEGER NOT NULL DEFAULT 0;
      UPDATE tm_languages SET used = 1
       WHERE known AND (removed_at IS NULL OR n = 1 AND NOT EXISTS
               (SELECT 1 FROM tm_apps a WHERE a.space_id = tm_languages.space_id AND a.removed_at IS NULL));

      -- Their Hide lists: a positive whole ID that JavaScript holds exactly (at most 2^53 - 1, as
      -- GitHub's are and as the routes and the page read one; the chat could write any number) and an
      -- owner/name GitHub could have given (no NUL character, which SQLite's length() and GLOB stop
      -- at), else skipped.
      CREATE TEMP TABLE tm_hidden AS
      SELECT r.space_id, r.app_id, r.rowid AS rid, r.created_by, r.created_at,
             CASE WHEN json_type(r.data, '$.githubId') = 'integer' THEN json_extract(r.data, '$.githubId') END AS github_id,
             CASE WHEN json_type(r.data, '$.fullName') = 'text' THEN json_extract(r.data, '$.fullName') END AS full_name
        FROM app_rows r
        JOIN tm_apps a ON a.space_id = r.space_id AND a.app_id = r.app_id
       WHERE r.collection = 'hidden';
      ALTER TABLE tm_hidden ADD COLUMN ok INTEGER NOT NULL DEFAULT 0;
      UPDATE tm_hidden SET ok = 1
       WHERE github_id > 0 AND github_id <= 9007199254740991
         AND full_name IS NOT NULL AND instr(full_name, char(0)) = 0 AND instr(full_name, '/') > 0
         AND length(substr(full_name, 1, instr(full_name, '/') - 1)) BETWEEN 1 AND 39
         AND substr(full_name, 1, instr(full_name, '/') - 1) GLOB '[A-Za-z0-9]*'
         AND substr(full_name, 1, instr(full_name, '/') - 1) NOT GLOB '*[^A-Za-z0-9-]*'
         AND length(substr(full_name, instr(full_name, '/') + 1)) BETWEEN 1 AND 100
         AND substr(full_name, instr(full_name, '/') + 1) NOT GLOB '*[^A-Za-z0-9._-]*';
      -- Each repository once, as it was hidden last, and of those the newest 1000 of each space.
      CREATE TEMP TABLE tm_moved_hidden AS
      SELECT space_id, app_id, rid, github_id, full_name, created_by, created_at
        FROM (SELECT d.*, row_number() OVER (PARTITION BY d.space_id ORDER BY d.created_at DESC, d.rid DESC) AS place
                FROM (SELECT h.*, row_number() OVER (PARTITION BY h.space_id, h.github_id ORDER BY h.created_at DESC, h.rid DESC) AS copy
                        FROM tm_hidden h WHERE h.ok) d
               WHERE d.copy = 1)
       WHERE place <= 1000;

      INSERT INTO github_spaces (space_id, created_by, languages, off_at, created_at)
      SELECT a.space_id, a.created_by,
             (SELECT json_group_array(k.key ORDER BY k.ord) FROM tm_keys k
               WHERE EXISTS (SELECT 1 FROM tm_languages l WHERE l.space_id = a.space_id AND l.used AND l.language = k.key)),
             a.removed_at, w.at
        FROM tm_apps a, tm_when w
       WHERE a.n = 1;

      INSERT INTO github_hidden (space_id, github_id, full_name, created_by, created_at)
      SELECT space_id, github_id, full_name, created_by, created_at FROM tm_moved_hidden;

      -- The person's own range and descriptions, each from the kept install, else the next that has it.
      INSERT INTO github_prefs (space_id, created_by, range, hide_descriptions)
      SELECT p.space_id, p.person, coalesce(p.range, 'week'), coalesce(p.hide_descriptions, 0)
        FROM (SELECT k.space_id, k.person,
                     (SELECT json_extract(a.own, '$.range') FROM tm_apps a
                       WHERE a.space_id = k.space_id AND json_type(a.own, '$.range') = 'text'
                         AND json_extract(a.own, '$.range') IN ('day', 'week', 'month')
                       ORDER BY a.n LIMIT 1) AS range,
                     (SELECT CASE json_type(a.own, '$.hideDescriptions') WHEN 'true' THEN 1 ELSE 0 END FROM tm_apps a
                       WHERE a.space_id = k.space_id AND json_type(a.own, '$.hideDescriptions') IN ('true', 'false')
                       ORDER BY a.n LIMIT 1) AS hide_descriptions
                FROM tm_apps k
               WHERE k.n = 1 AND EXISTS (SELECT 1 FROM space_members m WHERE m.space_id = k.space_id AND m.user_id = k.person)) p
       WHERE p.range IS NOT NULL OR p.hide_descriptions IS NOT NULL;

      -- What each move did: counts, never values.
      INSERT INTO moves (space_id, source_app_id, what, created_by, counts, moved_at)
      SELECT a.space_id, a.app_id, 'trending', a.created_by,
             json_object(
               'kept', json(CASE WHEN a.n = 1 THEN 'true' ELSE 'false' END),
               'off', json(CASE WHEN a.n = 1 AND a.removed_at IS NOT NULL THEN 'true' ELSE 'false' END),
               'languages', (SELECT count(*) FROM tm_languages l WHERE l.space_id = a.space_id AND l.app_id = a.app_id AND l.used),
               'unknownLanguages', (SELECT count(*) FROM tm_languages l WHERE l.space_id = a.space_id AND l.app_id = a.app_id AND NOT l.known),
               'hidden', (SELECT count(*) FROM tm_moved_hidden h WHERE h.space_id = a.space_id AND h.app_id = a.app_id),
               'skipped', (SELECT count(*) FROM tm_hidden h WHERE h.space_id = a.space_id AND h.app_id = a.app_id AND NOT h.ok),
               'over', (SELECT count(*) FROM tm_hidden h WHERE h.space_id = a.space_id AND h.app_id = a.app_id AND h.ok)
                     - (SELECT count(*) FROM tm_moved_hidden h WHERE h.space_id = a.space_id AND h.app_id = a.app_id),
               'notMoved', (SELECT count(*) FROM app_rows r WHERE r.space_id = a.space_id AND r.app_id = a.app_id
                              AND r.collection IN ('repos', 'refreshes'))),
             w.at
        FROM tm_apps a, tm_when w;

      DROP TABLE tm_when;
      DROP TABLE tm_keys;
      DROP TABLE tm_apps;
      DROP TABLE tm_languages;
      DROP TABLE tm_hidden;
      DROP TABLE tm_moved_hidden;
    `,
  },
  {
    // The last of the platform's tables, once Money and GitHub Trending moved (docs/quantified.md,
    // "What goes"): no code reads them from this release on.
    id: 18,
    name: "apps-dropped",
    sql: `
      -- Migration 18: the last of the platform's tables, once Money and GitHub Trending moved (a group's is not).
      DROP TABLE app_access;
      DROP TABLE app_rows;
      DROP TABLE app_settings;
      DROP TABLE held_apps;
      DROP TABLE space_apps;
    `,
  },
  {
    // Rest days (docs/quantified.md, "Numbers", "Streaks and rest"): runs of days a person's
    // streaks skip, kept in their own space. Their SQL is in src/numbers alone (numbers/seen.test.ts).
    id: 19,
    name: "rest-days",
    sql: `
      -- Migration 19: days a person rests, which their streaks skip; only in their personal space.
      CREATE TABLE rest_days (
        space_id   TEXT NOT NULL,
        id         TEXT NOT NULL,                        -- 'r-' and 10 of [a-z0-9]
        created_by TEXT NOT NULL,
        metric_id  TEXT,                                 -- NULL: every metric
        from_day   TEXT NOT NULL CHECK (date(from_day) IS from_day),
        to_day     TEXT NOT NULL CHECK (date(to_day) IS to_day AND to_day >= from_day),
        reason     TEXT CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 16),  -- 'ill', 'travel'; NULL: none
        created_at TEXT NOT NULL,
        PRIMARY KEY (space_id, id),
        FOREIGN KEY (space_id, created_by) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (space_id, metric_id) REFERENCES metrics (space_id, id) ON DELETE CASCADE
      ) STRICT;

      -- A person's rest days are in their own space: never a group's, nor anyone else's.
      CREATE TRIGGER rest_days_personal BEFORE INSERT ON rest_days
        WHEN NOT EXISTS (SELECT 1 FROM spaces WHERE id = NEW.space_id AND kind = 'personal' AND created_by = NEW.created_by)
      BEGIN
        SELECT RAISE(ABORT, 'Rest days are in their person''s own space alone.');
      END;
      CREATE TRIGGER rest_days_keep_space BEFORE UPDATE OF space_id, created_by ON rest_days
        WHEN NEW.space_id IS NOT OLD.space_id OR NEW.created_by IS NOT OLD.created_by
      BEGIN
        SELECT RAISE(ABORT, 'Rest days keep their space and their person.');
      END;
    `,
  },
  {
    // The leaderboard (docs/quantified.md, "Leaderboard"): a person's metric on a group's
    // leaderboard, read live through SEEN's second part (numbers/seen.ts) and never copied.
    // Its SQL is in src/numbers alone (numbers/seen.test.ts). The kinds its first trigger
    // names are LEADERBOARD_KINDS in @hearth/shared, which numbers/leaderboard.test.ts holds
    // equal to them. The last trigger is not in the plan's printed SQL: see its comment.
    id: 20,
    name: "leaderboard",
    sql: `
      -- Migration 20: a person's metric on a group's leaderboard, read live (docs/quantified.md).
      -- "Hide me from every leaderboard" keeps the choices.
      ALTER TABLE users ADD COLUMN leaderboards_hidden INTEGER NOT NULL DEFAULT 0 CHECK (leaderboards_hidden IN (0, 1));

      CREATE TABLE leaderboard_metrics (
        space_id        TEXT NOT NULL,                   -- the group
        created_by      TEXT NOT NULL,                   -- whose metric it is
        kind            TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 24),  -- the metric's; one of each
        source_space_id TEXT NOT NULL,                   -- their personal space
        metric_id       TEXT NOT NULL,
        today           INTEGER NOT NULL DEFAULT 0 CHECK (today IN (0, 1)),  -- "Count today as I log it"
        confirmed_at    TEXT NOT NULL,                   -- members who joined by then see it
        created_at      TEXT NOT NULL,
        PRIMARY KEY (space_id, created_by, kind),
        FOREIGN KEY (space_id, created_by) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (source_space_id, created_by) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (source_space_id, metric_id) REFERENCES metrics (space_id, id) ON DELETE CASCADE
      ) STRICT;

      CREATE INDEX leaderboard_metrics_of_metric ON leaderboard_metrics (source_space_id, metric_id);

      -- Keys say "a member of both spaces"; this says the rest: an open metric of the person's own
      -- personal space, of a kind whose days add up and compare between people (LEADERBOARD_KINDS).
      CREATE TRIGGER leaderboard_metrics_allowed BEFORE INSERT ON leaderboard_metrics
        WHEN NEW.kind NOT IN ('steps', 'distance', 'exercise', 'workout', 'mindful_minutes', 'focus', 'study')
          OR NOT EXISTS (SELECT 1 FROM metrics WHERE space_id = NEW.source_space_id AND id = NEW.metric_id
                           AND kind = NEW.kind AND daily = 'sum' AND archived_at IS NULL)
          OR NOT EXISTS (SELECT 1 FROM spaces WHERE id = NEW.source_space_id AND kind = 'personal' AND created_by = NEW.created_by)
          OR NOT EXISTS (SELECT 1 FROM spaces WHERE id = NEW.space_id AND kind = 'group')
      BEGIN
        SELECT RAISE(ABORT, 'A leaderboard shows an open metric of its person''s own space, of a kind that adds up, in a group.');
      END;
      -- Only the tick and confirmed_at change; anything else is taken off and put on again.
      CREATE TRIGGER leaderboard_metrics_keep_source
        BEFORE UPDATE OF space_id, created_by, kind, source_space_id, metric_id ON leaderboard_metrics
        WHEN NEW.space_id IS NOT OLD.space_id OR NEW.created_by IS NOT OLD.created_by OR NEW.kind IS NOT OLD.kind
          OR NEW.source_space_id IS NOT OLD.source_space_id OR NEW.metric_id IS NOT OLD.metric_id
      BEGIN
        SELECT RAISE(ABORT, 'A metric is taken off a leaderboard and put on again, never moved.');
      END;
      -- Archiving a metric takes it off every leaderboard, as the archive dialog says.
      CREATE TRIGGER leaderboard_metrics_off_when_archived AFTER UPDATE OF archived_at ON metrics
        WHEN NEW.archived_at IS NOT NULL
      BEGIN
        DELETE FROM leaderboard_metrics WHERE source_space_id = NEW.space_id AND metric_id = NEW.id;
      END;
      -- Who joined by the time a place was confirmed sees it, and the two times come from a clock:
      -- someone added in the very millisecond a place was confirmed, or after the clock was set
      -- back, would see what nobody showed them. So whoever joins a group joins after every place
      -- on its leaderboard was confirmed, by a millisecond where the clock says otherwise.
      CREATE TRIGGER space_members_join_after_places AFTER INSERT ON space_members
        WHEN EXISTS (SELECT 1 FROM leaderboard_metrics WHERE space_id = NEW.space_id AND confirmed_at >= NEW.created_at)
      BEGIN
        UPDATE space_members
           SET created_at = (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', max(confirmed_at), '+0.001 seconds')
                               FROM leaderboard_metrics WHERE space_id = NEW.space_id)
         WHERE space_id = NEW.space_id AND user_id = NEW.user_id;
      END;
    `,
  },
];

/** Migration 11, which deletes the apps' data: the server writes the file anew once it has applied it (database.ts). */
export const APPS_DELETED = 11;
