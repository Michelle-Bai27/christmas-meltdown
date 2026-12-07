# The Great Christmas Meltdown

A complete browser-based, four-team multiplayer survival strategy game. Four teams keep their
snowmen alive through nightly melting, random weather, resource decisions, theft, accusations and
temporary cooperation. The last snowman standing wins.

This is a real networked game, not a mock-up:

- **Frontend:** vanilla HTML/CSS/JavaScript, responsive desktop/mobile layout
- **Backend:** Node.js + Express
- **Real-time shared state:** Socket.IO
- **Database:** SQLite through Node's built-in `node:sqlite` locally (zero native dependencies), or Postgres via `DATABASE_URL` for public hosting
- **Central server-side resolution engine** with configurable balance values

---

## 1. Requirements

- **Node.js 22.5 or newer** (developed and tested on **Node 24.14.1**)
- npm
- All players on the same network for a classroom game (or the server exposed however you prefer)

The database is built into Node. There is nothing else to install or configure to get started.

---

## 2. Run it locally

From this project folder:

```bash
npm install
npm start
```

Then open:

- **Landing page:** <http://localhost:3000>
- **Team selection:** <http://localhost:3000/teams.html>
- **Host console:** <http://localhost:3000/host.html>

The default host password is:

```text
snowman
```

**Change it before a real classroom game** (see Configuration below). The host console login page
intentionally does not print the password.

Stop the server with `Ctrl+C`.

---

## 3. Configuration

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST_PASSWORD` | `snowman` | Password for the host console |
| `BIND_HOST` | `0.0.0.0` | Network interface the server listens on. `0.0.0.0` accepts LAN connections; set `127.0.0.1` for this computer only |
| `PUBLIC_URL` | _(none)_ | Optional public HTTPS URL to show on the host console (for example a tunnel URL) |
| `DATABASE_URL` | _(none)_ | Postgres connection string. When set, game state is stored in Postgres instead of SQLite (used on Render + Neon). Leave unset for local play |
| `DB_PATH` | `./data/game.db` | SQLite database file location (ignored when `DATABASE_URL` is set) |

Example:

```bash
HOST_PASSWORD='a-long-classroom-password' PORT=3000 npm start
```

### Reach players on other devices

The server binds to `0.0.0.0` by default, so any device on the same Wi-Fi/LAN can connect. When it
starts, the console prints the local address and every LAN address, for example:

```text
The Great Christmas Meltdown is running
  Local:   http://localhost:3000
  Network: http://192.168.1.24:3000
```

The **host console** also has a **Share this game** panel with the same addresses and a **Copy**
button. Players open the network address on their own devices.

On macOS you can also find the address with:

```bash
ipconfig getifaddr en0
```

Allow the port through the host machine's firewall if players cannot connect.

**Devices outside your network (internet).** The easiest option is a Cloudflare quick tunnel:

1. Start the game normally in one terminal (`npm start`).
2. In a second terminal run:

   ```bash
   npm run share
   ```

3. Cloudflare prints a public `https://…trycloudflare.com` link. Share it with remote players.
4. To show that link on the host console, start the game with it, for example:

   ```bash
   PUBLIC_URL='https://your-tunnel-link.trycloudflare.com' npm start
   ```

Quick tunnels are temporary and require no Cloudflare account. For a stable address, use a named
Cloudflare tunnel or any reverse proxy/port-forward you control. Everyone should still use the host
password to protect the host console.

For free, permanent public hosting (GitHub + Render + Neon), follow [`DEPLOY.md`](DEPLOY.md).

### Balance values

All gameplay balance lives in one file: [`server/config.js`](server/config.js). This includes:

- Starting/max snow and energy
- Actions per night, action costs, collect amounts, rest recovery
- Umbrella and igloo costs and their protection reductions
- Theft amount limits, energy cost, half-target rule, consecutive-night cooldown
- Accusation penalty multiplier
- Weather types, their effects and percentage weights (all four are 25% by default)
- Ordinary melting bands and their public status labels
- Shared-shelter costs, duration and protection reductions
- Allowed cosmetic decorations

No balance values are hard-coded into the resolution logic, the UI or the database.

### Database

Locally (no `DATABASE_URL`) the SQLite file is created automatically at `data/game.db`. When
`DATABASE_URL` is set, the same schema is created in Postgres automatically on boot. Both store:

`game`, `teams`, `sessions`, `actions`, `thefts`, `accusations`, `proposals`, `shelters`,
`events`, `rounds`.

Game state survives server restarts, browser refreshes and temporary disconnections. Player
sessions last 30 days via an HTTP-only cookie. To start over, use the host console (New game) or
stop the server and delete `data/game.db` if you deliberately want a clean database.

---

## 4. Launching a multiplayer game

Recommended classroom setup: **one host device + four team devices**, all on the same network.

