# Golden Hour

A fraud-response service for five banks. A customer reports stolen money. Golden Hour follows it from account to account, asks the right bank to freeze what is left under that bank's own rules, and tells the customer what happened. It also handles requests to lift a freeze, answers questions, and keeps every step, reason and doubt for a bank officer to read.

One Node process serves three things: the event API (`POST /events`), the investigator, and the website with the admin panel and the bank portal.

## How a case runs

```mermaid
flowchart LR
  city["Byte City"] -- "event" --> api["POST /events<br/>answers 200 at once"]
  api -- "store once" --> db[("Postgres")]
  db -- "job" --> queue["Job queue<br/>one job per case at a time"]
  queue --> sort["Sort the message<br/>LLM"]
  sort --> case["One pass over the case"]
  case -- "look up" --> city
  case -- "freeze, ask, watch" --> city
  case -- "steps, reasons, doubts, cost" --> db
  db --> web["Admin panel and bank portal"]
```

One pass over a theft case does this, every time something happens:

```mermaid
flowchart TD
  a["Settle requests that got no answer"] --> b["Read what the caller wrote<br/>LLM"]
  b --> c["Find the payment in the records"]
  c --> d["Follow the money in time order"]
  d --> e["Score each account"]
  e -- "involved" --> f["Freeze under the holder bank's rule"]
  e -- "unsure" --> g["Second look by the LLM, and watch"]
  e -- "ordinary" --> h["Leave it alone"]
  f --> i["Confirm, renew or re-check freezes"]
  g --> i
  h --> i
  i --> j["Close, with a message and a report"]
```

A pass reads the facts as they are now and does whatever is next. It keeps nothing in memory between passes, so it can run twice, late, or after a restart, and still continue from the right place.

## Decisions, and what we rejected

| We chose | We rejected | Why |
|---|---|---|
| Code decides, the LLM reads | An LLM agent that decides and acts with tools | A freeze takes someone's money away. Weighted findings can be tested, repeated and explained to an officer. The LLM turns Bangla, Banglish and PDFs into facts, gives a second opinion only on accounts our scoring leaves open (worth one point at most), and writes the messages |
| Weighted findings with a threshold no single one can reach | One rule per fraud pattern | City Notice 3: one sign proves nothing. Ordinary explanations count against suspicion, so a busy shop or an agent is left alone |
| Bank documents compiled once into a checked policy | Giving the LLM all documents in every case | Cheaper, the same answer every time, and a person can read the result. Code checks who issued a document, when it starts, and what it replaces. A rule change recompiles one bank, for that run only |
| One pass that re-reads everything | A state machine driven by each event | Events arrive late, twice, or while we are down. With a full pass, none of these is a special case |
| A queue in Postgres | Redis or a hosted queue | One thing to run and back up. An event and its job are stored in the same place, so neither can exist without the other |
| One process with a lane per case | Several copies of the service | Two passes over one case could freeze money twice. One process is enough for 10 requests a second |
| Our own id as the Idempotency-Key, and asking the banks before repeating a freeze | Retrying blindly | After a timeout nobody knows if a freeze happened. Asking twice could lock money that was never stolen |

### How we follow money

When an account sends money on, we assume the stolen part leaves first, so we never claim more stolen money is left than we can show. Money that leaves after our freeze is other money, because the freeze holds the stolen part. When two victims' money meets in one account and part of it moves on, one case follows that part and the other freezes what stayed, so no Taka is counted twice. The case that asked a bank for a freeze first has the first claim, and before that the one that opened first. A case never asks for more in total than was stolen in it. If money moved while two banks were deciding and both said yes, an officer is told, because nothing shows which Taka are the stolen ones. We never follow money past an account that looks ordinary: what a shop pays its supplier is the shop's own money.

### What each bank may see

A theft often crosses two banks. The server decides, not the page.

- **The caller's bank** sees the caller's words, our answers, every freeze in the case, and where the money went by bank.
- **The bank that holds the money** sees its own accounts, our requests to it and the reasons. It doesn't see who the victim is or what they wrote.
- **Nobody sees another bank's account numbers**, except the direct counterparts of their own accounts, which their own records already show.
- Before approval and while suspended, a bank sees nothing. We still handle its customers' cases.

### What the LLM provider may see

Customers write private things. Before a call leaves our server, [mask.ts](apps/server/src/llm/mask.ts) replaces the caller's and account owners' names with marks and removes phone numbers, PINs and one-time codes. The names come back into the answer on our side. PDFs are read on our server with Tesseract, and the LLM gets the masked text. Only when a scan is too unclear does the picture itself go out, because a police report we can't read could cost a victim their money.

We compared both ways on the 21 different messages of the practice problems. Masked and unmasked readings differed in 4, and two unmasked runs differed in 5, so the masking changed no more than chance does.

Somebody who doesn't own an account gets a fixed text, whatever we found. The LLM knows the findings, so it doesn't write that message.

