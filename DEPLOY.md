# Deploying The Great Christmas Meltdown (free, public)

This guide takes the game from this folder to a public HTTPS address:

```
Browser  →  Render free web service  →  Neon free Postgres
            https://christmas-meltdown.onrender.com
```

No credit card is required for either free tier, and you do not need to install a database on
your laptop.

**What changed in the code for this setup**

- If `DATABASE_URL` is set, all game state is stored in Postgres (Neon).
- If `DATABASE_URL` is not set, the game keeps using the local `data/game.db` SQLite file, so
  classroom development stays zero-config.
- The server already listens on `PORT`, binds to `0.0.0.0`, serves Socket.IO from the same origin
  and exposes `GET /healthz` for Render's health check.
- Game rules and balance values were not changed.

---

## 0. Before you start

You need:

- This project folder: `/Users/michelle/Desktop/untitled folder`
- A GitHub account: **Michelle-Bai27**
- Node.js 22.5+ and npm installed (check with `node -v`)
- Git installed (check with `git --version`)
- A browser where you are signed in to GitHub

You do **not** need to create the Neon or Render accounts in advance; both support "Sign in with
GitHub".

---

## 1. Push the project to GitHub

### 1a. Create the empty repository

1. Open <https://github.com/new>.
2. **Owner:** `Michelle-Bai27`.
3. **Repository name:** `christmas-meltdown`.
4. Choose **Public** (Render's free tier works with private repos too, but public is simpler and
   matches "free public hosting").
5. Do **not** tick "Add a README file", "Add .gitignore" or "Choose a license" — the project
   already has these files.
6. Click **Create repository**.

You now have an empty repo at:

```
https://github.com/Michelle-Bai27/christmas-meltdown
```

### 1b. Initialise and push from Terminal

Open **Terminal** and run these commands one block at a time. The first block moves into the
project and creates the first commit.

```bash
cd "/Users/michelle/Desktop/untitled folder"

git init
git add .
git commit -m "Prepare Christmas Meltdown for Render and Neon"
git branch -M main
```

Check that `node_modules`, `data/*.db` and `.env` were **not** added:

```bash
git status --short
```

They should not appear. `.gitignore` already excludes them.

Now connect the remote and push (replace nothing — the URL already matches the account):

```bash
git remote add origin https://github.com/Michelle-Bai27/christmas-meltdown.git
git push -u origin main
```

If this is your first push, Git may open a browser window to sign in to GitHub. Approve it. If
Terminal asks for a password, paste a **Personal Access Token** instead of your GitHub password
(GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new
token → tick `repo`), or use GitHub Desktop / the `gh` CLI.

Confirm the files are visible at
<https://github.com/Michelle-Bai27/christmas-meltdown>. Future pushes only need:

```bash
git add .
git commit -m "Describe the change"
git push
```

---

## 2. Create the Neon Postgres database

1. Open <https://neon.tech> and click **Sign up**.
2. Choose **Continue with GitHub** and approve the authorization for `Michelle-Bai27`.
3. On the project creation screen:
   - **Project name:** `christmas-meltdown`
   - **Postgres version:** keep the default (16 or 17; both work)
   - **Region:** choose **Singapore** (same region as the Render service below) or the closest
     region to your classroom.
   - **Database name:** `neondb` (default)
4. Click **Create project**.
5. On the project dashboard, click **Connect** (top right).
6. Make sure **Connection string** is selected and **Pooled connection** is switched **off**
   (the direct connection is simpler for a long-running web service; pooled also works).
7. Copy the whole string. It looks like:

   ```text
   postgresql://neondb_owner:AbC123...@ep-cool-name-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```

8. Keep it somewhere private (password manager or a temporary note). **Never commit it to GitHub
   and never paste it into a chat.**

That is all Neon needs. Tables are created automatically on the first Render boot; no SQL to run.

> Neon's free plan suspends an idle database after a few minutes, but it resumes automatically on
> the next query. Your game data stays in the project.

---

## 3. Create the Render web service

1. Open <https://render.com> and click **Get Started**.
2. Choose **Sign in with GitHub**, approve the authorization, and grant access to the
   `christmas-meltdown` repository (or to all repositories) when Render asks.