1. Start the server on the host machine and note its LAN address.
2. Open `http://<host-ip>:3000` on four team devices.
3. Each team opens **Play game** → **Claim** its assigned team (Team X, Y, W or Z).
   A claimed team cannot be claimed by a second session. A browser session can control only one
   team.
4. On a **separate browser/device**, open `/host.html`, sign in with the host password and check
   the assignments.
   - If you use the same browser session that already controls a team, host login releases that
     team by design. This prevents one browser from being both a player and an admin with access
     to team secrets. Use a separate device, browser profile or incognito window for the host.
5. Press **Start game**. This resets resources, clears old history and opens Night 1.
6. Each team chooses **one action or two different actions** and presses **Lock in actions**.
   Orders are private. Teams may update their orders while submissions remain open.
7. The host console shows which claimed, living teams are **Pending** and which are **Submitted**.
   When everyone has submitted:
   - **Close orders**
   - **Resolve night**
8. The weather is rolled by the server at resolution, then every player gets a full-screen
   **nightly reveal** on their own device showing:
   - the weather, its icon and its effect
   - their own snow and energy **before → after**, with the change
   - relevant theft, shared-shelter, accusation and elimination results
   The reveal stays on screen until the player presses **Back to the board**. A **View night
   results** button on the board reopens it (useful after making an accusation). The public
   scoreboard also updates with everyone's snow totals.
9. Theft victims can accuse a team while results are on screen. When the host presses
   **Next night**, the accusation window closes and new orders begin.
10. Repeat until one snowman remains. The victory screen announces the winner. If every remaining
    snowman melts on the same night, the result is a draw.

Host controls:

- Create a new game (releases all teams)
- Reset resources/history (keeps assignments)
- Start game
- Close / reopen orders
- See pending teams
- Resolve night
- Advance to the next night
- Release/assign teams
- End the game, optionally declaring a winner or a draw

### If a team is stuck or absent

- The host can **Release** the team; the player's session returns to team selection and can
  re-claim or be reassigned.
- Unclaimed teams simply pass (they take no actions but still melt). Resolution requires every
  **claimed, living** team to have submitted.
- If a player needs to submit after the host closed orders, the host can **Reopen orders** and
  close them again afterwards.
- Host login on a player's browser releases that team from the session.

---

## 5. Rules and resolution order

Implemented resolution order per the specification:

1. Validate all submitted actions again server-side
2. Apply action costs and benefits (including theft transfers and accepted shared-shelter
   contributions)
3. Compute ordinary melting from energy after actions, before weather
4. Apply ordinary melting
5. Apply weather effects
6. Apply weather-related energy changes
7. Apply the strongest applicable protection from umbrella / igloo / shared shelters
8. Clamp snow to 0–50
9. Clamp energy to 0–50
10. Eliminate snowmen at 0 snow
11. Persist the public scoreboard
12. Reveal results

Additional important behaviour:

- Snow is the only elimination resource.
- At 0 energy a snowman still acts normally but loses 12 snow to ordinary melting.
- A team may take one or two **different** actions. Rest uses the entire night.
- Umbrella, igloo and shared-shelter protections do **not** stack; only the strongest reduction
  for a given weather effect is applied.
- Weather probabilities and effects are read from `server/config.js`.
- Decorations are purely cosmetic: each accessory can be added unlimited times, every placed copy
  can be dragged anywhere on the snowman, and positions persist per team across refreshes.
- The snowman reflects the game state at a glance: a built umbrella appears above it, an igloo
  surrounds it, a shared shelter appears around it, the face looks tired or grim as energy drops,
  and the snowman shrinks as its snow falls.
- **Starting and maximum snow are both 50.** This is the only balance value changed from the
  original 100 cap; all costs, melting and weather effects are unchanged.

---

## 6. Privacy model

**Private to each team (server-enforced):**

- Its exact energy
- Its own nightly reveal, including snow/energy before → after and deltas
- Its own orders and submission time
- Its structures and melting condition
- Its theft notifications
- Its cooperation proposals and negotiations

**Public to everyone:**

- Team names, current snow totals and alive/eliminated status
- Current round, phase and history of resolved nights
- Weather **after** the host resolves the night
- Public events: actions that occurred, eliminations, accusation results, built shared shelters

**Host console:**

- Team assignments, submission/pending status and public information
- It never receives secret action payloads, exact energy values or unrevealed weather

**Other teams cannot read:** another team's energy, melting rate, unsubmitted orders or private
negotiations. The thief's identity is not revealed until a correct accusation is resolved.

---

## 7. Tests

Run the automated suite:

```bash
npm test
```

The suite contains **17 tests**:

- Unit tests for action validation (rest combinations, duplicates, caps, affordability, theft
  half-limit and consecutive-target rule)
