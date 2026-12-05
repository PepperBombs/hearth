# Running Hearth on your own server

This guide sets up one Linux server with no public ports. Cloudflare Tunnel
carries traffic to it and Cloudflare Access decides who gets in.

**Tested on one real server so far.** The deploy script's handing each run
over to the newest copy of itself (step 5) has run there on its ordinary
path only; what it does when something is wrong (a commit whose script is
broken, a fetch that fails, `SELF_UPDATE=off`) has run only in its tests.
Expect details to differ on yours, and correct them here.

Everything personal (your domain, email address, secrets) stays on the server
and never goes into a repository.

## 1. Install the tools

- Node.js 22 or newer, and pnpm 10 (`corepack enable` provides pnpm).
- `git`, `tar`, `curl`, and `flock`, `timeout` and `cmp` (in `util-linux`,
  `coreutils` and `diffutils` on most systems).
- `cloudflared`, Cloudflare's tunnel program.

## 2. Create the user and folders

```sh
sudo useradd --system --create-home --home-dir /opt/hearth --shell /usr/sbin/nologin hearth
sudo mkdir -p /opt/hearth/repos /var/lib/hearth /etc/hearth
sudo chown -R hearth:hearth /opt/hearth /var/lib/hearth
sudo chmod 700 /var/lib/hearth
```

`/var/lib/hearth` holds the database, so only the `hearth` user may look
inside it. The service also creates its files there readable by that user
only (`UMask=0077` in `hearth.service`).

## 3. Check out the repository

```sh
sudo -u hearth git clone https://github.com/YOUR-ORG/hearth.git /opt/hearth/repos/hearth
```

A server set up before November 2026 may still name `APPS_REPO` in
`deploy.conf`, and `HEARTH_APPS_DIR` or `HEARTH_JOBS` in `hearth.env`: all
three are read no more. Delete those lines, and the clones `APPS_REPO`
named.

## 4. Write the settings

```sh
sudo cp /opt/hearth/repos/hearth/deploy/hearth.env.example /etc/hearth/hearth.env
sudo cp /opt/hearth/repos/hearth/deploy/deploy.conf.example /etc/hearth/deploy.conf
sudo chown root:hearth /etc/hearth/hearth.env && sudo chmod 640 /etc/hearth/hearth.env
```

Edit `/etc/hearth/hearth.env`: your email address as owner, and the two
Cloudflare values from step 6. Leave `HEARTH_AUTH=cloudflare-access` as it
is: `dev` signs nobody in and is for a developer's own machine only.

Set `HEARTH_SECRET` in `hearth.env` (`openssl rand -base64 32`): it seals
the key each person gives for their own model (docs/chat.md), and
without it the chat cannot keep one. Keep it safe and keep it the same: a
new secret makes every saved key unreadable. Never set
`HEARTH_MODEL_STANDIN` on a server; Hearth refuses it outside dev mode.

Never set `HEARTH_FETCH_STANDINS` on a server: it answers every request
the server makes to an outside host from a file of made-up answers, for
end-to-end tests, and the server refuses it unless sign-in is switched off.
`HEARTH_DATA_DIR` is not used yet: leave it as it is.

`/etc/hearth/deploy.conf` works as it is for the layout in this guide. If you
move the database (`HEARTH_DB` in `hearth.env`), give `DATABASE` in
`deploy.conf` the same path: the deploy script copies that file before every
switch.

## 5. Install the service and the deploy timer

```sh
cd /opt/hearth/repos/hearth/deploy
sudo install -m 755 hearth-deploy.sh /usr/local/bin/hearth-deploy
sudo cp systemd/hearth.service systemd/hearth-deploy.service systemd/hearth-deploy.timer /etc/systemd/system/
sudo cp polkit/50-hearth-deploy.rules /etc/polkit-1/rules.d/
sudo systemctl daemon-reload
sudo systemctl enable hearth.service
```

The polkit rule lets the `hearth` user restart and stop `hearth.service` and
nothing else, so deployments need no root access. The deploy script restarts
the service to switch releases, and stops it for the moment it copies the
database or puts it back.