3. In the Render dashboard click **New +** → **Web Service**.
4. Under **Connect a repository**, select `Michelle-Bai27/christmas-meltdown` → **Connect**.
5. Fill in the form exactly like this:

   | Field | Value |
   |---|---|
   | **Name** | `christmas-meltdown` |
   | **Region** | Singapore (or the region closest to you) |
   | **Branch** | `main` |
   | **Root Directory** | leave blank |
   | **Language / Runtime** | Node |
   | **Build Command** | `npm ci` |
   | **Start Command** | `npm start` |
   | **Instance Type** | **Free** |
   | **Auto-Deploy** | Yes |

   > The **Name** becomes the public address. Using `christmas-meltdown` gives
   > `https://christmas-meltdown.onrender.com`. If that name is already taken by someone else,
   > Render adds a suffix; the rest of this guide still applies with your actual address.

6. Scroll to **Environment Variables** and add:

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | the Neon connection string copied in step 2 |
   | `HOST_PASSWORD` | the password you want for `/host.html` (do not reuse a personal password) |
   | `NODE_VERSION` | `24` (or the exact version from `node -v`, e.g. `24.14.1`) |

   `NODE_ENV=production` is optional; Render sets it automatically. The app itself already sets the
   port from Render's `PORT` variable and listens on `0.0.0.0`.

7. Open **Advanced** (or "Advanced Settings") and set:

   | Field | Value |
   |---|---|
   | **Health Check Path** | `/healthz` |

8. Click **Create Web Service** (or **Deploy Web Service**).
9. Watch the **Logs** tab. A good boot ends with lines similar to:

   ```text
   🎄 The Great Christmas Meltdown
      Local:    http://localhost:10000
      Public:   https://christmas-meltdown.onrender.com
      Host:     http://localhost:10000/host.html
      Database: PostgreSQL (DATABASE_URL)
      Host password: (from HOST_PASSWORD)
   ```

10. Wait for the status badge to become **Live**. The first build takes a few minutes.

### Optional: deploy from `render.yaml` instead

This repo contains a `render.yaml` blueprint with the same settings. Instead of steps 4–8 you can
use **New +** → **Blueprint** → select the repo → **Apply**. Render will prompt for
`DATABASE_URL` and `HOST_PASSWORD`, then create the service. The manual path above is recommended
for a first deployment because every setting is visible.

---

## 4. Check that it is live

Replace the hostname below if Render gave you a different one.

1. **Health endpoint**

   ```bash
   curl https://christmas-meltdown.onrender.com/healthz
   ```

   Expected:

   ```json
   {"ok":true,"database":"postgres"}
   ```

   If it says `"database":"sqlite"`, `DATABASE_URL` was not saved on Render. Add it under
   Environment and redeploy — otherwise the game would lose state on every deploy.

2. **Landing page:** <https://christmas-meltdown.onrender.com>
3. **Team selection:** <https://christmas-meltdown.onrender.com/teams.html>
4. **Host console:** <https://christmas-meltdown.onrender.com/host.html> — sign in with the
   `HOST_PASSWORD` you set.
5. **Real-time check:** open the host console in one browser and a team page on a phone. Claim a
   team; the host console should update without refreshing (Socket.IO over the same origin).
6. **Persistence check:** start a game, lock in one order, wait for the free service to sleep
   (about 15 idle minutes), then reload. The same night, submissions and teams should still be
   there. This proves state is in Neon rather than the ephemeral Render disk.

**Free-tier behaviour to expect:** after ~15 minutes without traffic Render stops the service.
The next page load takes roughly 30–60 seconds while it wakes. Neon resumes automatically. No game
data is lost, because Postgres is external.

---

## 5. Redeploy after future changes

Every push to `main` triggers a new deploy automatically:

```bash
cd "/Users/michelle/Desktop/untitled folder"
git add .
git commit -m "Your change"
git push
```

Then watch the service's **Events** / **Logs** tab in Render.

To deploy the current commit without a new push: Render dashboard → your service → **Manual
Deploy** → **Deploy latest commit**.

To roll back: **Events** (or **Deploys**) → pick a previous successful deploy → **Redeploy**.