- Unit tests for melting bands, weather, protections, shared shelters, theft transfer,
  elimination, zero-snow behaviour and private before/after night results
- A full HTTP integration test with four player sessions and a host session covering:
  team claims, duplicate-claim protection, secret orders, host privacy, pending submission
  blocking, two-action orders, duplicate submission handling, theft, accusation, double-resolution
  prevention, consecutive theft rejection, cooperation, refresh persistence, release/re-claim
  and manual game completion

Integration tests use temporary databases and ports, so they do not touch your real game.

---

## 8. Project structure

```text
server/
  config.js      All balance values
  db.js          SQLite schema, initialisation and reset helpers
  game.js        Pure validation + nightly resolution engine
  state.js       Public/private/host state snapshots
  index.js       Express API, sessions, Socket.IO broadcasts, host controls

public/
  index.html     Landing page
  teams.html     Team selection
  game.html      Team game page
  host.html      Host console
  css/style.css  Shared festive responsive design
  js/common.js   API helpers, snowfall, snowman SVG, dialogs, event rendering
  js/game.js     Team page interactions
  js/teams.js    Team claiming
  js/host.js     Host dashboard

test/
  game.test.js         Rule and resolution unit tests
  integration.test.js  End-to-end multiplayer HTTP test
```

Key API endpoints include `/api/state`, `/api/me`, `/api/team/state`,
`/api/team/submit`, `/api/team/decorations`, `/api/teams/:id/claim`,
`/api/cooperation/propose`, `/api/cooperation/:id/respond`, `/api/thefts/:id/accuse`
and the `/api/host/*` control endpoints.

---

## 9. Interpretation notes and ambiguities

The specification contains a few conflicts or edge cases. These are the choices implemented, and
they are documented here rather than silently changing the rules:

1. **“Reveal each team’s final energy” vs. energy privacy.** Section 9 explicitly makes energy
   private. Only the owning team sees its exact energy; results reveal final snow publicly.
2. **Shared-shelter timing.** Contributions are paid during resolution. The shelter becomes active
   immediately and protects that same night’s weather, then the next two nights (3 total). After
   the build-night resolution the UI shows “2 nights of protection left”.
3. **Accusation window.** Accusations are open only while the night’s results are displayed. If the
   host opens the next night without an accusation, no compensation is awarded. Each theft has its
   own accusation opportunity. A theft victim may still accuse after being eliminated that night,
   as long as the game has not already ended; accusations are reactions, not nightly actions.
4. **Multiple raids on one victim.** Each theft is recorded separately and can be accused
   separately. If several raids would take more snow than the victim has, transfers are capped by
   the victim’s remaining snow.
5. **Zero snow during a night.** A snowman that reaches 0 at any point is eliminated at the end of
   that resolution; a snowstorm cannot revive it.
6. **Protections do not stack.** The strongest single reduction wins (umbrella, igloo or any active
   shared shelter). Multiple shared shelters do not stack.
7. **Duplicate structures.** A team cannot build a second umbrella or igloo.
8. **Collecting snow.** Collect Snow is available every night the team can afford its energy cost,
   including Night 1 and even when snow is already at 50. Snow is clamped to 50 at resolution, so
   collecting at the cap spends energy for no snow gain — the UI warns about this but does not block
   it. Snow and energy costs must be affordable from the resources held at submission time;
   collecting snow does not fund a structure built the same night.
9. **Submission updates.** A team has one stored submission per night. It may replace it while
   orders are open; it is applied at most once at resolution.
10. **Unclaimed teams.** They pass and take no actions, but still melt. The host may resolve once all
    claimed, living teams have submitted.
11. **Host browser sessions.** Logging into the host console releases any team held by that same
    browser session. Use a separate browser/device for hosting.
12. **Manual finish.** The host can declare a specific team or a draw. The victory overlay
    distinguishes a host-declared draw from a night where every snowman melted.
13. **Accusation eliminations.** If a correct accusation reduces the thief to 0 snow, the thief is
    eliminated immediately and the winner/draw check is re-run.

---

## 10. Troubleshooting

- **`node:sqlite` is not available / server crashes on start:** upgrade Node to 22.5+ (Node 24 is
  recommended). The `npm start` script suppresses the harmless SQLite experimental warning.
- **Port already in use:** run `PORT=3001 npm start`.
- **Teams cannot connect from another device:** use the host machine's LAN IP (not `localhost`),
  make sure both devices are on the same network, and allow the port through the firewall.
- **A team is already taken:** ask the host to release or reassign it from the Assignments panel.
- **A player lost their team after the host signed in:** the host console must be used on a
  separate browser/device; host login deliberately releases the team from that browser session.
- **Host password changed:** restart the server. Host sessions are signed out on restart so the new
  password applies.
- **Start over completely:** use **New game** in the host console, or stop the server and delete
  `data/game.db` if you want a clean database file.