## When things go wrong

| What happens | What we do |
|---|---|
| The same event arrives twice | It is stored once, by its number |
| We miss events, or restart | On start we fetch every event since the last one we stored, and repeat the jobs that were running |
| A freeze request gets no answer | It is marked unknown before we send it. We ask the banks what they received before asking again |
| A bank is down | We try again, and say so in the case |
| A bank refuses | We learn the limit or the channel from the refusal. If a document and the bank disagree, the bank is right |
| A temporary freeze is about to end | We renew it while the proof is on its way |
| A bank changes its rule during a case | The freezes under the old rule are checked against the new one, even in closed cases |
| The LLM fails | We try twice, the second time with the backup key if there is one. If both fail, the message is sorted by its words. The case starts on the records and reads the caller again when the LLM answers, and a guessed payment is then checked or dropped. A closing message falls back to prepared text, so a case still closes before the run ends |
| A decision was wrong | An officer corrects it and says why. Later cases use the correction and show it. It counts for two and a half points on the same account and one on an account that looks the same, so one correction can't decide a case alone |
| The run is about to end | Every open case closes with what we know: only permanent freezes count as recovered money |

We also checked the design itself. [apps/server/verify](apps/server/verify) holds eight [TLA-ts](https://tla-ts.com) models of the risky parts, such as crashes between two writes and two events at once. They found ten ways to go wrong, among them a third freeze request when a freeze was renewed, and two officer accounts for one bank. All ten are fixed, and the models now pass.

## LLM cost

We use `gpt-6-luna` with a schema for every answer. Each call's tokens and cost are stored with its case, and both panels show the total for a case. A theft case usually costs less than one US cent. Prices are an estimate, set in [gateway.ts](apps/server/src/llm/gateway.ts).

## Limits

- It runs as one process. A second copy would need a lock for each case in the database.
- Masking knows the names in the bank's records. A name of somebody else that a caller writes still reaches the LLM provider, and so does a file our OCR can't read well.
- The weights are our judgement, tuned on the practice problems. With real cases they should be fitted to outcomes.
- After six failures a job stops, and its case waits for its next event. The admin panel lists such jobs.
- Each bank has one portal account.

## Optional tasks

| Task | Where to see it |
|---|---|
| Linked cases | Two theft cases whose money reached the same suspicious account show each other under "Linked cases" |
| Money map | The top of every theft case in the bank portal |
| Officer corrections | "Mark this as wrong" under an account in a case. In a later case with a similar account, the reason appears among the findings |
| Private logs | Every log line passes through [log.ts](apps/server/src/log.ts), which removes phone numbers. Search the logs for `01` followed by nine digits |

## Run it

You need Node 24, pnpm, Postgres 15 or newer, `pdftotext` and `pdftoppm` (from poppler), and `tesseract` with its `eng` and `ben` data.

```sh
cp .env.example .env        # fill it in
pnpm install
pnpm build                  # the website
pnpm --filter @golden/server dev
```

The database is set up on start. The website and the event API are both on port 4000. Play practice problems with `pnpm --filter @golden/server play --speed 2 D1 test-7`.

To run the container instead:

```sh
docker build -t golden-hour .
docker run --env-file .env -p 4000:4000 golden-hour
```

To put it on a server with HTTPS, point a host name at the machine and open ports 80 and 443. [deploy/compose.yaml](deploy/compose.yaml) starts Postgres, the app and Caddy, which gets the certificate. `deploy/.env` holds the settings of `.env.example` plus `SITE` (the host name) and `POSTGRES_PASSWORD`; the compose file fills in `DATABASE_URL` and `PUBLIC_URL`. LLM calls can go through a Codex login instead of an API key, see [compose.codex.yaml](deploy/compose.codex.yaml).

```sh
cd deploy && docker compose up -d --build
docker compose stop          # stop, keeping the data
docker compose up -d         # start again; open runs continue where they were
```

Checks:

```sh
pnpm typecheck
pnpm test
cd apps/server && npx -y tla@latest -deadlock verify/over-freeze.tla.ts   # or any other model
```

## Where things are

| Folder | What is in it |
|---|---|
| [apps/server/src/engine](apps/server/src/engine) | Events, the job queue, runs and the city's clock |
| [apps/server/src/cases](apps/server/src/cases) | The investigator: reading claims, following money, scoring, freezing, releasing, answering, closing |
| [apps/server/src/rules](apps/server/src/rules) | Bank documents, and the policies compiled from them |
| [apps/server/src/llm](apps/server/src/llm) | The only door to the LLM, and its costs |
| [apps/server/src/web](apps/server/src/web) | Sign-in, the two panels' APIs, and what each bank may see |
| [apps/web](apps/web) | The website |
| [deploy](deploy) | Running it on one server with HTTPS |
| [packages/db](packages/db) | The database tables and migrations |
