# Dugout Manager

One app, several teams. This repository holds the app itself and is also the Crusaders' address;
`huffman-falcons-dugout` and `sunnyvale-raiders-dugout` are only front doors that open the same app on those teams.
Don't rename or delete any of these repositories: the coaches' links and home-screen icons point at them.

- **Change the app:** edit it here and raise `DM_VERSION` in `boot.js`. Every team gets it.
- **Team settings** (name, logo, colors, run limit, innings, pitch rules, lineup size): `teams.js`.
- **Quality at-bats** (Raiders): the coach's own QAB and PA counts, kept beside the Relentless rows (`q` and `pa`; `qab` in a past season). Also in `relentless.js`.
- **Relentless Scoring** (Raiders): `relentless.js`, its own tab plus a section on Stats and on Insights. Saved as `rel/g-<game>` per game; `rel/a-<season>` is a season brought over from the coach's spreadsheet.
- **Private teams:** a team marked private in both the `teams` table and `teams.js` can only be seen by its signed-in coaches.
- **Data:** one Supabase project. `team_docs` holds each team's roster, games and stats, tagged by team;
  `team_members` lists who can edit which team. The database refuses writes across teams.
- `setup.sql` and the `docs`, `editors` and `private_notes` tables are from the old one-team version (now read-only).

---

# Notes from the one-team version

# Crusaders Dugout Manager

Lineup, inning plan, depth chart, schedule and W-L record for the Crusaders.
Runs as a web app from GitHub Pages; the shared lineup lives in Supabase.

## One-time setup

### 1. Database (Supabase)

1. Open your project → **SQL Editor** → **New query**.
2. Paste all of `setup.sql`.
3. In the last lines, replace `you@example.com` and `headcoach@example.com`
   with the two coaches' emails. Keep the quotes.
4. Press **Run**. You should see "Success. No rows returned."

### 2. Coach accounts

For each coach: **Authentication → Users → Add user → Create new user**.
Enter the email (the same one as in step 1.3) and a password, and tick
**Auto Confirm User**. Send the head coach his password by text; he can
change it in the app under Setup.

Then **Authentication → Sign In / Providers → Email** and turn off
**Allow new users to sign up**. Nobody else can make an account, and the
database already refuses changes from anyone not on the editors list.

### 3. Website (GitHub Pages)

1. In your `crusaders-dugout` repository: **Add file → Upload files**.
   Drop in every file from this folder (not the folder itself) and
   **Commit changes**.
2. **Settings → Pages**. Under Build and deployment pick **Deploy from a branch**,
   branch **main**, folder **/ (root)**, **Save**.
3. Wait a minute. The address shows at the top of that page:
   `https://YOUR-USERNAME.github.io/crusaders-dugout/`

### 4. On each phone

1. Open the address in **Safari** (Chrome on Android).
2. Share → **Add to Home Screen**. The Cru crest becomes the icon.
3. Open it **from the home screen**, tap **Setup**, sign in.
   An iPhone keeps the home-screen app signed in separately from Safari,
   so sign in from the icon.
4. First time only, on one phone: tap **Create the Crusaders roster**.

## Good to know

- **Free Supabase projects sleep after a week with no use.** Your data stays.
  Open supabase.com, pick the project, press **Restore**. Do this before the
  first practice of a season.
- **Adding an editor:** run this in the SQL Editor, then add the user as in step 2:
  `insert into public.editors (email) values ('new@email.com');`
- **Forgot password:** Authentication → Users → the user → set a new one.
- **Changing the app:** upload the changed file over the old one in GitHub.
  Phones pick it up the next time they open it with signal.
- With no signal the app still opens with the last lineup it saw, but changes
  won't save until you're back online.

## GameChanger schedule

Schedule tab → **From GameChanger**. Paste the team's calendar link once
(GameChanger app → team → gear → **Schedule Sync → Copy Calendar Link**).
The app shows new games, changed times or fields, and cancellations; nothing
changes until you tap **Update**. Practices and other events are skipped.
Tap **Check for changes** any time a game moves. Each new season's team in
GameChanger has its own link, so paste the new one when the season turns over.

The link is fetched by a small Supabase function, `gc-calendar`
(`supabase/functions/gc-calendar/index.ts`). Only signed-in users can call it,
and it only fetches GameChanger addresses.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page and its styles |
| `app.js` | Screens: Dugout, Plan, Batting, Depth, Schedule, Season |
| `logic.js` | Lineup rules: one kid per spot, next guy up, fair bench, record |
| `config.js` | Your Supabase address and public key |
| `logo.js`, `*.png` | Crest and home-screen icons |
| `manifest.webmanifest`, `sw.js` | Make it install and open offline |
| `setup.sql` | Database tables and the editor lock |