Changing game rules is not required; if you ever do edit `server/config.js`, commit and push as
above.

---

## 6. Point a custom domain later (optional, after buying one)

Render's free plan includes custom domains and automatic HTTPS.

1. Buy a domain (Namecheap, Cloudflare Registrar, Porkbun, etc.).
2. Render dashboard → **christmas-meltdown** → **Settings** → **Custom Domains** → **Add Custom
   Domain**.
3. Enter the domain, for example `meltdown.example.com`, and save. Render shows the DNS record to
   create.
4. At your domain registrar's DNS page:
   - **Subdomain** (recommended): add a **CNAME** record
     `meltdown` → `christmas-meltdown.onrender.com`.
   - **Apex/root domain** (`example.com`): add an **A** record
     `@` → `216.24.57.1` (Render's documented address; confirm the current value in the Render
     dialog). If your registrar supports `ALIAS`/`ANAME`, you can point the apex at
     `christmas-meltdown.onrender.com` instead.
5. Wait for Render to show **Verified** and issue the certificate (usually minutes, up to an hour).
   `https://<your-domain>` then serves the game. Render keeps the `onrender.com` address working
   too.
6. Optional: add a Render environment variable `PUBLIC_URL=https://<your-domain>` so the host
   console displays the custom address.

Nothing in the game code needs to change: cookies and Socket.IO are same-origin.

---

## 7. Local development for class (unchanged, zero config)

On the classroom laptop:

```bash
cd "/Users/michelle/Desktop/untitled folder"
npm install
npm start
```

- No `DATABASE_URL` → uses `./data/game.db` (SQLite). No database server to start.
- Open <http://localhost:3000>, <http://localhost:3000/teams.html>,
  <http://localhost:3000/host.html>.
- Default host password is `snowman`; override with `HOST_PASSWORD`.
- The game state survives restarts because it lives in the SQLite file.
- If you copy `.env.example` to `.env`, keep `DATABASE_URL` **commented out** so local play stays
  on SQLite. A `.env` file is never committed.

`npm test` uses temporary SQLite databases and never touches Neon, so it is safe to run locally.

---

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| Build fails with `npm ci` / lockfile error | Run `npm install` locally, commit the updated `package-lock.json`, push. |
| Deploy fails: `Unsupported engine` | Set `NODE_VERSION=24` on Render and redeploy. |
| `/healthz` returns `"database":"sqlite"` | `DATABASE_URL` is missing/typo'd in Render's Environment tab. Save it, then **Manual Deploy**. |
| `password authentication failed` / SSL error | Re-copy the full Neon string including `?sslmode=require`. Do not wrap it in quotes on Render. |
| `relation "game" does not exist` | The schema was not created because the database connection failed during boot. Check the logs for the real Neon error and redeploy. |
| Site shows Render's "Application failed to respond" | Check Logs for a startup error; the app exits if it cannot reach Postgres. |
| First load is slow, then fine | Normal free-tier sleep/wake. Upgrade or send a keep-alive request only if you accept Render's limits. |
| Host password lost | Change `HOST_PASSWORD` in Render → save (the service restarts) → sign in again. Host sessions are intentionally reset on restart. |
| Teammates cannot reach the site | Confirm the URL starts with `https://` and that the Render badge says **Live**. |

---

## 9. What was verified locally vs. what only Render/Neon can confirm

Verified on this machine:

- `npm test` — all 17 tests pass (rules + full multiplayer HTTP flow) against the SQLite driver.
- Production-style start (`NODE_ENV=production`, custom `PORT`, `0.0.0.0` binding) serves pages,
  Socket.IO and `/healthz`.
- Restart/restore: kill the server and start it again against the same database; teams, night,
  orders and history remain, matching the previous behaviour.
- The Postgres driver path (schema creation, seeding, game flow) against a local PostgreSQL
  instance, including the `?` → `$n` translation and restart persistence.

Only confirmable on Render/Neon:

- Render's build (`npm ci`) on its Node image and the exact `PORT` it assigns.
- TLS connectivity and credentials of your specific Neon project.
- Free-tier sleep/wake timing and cold-start duration.
- Custom domain DNS verification and certificate issuance.