The deploy script keeps itself up to date. The copy you installed only
starts each run: it fetches `main` of the framework, and when that commit's
`deploy/hearth-deploy.sh` differs from itself, it hands the whole run over
to it. So every release is built, tried and switched to by its own deploy
script, also the release that brings a newer one, and
`/usr/local/bin/hearth-deploy` never needs installing again, unless a later
version of this guide asks for it: what the installed copy does before it
hands a run over is the one part of the script that no push reaches. The
newer script is kept in `/opt/hearth/state/deploy-script` and runs as the
`hearth` user, as the code of that commit does in every build, so this
gives it no right it did not have.

A hand-over itself writes nothing in the journal. A run that was handed
over and builds a release says so ("This run is carried out by the deploy
script of framework commit ..."). A run that the installed copy does itself
says nothing of it, and neither does a run that finds nothing new or stops
on an error before the build. The installed copy does a run itself while
the newest commit's script is the same as it: that is so from the day you
install it until a commit next changes the script, so do not look for that
line as proof right after installing. Two things follow. In a line such as
"An unexpected error occurred on line 752 of
/opt/hearth/state/deploy-script", the line number is a line of the file it
names, not of `/usr/local/bin/hearth-deploy`. And a change you make to the
installed copy on the server has no effect while `main` holds another
script: every run is handed to that one. To see a hand-over happen without
waiting for a release, start one run by hand with `HEARTH_DEPLOY_VERBOSE`
set; it is a run like any other, and deploys what is new:

```sh
sudo -u hearth env HEARTH_DEPLOY_VERBOSE=1 /usr/local/bin/hearth-deploy /etc/hearth/deploy.conf
```

To install the script of the release that is running (before you set
`SELF_UPDATE=off`, below, or when a later version of this guide asks),
take it from that release, not from the checkout of step 3: the deploy
only fetches into `/opt/hearth/repos/hearth`, so the files there stay as
they were when you cloned it, and the `install` line above would put an
old copy back. Keep the old copy, look at the new one, install it:

```sh
sudo cp -p /usr/local/bin/hearth-deploy /usr/local/bin/hearth-deploy.old
sudo -u hearth bash -n /opt/hearth/current/hearth/deploy/hearth-deploy.sh
sudo install -m 755 /opt/hearth/current/hearth/deploy/hearth-deploy.sh /usr/local/bin/hearth-deploy
```

The second line is bash reading the script without running it. It must say
nothing: what it says is an error in a script that must not be installed.
Should the new copy misbehave on your server, this puts the old one back:

```sh
sudo install -m 755 /usr/local/bin/hearth-deploy.old /usr/local/bin/hearth-deploy
```

A copy installed before the script could hand runs over (`grep -c
SELF_UPDATE /usr/local/bin/hearth-deploy` prints 0) does every run itself,
by what it knew on the day it was installed, and stops on a `deploy.conf`
that names `SELF_UPDATE`: install the new one with the lines above, once
the release that is running holds it.

`SELF_UPDATE=off` in `/etc/hearth/deploy.conf` switches the hand-over off.
The installed copy then does all the work itself, and the journal says
after a switch when the release's script differs from it. Use
it if you would rather read a new deploy script before it runs on your
server, and install it yourself with the `bash -n` and `install` lines
above; or for a while, to deploy with the installed copy when a commit's
own deploy script is broken (see "When a deployment fails"). In that second
case the release that is then deployed holds the broken script: do not
install the script of that release. For a script that is missing, empty or
not parsed the journal says so itself ("Do NOT install it"). For one that
bash can parse and that does not work it cannot know, and asks for the
install as for any script that differs. When a commit whose script works is
on `main`, take the `SELF_UPDATE=off` line out again: the next run is
handed to that script.

**With "off" the installed copy does the work, however old it is.** While
the hand-over is on, that copy stays the one from the day you installed
it, and by the time you need "off" it may be much older than the release
it would deploy: it does not know what later deploy scripts learned, and
it stops on a setting in `deploy.conf` that was added since. So before
you set `SELF_UPDATE=off`, also as the way out of a broken deploy script,
install the script of the release that is running, with the lines above.
In that order: once "off" has deployed a commit whose script is broken,
the release that is running is the one that holds it. The running
release's script is the last one that worked, with one exception. A
script whose fault shows only after it has deployed its own commit (when
it finds nothing new, tidies up or finishes a restart) is the script of
the running release itself. Then take the script of the release before
it: `sudo ls /opt/hearth/releases` lists the releases that are kept,
oldest first, and each holds `hearth/deploy/hearth-deploy.sh`.

The name must be written exactly, with nothing before it: `deploy.conf` is
not a shell script. A line the script can tell is `SELF_UPDATE` misspelt
("SELF-UPDATE=off", "self_update=off", "export SELF_UPDATE=off", no "=")
stops every run and names the line. Another name, such as "SELF_UPDATES=off", is
taken for a setting of a newer deploy script: the run is still handed over,
and the copy that does the work then stops on the line it does not know.

The systemd units and the polkit rule are not kept up to date this way:
they need root, and the polkit rule is what limits the `hearth` user.
Should a release change them, install them by hand, again from the release
that is running:

```sh
cd /opt/hearth/current/hearth/deploy
sudo cp systemd/hearth.service systemd/hearth-deploy.service systemd/hearth-deploy.timer /etc/systemd/system/
sudo cp polkit/50-hearth-deploy.rules /etc/polkit-1/rules.d/
sudo systemctl daemon-reload
```

## 6. Cloudflare Access, then the tunnel

Do these in this order, so the site is never reachable without sign-in.

1. In Cloudflare Zero Trust, create a self-hosted **Access application** for
   the hostname you will use, with one **Allow** policy that includes only
   your email address.
2. Copy the application's **Audience (AUD) tag** and your **team domain**
   (`your-team.cloudflareaccess.com`) into `/etc/hearth/hearth.env`.
3. Only now create the tunnel and route the hostname to
   `http://127.0.0.1:4310`.

To let a family member in later, they need both an entry in the Access policy
and an invitation in Hearth. For the invitation, create a group in Hearth's
Settings (for example "Family") and add their email address to it: they are
listed as invited until they first open Hearth, and join the group then.
Only you, the server's owner, can create groups and invite people who are
not on the server yet; `HEARTH_GROUP_POLICY=everyone` in `hearth.env` would
open both to everyone on the server.

Hearth asks Access to answer a request whose sign-in has ended with 401
(it sends `X-Requested-With: XMLHttpRequest` with each one), so the page
can say "Sign in again" rather than take the sign-in page for a lost
connection; nothing needs setting for that. Its "Sign out" first clears
what Hearth keeps on that device (the entries not yet sent, the copy it
starts from offline, its caches), then ends the session at Access's
`/cdn-cgi/access/logout`; Hearth's other pages open for that person in
the same browser do the same.

### For people in mainland China

Cloudflare says traffic from China to servers outside it "faces
significant latency and reliability issues", and its China Network, which
serves a site from inside China, is an Enterprise add-on that needs an ICP
filing ([China Network](https://developers.cloudflare.com/china-network/)).
Hearth does without it: a phone keeps what it needs to start and to log
with no connection, and sends each entry once it gets through, once. But
signing in still crosses the border, so for the people there:

1. Add Access's [one-time
   PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)
   login method, and let them sign in with it, by email to an address they
   can read in China: Google's sign-in and Gmail are blocked there.
2. Set the application's session duration to a month, the longest Access
   offers (it is 24 hours by default), so that they sign in once a month,
   not every day ([session
   management](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)).
3. A month is long for a phone that is lost. "Sign out" in Hearth's
   Settings ends the session on a phone in hand, once it reaches
   Cloudflare: with no connection, Hearth still forgets what it kept on
   the phone, but the session lives on, and Hearth opens signed in the
   next time, to be signed out again. For a lost phone, revoke the
   person's sessions in Cloudflare Zero Trust, as the session management
   page says.

The three links were checked on 2026-12-01.

## 7. First deployment

```sh
sudo systemctl start hearth-deploy.service
journalctl -u hearth-deploy.service -n 50
sudo systemctl enable --now hearth-deploy.timer
```

The first run builds a release, tries it on a spare port, points
`/opt/hearth/current` at it and starts the service. After that, every push
to `main` is picked up within about a minute.

### When a deployment fails

The reason is always in the journal (`journalctl -u hearth-deploy.service`);
build output is in `/opt/hearth/logs`.

- **The build or the trial start fails.** The running release is untouched.
  The trial start runs against a copy of the database (`DATABASE` in
  `/etc/hearth/deploy.conf`), so a migration that fails on your real data
  fails here. The same commit is tried again after `RETRY_AFTER_MINUTES`.
- **A commit's deploy script is missing or broken.** Each commit is
  deployed by its own `deploy/hearth-deploy.sh` (step 5). If the newest
  framework commit has none, or it is empty, or bash cannot parse it, the
  installed copy does the run itself as far as the build: it still clears
  away what an interrupted run left and finishes a restart that is pending.
  Then the journal says that the newest commit is not deployed, since its
  deploy script "cannot carry out the run", and why. The running release is untouched. Push a commit that puts the script
  right: the run is handed to it and it is deployed at once. Or set
  `SELF_UPDATE=off` in `/etc/hearth/deploy.conf` to deploy with the
  installed copy, after installing the script of the running release in its
  place (step 5): the same commit is tried again after
  `RETRY_AFTER_MINUTES`, or at once when you delete
  `/opt/hearth/state/failed`. The release that is then deployed holds the
  broken script, so do not install the script of that release; the journal
  says "Do NOT install it" after the switch. When a commit whose script
  works is on `main`, take the `SELF_UPDATE=off` line out again.

  The installed copy is as old as the day you installed it, so it may stop
  before it gets that far, on a setting in `deploy.conf` that was added
  since, on a value it would not take, or on a tool it still asks for. The
  journal then says, at every run, "NOTE: the deploy script of framework
  commit ... cannot carry out this run, because ... So this copy does",
  then the error that stopped it, such as "... is not a setting this script
  knows". The config file is probably right; the commit's script is what
  is wrong. Nothing is recorded in `state/failed`, and a pending restart is
  not finished, until a commit puts the script right. `SELF_UPDATE=off`
  alone does not help here, since the same copy stops on the same line:
  install the script of the running release first.
- **A commit's deploy script can be parsed but does not work.** Every run
  is handed to it, so while that commit is the newest, nothing a run does
  happens: nothing is deployed, and a restart that is pending is not
  finished. If the script fails, its own error is in
  the journal at every run, with the file it counts lines in
  (`/opt/hearth/state/deploy-script`). If it ends without an error, the
  journal says nothing at all, and the only sign is that pushes are no
  longer deployed. The ways out are the same: push a commit whose script
  works, which is handed the next run and deployed at once; or install the
  script of the running release and set `SELF_UPDATE=off`, in that order.
  If the faulty script deployed its own commit before its fault showed, it
  is the script of the running release: install the one of the release
  before it instead (step 5 says where to find it). And once "off" has
  deployed a commit whose script does not work, do not install the script
  of that release, although the journal asks for it as for any script that
  differs from the installed copy: it cannot tell that a script which bash
  can parse does not work.
- **The new release fails as the live service.** The script stops the
  service, puts the database back as it was just before the switch, points
  `current` at the previous release and starts it. The database has to go
  back because an older build refuses a database that a newer build has
  migrated. What the failed release left is kept beside the database as
  `hearth-deploy-failed-<release>.db`. That commit is not tried again by
  itself, because every try interrupts the site: push a fix, or delete
  `/opt/hearth/state/failed` to try the same commit once more.
- **The previous release does not come back either.** `current` points at
  it and the note `/opt/hearth/state/restart-pending` stays. Later runs
  restart the service up to three times, and keep fetching: a newer commit on
  `main` is still built and tried. With the hand-over on, a run fetches the
  framework before it does anything else, so the restart waits for that
  fetch: no time when the remote answers or refuses, up to two minutes when
  it does not answer at all, and twice that when the run is handed over
  after a fetch that failed, since the copy that takes over tries the fetch
  again. With `SELF_UPDATE=off` the restart comes first. Look at
  `systemctl status hearth.service`.
  If the service says the database has a migration it does not know, the
  database was not put back: stop the service, copy the newest
  `/var/lib/hearth/hearth-deploy-before-<release>.db` over
  `/var/lib/hearth/hearth.db`, delete `hearth.db-wal` and `hearth.db-shm` if
  they exist, and start the service.

The copies beside the database (`hearth-deploy-before-…`, one is kept) exist
for going back after a failed switch. They are not a backup: see step 9.

## 8. Check that it works

- `curl http://127.0.0.1:4310/api/health` on the server answers
  `{"ok":true,...}`.
- Opening your hostname in a browser shows the Cloudflare sign-in, then
  Hearth's Today page.
- Opening it in a private window with a different email address is refused by
  Cloudflare.

## 9. Backups

The plan is continuous replication of `/var/lib/hearth/hearth.db` to
Cloudflare R2 with Litestream. This is **not set up or verified yet**. One
point to settle first: whether the current Litestream release can encrypt
replicas before upload. Older releases could (with `age` keys); that has not
been confirmed for the current one. Until it is, do not rely on this section,
and keep your own copy of the database file.

## When the apps were deleted (December 2026)

The release that deleted Hearth's apps (step 2 of `docs/quantified.md`)
deletes their data the first time it starts: migration 11 deletes every
app's entries, settings and installs, and what the chat kept of the
changes models made to them, but for Money's and GitHub Trending's, which
are kept until their own pages take them over. The server then writes the
database file anew, so that the file holds nothing of what was deleted,
and says so in its log. What still holds the deleted data:

- the newest `/var/lib/hearth/hearth-deploy-before-<release>.db`, the copy
  made just before that release, until the next release that switches
  replaces it;
- a `hearth-deploy-failed-<release>.db`, which stays until another release
  fails: once the release that deleted the apps runs, delete any older
  than it;
- your own copies and backups of the database made before that release:
  delete them, or keep them knowing what they hold;
- the conversations people kept, where they and their models wrote about
  those apps and quoted their entries: they stay until each person deletes
  them, and every later message in one of them sends it, up to its newest
  40,000 characters, to that person's model.

Going back to a release before that one means copying the before-copy over
the database, as under "When a deployment fails": nothing else brings the
deleted data back.

The release that brought Wealth (step 6) moves Money's accounts, balances,
spending, income, budgets and rate into Wealth the first time it starts
(migration 15), seen by exactly whoever could open each Money, and tells
each space's owners on its Wealth page what was moved and what was not
carried over. From step 7, its page shows the moved spending and income
again, the month's against its budgets. Money's own rows stay in the database,
unread, until the release that brings GitHub Trending back drops them.

The release that brought GitHub Trending back (step 8) moves each person's
own the first time it starts (migration 17): the languages they followed,
their Hide list and their range, from their personal space; its lists are
fetched again at the first look. A group's GitHub Trending is not moved:
it goes, with Money's own rows and the last of the apps' tables, in
migration 18, overwritten in the file as the start empties the log.

## What the server connects to

Nothing connects to the server from outside: the tunnel carries every
request to it. It makes these connections itself:

- **Cloudflare Access**, for the public keys that sign each request's
  identity (`https://your-team.cloudflareaccess.com/cdn-cgi/access/certs`).
- **Each person's own model**, when they use the chat (docs/chat.md): the
  address they gave in Settings, which must be https on a public name, with
  their own key. What it is sent is the conversation, with the person's
  name, the space's, the date and the time of day where they are, their
  units and currency, and the space's metrics they see that are not set
  to Hidden: each one's name, kind, unit and level, and what that
  conversation itself logged in the last 24 hours. Of a metric set to
  "Log and read" it is also sent the target and, when the model reads
  them, the numbers.
- **GitHub's API** (`https://api.github.com/search/repositories`), for
  GitHub Trending, only when someone who turned it on looks at it, at most
  once an hour each (or once in 10 minutes with Refresh now), without a
  token: three searches, and three more for each language they follow,
  6.5 seconds apart across the server. A search carries the languages and
  this server's address, never who looked.

No other host.

`cloudflared` connects to Cloudflare to carry the tunnel. The deploy script
fetches the framework from its remote (GitHub) and, for each release it
builds, installs its packages from the npm registry.
