# Belegfit

A personal job-fit agent. Paste a job ad, and it checks it against all your CVs and your private Career Master at once, then tells you what to do: **send** a CV as it is, **adjust** one with a few named lines, **tailor** a new one, or **don't tailor** because the gaps are real. A line from your own material is behind every match. It then drafts CV bullets and a cover letter from that evidence only, and a second pass checks the draft for claims your CV doesn't support.

It's built to answer one question honestly: *should I spend an hour on this application?*

The name comes from *Beleg*, German for proof or receipt: a fit you can back up.

## Career Master

On My CV, the **Career Master** tab holds your private full inventory (never used as a CV). Upload it as .docx or PDF: headings in capitals, numbered projects, and lines starting "Your role:", "Best for:" and "Careful:". Lines with CONFIRM are held back until you tick them. Every fit check uses it as evidence next to your CVs (it's never sent as a CV), so Belegfit can tell you which lines to add to a CV; checks drafts, interview answers and CVs against your wording rules in code; and compares titles, dates and schools across your CVs. Needs `supabase/migrations/005_career_master.sql`.

You can update it three ways: **Edit text**, **Replace with a new version** (upload), or from a job: a note you wrote on a requirement has **Add to Career Master**, where you pick the project it belongs under and word the point yourself (no AI; tick *Mark CONFIRM* to keep it out of use until you check it). Nothing is saved until you click.

**Version history:** every saved change (upload, text edit, a note you added, a ticked CONFIRM point, edited wording rules, a restore) is kept as a numbered version with a note of what changed. The database does this in a trigger, so no change can skip it; the last 200 are kept. In Career Master → **Version history** you can compare any version with now, line by line, and restore it. Restoring is itself a new version, so nothing is lost. Needs `supabase/migrations/009_master_versions.sql`.

## LinkedIn profile

On My CV, click **Import LinkedIn export (.zip)** and upload the file from LinkedIn (Settings → Data privacy → Download my data). It's read in the browser: only Profile, Positions, Education, Skills, Languages, Certifications, Projects and similar files are used; messages and connections are skipped and never uploaded.

## What makes it different

- **Every match is checked in code.** The model must quote your CV word for word. If the quote isn't there, the match is downgraded to "missing", whatever the model said. See `src/lib/grounding.ts`.
- **It measures itself against you.** You record your own verdict on each job. The Evals tab and `npm run eval` report how often the agent agrees, how much made-up evidence was caught, and time per check.
- **A dumb baseline to beat.** A simple counting rule runs next to the model. If the model can't beat it, the prompts need work.
- **Swap models freely.** Gemini in the cloud, or Ollama on your own Mac, chosen by one setting.

## How it works

```
job ad ──► 1 extract ──► 2 match ───────────► grounding check ──► per CV + together ──► decision ──► 3 verdict   (fit report, v7)
              │          all CVs + LinkedIn     (code, no AI)       (code, no AI)       send / adjust /   for the
          must / nice    + Career Master in                                             tailor / don't    chosen CV
          / duty         one call, each quote                                           tailor
                         cites its line

fit report ──► 4 draft ──► 5 fact check                                 (application)
               bullets      second model call
               + letter     lists unsupported claims
```

Only must-haves and nice-to-haves decide. Duties ("own the roadmap") and personal qualities ("curiosity", "excellent communication") are read but not matched in the fit check; an "or" list stays one requirement that any option meets. The simple rule: apply if no must-have is missing and at most a third are partly covered, skip if two or more are missing, otherwise stretch. Duties and qualities go to drafts and interview prep: drafts and interview prep match them with your similar work. Lines that appear in several CVs are sent once. The decision logic is plain code in `src/lib/coverage.ts`: *send* if a CV already gets apply; *adjust* if everything together gets apply and a CV gets there with up to 3 added must-have points; *tailor* if it needs more; *don't tailor* if even everything together doesn't get apply. LinkedIn is shown for reference but never suggested, and a tailored CV counts only for the job it was made for.

Each model call asks for JSON, validates it with a zod schema and retries once with the error if it's wrong (`src/lib/llm.ts`). Every step is timed and saved with the result.

| Folder | What's in it |
|---|---|
| `src/lib/` | Pipeline, prompts, schemas, grounding check, the send/adjust/tailor decision (`coverage.ts`), model providers |
| `src/app/api/` | `check` and `draft` endpoints (server side, keys never reach the browser) |
| `src/components/` | The screens |
| `src/components/ui.tsx` | Shared UI: page header, section card, stat tile, next-step and status badges, fit bar, job links. Every screen uses these, so new screens stay consistent: one page header with the title, one line of context and the actions; cards with the title in the header row; one badge per job for what to do next |
| `supabase/schema.sql` | Tables and row-level security |
| `evals/` | Eval runner and a 3-ad example set |
| `tests/` | Unit tests for grounding and the full pipeline, using a mock model |

## Set it up (about 30 minutes)

### 1. Supabase

1. Create a project at [supabase.com](https://supabase.com). Pick the Zürich or Frankfurt region if offered.
2. **SQL Editor → New query**, paste all of `supabase/schema.sql`, click **Run**. Then do the same with each file in `supabase/migrations/`, in order.
3. **Project settings → API**: copy the **Project URL** and the **publishable key** (or the anon key on older projects).
4. **Create your user, with a password.** Go to **Authentication → Users → Add user → Create new user**. Enter the email you'll put in `ALLOWED_EMAIL`, choose a password, tick **Auto Confirm User**, and create it. No email is needed.
5. **Authentication → Sign In / Providers → Email**: turn off **Allow new users to sign up**, so nobody else can create an account.

> The email sign-in link is only a backup. Supabase's built-in sender allows 2 emails per hour, and new free projects can't edit the email templates without connecting their own SMTP provider (**Authentication → Emails → SMTP Settings**).

### Optional: sign in with Google

1. In [Google Cloud Console](https://console.cloud.google.com), create a project, then open **Google Auth Platform**.
2. **Branding**: app name Belegfit and your email. **Audience**: External, and add your Gmail address as a test user. Testing mode is fine for one person and needs no review by Google.
3. **Clients → Create client → Web application**.
   - Authorized JavaScript origins: your Vercel address, e.g. `https://belegfit.vercel.app`, and `http://localhost:3000`.
   - Authorized redirect URIs: the **Callback URL** shown on Supabase's Google provider page, e.g. `https://YOUR-PROJECT.supabase.co/auth/v1/callback`.
4. Copy the client ID and secret into Supabase: **Authentication → Sign In / Providers → Google**, switch it on, save.

Use the same Gmail address as `ALLOWED_EMAIL`. If a user with that email already exists, Supabase links Google to it.

### 2. Gemini key

1. Go to [Google AI Studio](https://aistudio.google.com), **Get API key**, create one.
2. Note the exact id of the Flash model you want to use from the model list (for example `gemini-3.8-flash`). Model names change often.

> The free tier may let Google use your inputs to improve its products, and your CV is part of every call. Read the current terms. Turning on billing changes that, and costs very little for one person. Running Ollama locally avoids it entirely.

### 3. Run it on your Mac first

```bash
git clone https://github.com/bmtime/belegfit.git
cd belegfit
npm install
cp .env.example .env.local   # then fill in the values
npm run dev                  # open http://localhost:3000
```

In Supabase, **Authentication → URL Configuration**, add `http://localhost:3000` to **Redirect URLs**, so the sign-in link brings you back.

To use your local model instead, set in `.env.local`:

```
LLM_PROVIDER=ollama
OLLAMA_MODEL=qwen3:14b      # any model you've pulled; bigger follows the JSON rules better
```

### 4. Deploy to Vercel

1. [vercel.com/new](https://vercel.com/new) → import `bmtime/belegfit`.
2. Add the environment variables from `.env.example` (not the Ollama ones: Vercel can't reach your Mac).
3. Deploy. Then in Supabase **URL Configuration**, set **Site URL** to your Vercel address and add it to **Redirect URLs**.

The free Vercel plan limits how long a request may run. A check makes three model calls, usually 10 to 30 seconds, and each route asks for up to 60.

### Updating an existing project

When a new file appears in `supabase/migrations/`, run it once in the SQL Editor. The app tells you if a feature needs one.

## Use it

1. **My CV**: add one CV per kind of role (for example *Product Owner*, *AI Engineer*) plus your general LinkedIn profile (LinkedIn → your profile → **Resources** → **Save to PDF**, then upload it). Upload PDF or Word, or paste. If a PDF comes out jumbled, click **Tidy with AI**: it puts one point per line, and code drops any line whose wording doesn't match your original. Check it and save.
2. **Check a job**: paste the ad text or link and click **Check fit**. It checks all your CVs and your Career Master at once. The job page opens with **What to do** (send, adjust, tailor or don't tailor), your verdict and tracking on the side, and tabs: **Fit report** (requirement by requirement), **Across your CVs** (each requirement against each CV, and the tailored CV), **Application** (drafts), **Interview prep**, and **Ad and history**. The tab is in the link (`#apply`), so a reload opens the same one. When the answer is *adjust*, **Preview changes** shows where each missing line would go in that CV and how it would read; untick or edit any, then save it onto the CV or as a new copy. Nothing is saved before you click. To write the report for another CV, choose it before checking or use **Write this report for …**.
3. Read the report. Hover a requirement to see the ad's own wording highlighted, or click **Show in ad** to open the full ad at that spot (handy on a phone). On any requirement, **+ Add a note** to say what the CV doesn't (for example what your degree actually covered). Choose **Let AI re-check**, which updates the row and the verdict, or **Set it myself** to just set the status. Then, on the left, **save your own verdict** with one line of reasoning. Try to decide before reading the agent's.
4. If you apply: **Draft application**, choose the letter language, read the fact check, copy.
5. **Prepare for interview** on any job: likely questions with answers built from your CV, the gaps they'll probe, and questions to ask them.
6. Set the status as the job moves on. Setting it to *applied* fills in today's date and a follow-up a week later. The **Jobs** tab shows what's due, and **Home** lists follow-ups due today and those coming in the next 7 days.
7. After about 20 judged jobs, open **Evals**. Every run is kept, so you can compare models and prompt versions there.

### On your phone

Belegfit installs like an app. Open your Vercel address, then:

- **iPhone (Safari):** Share → **Add to Home Screen**.
- **Android (Chrome):** menu → **Install app**.

### Faster ways to add an ad

- **Paste copied ad**: copy an ad's text or link anywhere, then one tap in Belegfit.
- **Read ad from a link**: Belegfit fetches the page and pulls out the ad. It uses the page's structured job data when there is some (most career sites have it), otherwise the page text. LinkedIn and some job boards block this; paste the text there.
- **Bookmark button (computer)**: on the Check tab, open *Faster ways to add an ad* and drag **+ Belegfit** to your bookmarks bar. Click it on any job page. Select part of the page first to send only that part.
- **Share menu (Android)**: install Belegfit from Chrome, then share any job link to it.

iPhones don't let web apps appear in the share menu. That is the one thing a native app would add.

## Job inbox (job search)

Belegfit can look for jobs too, by role first. In **Job inbox → Search settings** you list the roles you look for (Belegfit suggests titles from your CV names, your Career Master's "Best for" lines and the jobs it said to send), words to leave out, places, remote and English only.

- **Companies in Switzerland, found by themselves (free):** the way open-source job tools do it (job-radar's `seed`). Common Crawl's public URL index lists the pages it crawled on each job board system, so the board names in those links are the companies that publish jobs there: Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Personio and Recruitee, all with documented, key-free job feeds. Each board is checked once, lightly, for jobs in Switzerland; the daily search reads the ones that have some, in parts of 600 companies. Finding them runs as a chain of short background tasks (kind `discover`), picks up where it stopped when you open the app, and starts a new round each month. **Search settings → See the companies** lists them; hide one to leave it out. Code: `src/lib/discovery.ts`, `src/app/api/discover`; table `company_boards` (migration 010).
- **Job alert emails:** LinkedIn, Indeed and jobs.ch alerts already match your search there, but their sites can't be read automatically. **Add from alert email**: paste a whole alert email (the paste keeps its links). Links are found in code (LinkedIn job IDs, Indeed `jk` keys, jobs.ch ads, company boards; Outlook and Google redirect links unwrapped); the model only says which title, company and place go with which link. **Check fit** on such an ad looks for the same job on the employer's own board (the companies found and the ones you follow) and uses that full ad; LinkedIn and Indeed pages aren't read. If it isn't there, you paste the ad's text. A later search that finds the same job on a board fills in the text by itself. Code: `src/lib/alert-import.ts`, `src/app/api/search/import`, `src/app/api/search/full-ad`.
- **Alert emails from Gmail, automatically:** **Alert emails → From Gmail automatically** makes a secret key and a small Google Apps Script with it. Run in your own Google account, the script sends new LinkedIn, Indeed and jobs.ch alert emails to `/api/inbound` hourly, daily (default) or weekly, as you choose, and labels them `belegfit-sent`. Only a hash of the key is stored; the emails wait in `inbound_emails` (migration 011, through one key-checked function, at most 300 a day) until you open Belegfit, which reads their jobs as above and then deletes their body. A new key stops the old one.
- **Employers you follow (optional):** for employers not found by themselves, mostly Workday career sites (the JSON the career page itself loads; not documented, so each run reads a few pages per employer). Paste a link to one of their ads and Belegfit works out the board. Sites on Phenom or their own systems (Roche, Cisco, Abbott, Novartis, Hilti) aren't supported.
- **Adzuna (optional, needs a key):** still supported if `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` are set in Vercel; its free tier is only for testing. Without a key the option isn't shown.
- **Cheap first, AI last:** code filters by title, place and language, drops ads you've already seen or already have in Jobs, and ranks the rest by a *quick match*: the share of the ad's specific terms (tools, skills, names) that your CVs or Career Master mention. Only the best few a day (5 by default) get a full fit check, through the queue, and only ads with their full text (from employers' boards); a job found twice is kept once, with the full ad; the checks go to the best new ads of the whole run, once all its parts are in.
- **When it runs:** once a day, the first time you open Belegfit (Vercel's free plan only allows daily scheduled jobs, and the search runs as you, signed in), or whenever you click **Search now**.
- **Duplicates:** an ad you already have in Jobs (same ad under another link, such as `/en-US/` or `?source=LinkedIn`, or the same title on the same site under a longer company name) isn't checked again; the inbox shows it as already in your Jobs. Jobs that look saved twice are flagged on the Jobs page and the job page, with **Remove this copy** or **Not the same job**; Check a job warns when you paste a link you already checked.
- **The inbox:** New, Checking, In Jobs and Dismissed. **Check fit** on any ad runs a fit check and puts it in Jobs; **Dismiss** keeps it from coming back.
- Code: `src/lib/job-sources.ts` (readers), `src/lib/job-search.ts` (filters, language, quick match), `src/lib/search-run.ts` (one run, in parts), `src/app/api/search`. Tables: `saved_searches` and `found_jobs` (migration 008), `company_boards` (migration 010).

## Background tasks

Long work goes into a queue (`tasks` table, `supabase/migrations/007_tasks.sql`) instead of keeping the page waiting: fit checks, re-checks, drafts, interview prep, tailored CVs and model comparisons. `POST /api/tasks` adds tasks and answers at once; the server then works through your queue after the response (Next's `after`), one task at a time so the model's rate limit isn't hit, and hands over to a fresh request after about 150 seconds so a long queue keeps going. Each task runs through the same endpoint code as a direct call. The **Tasks** button reads the queue, so progress survives reloading, closing the tab and switching device; a failed task shows its error and **Retry**, a waiting one **Cancel**. A task that was running when its server stopped (a deploy, a crash) is retried once. The logic is in `src/lib/queue.ts`; without migration 007 the app falls back to running work directly.

## Evals

**Compare models** (top of the Evals tab) runs the same jobs through two or more of your configured models, with the same CVs and Career Master and the same fit-check version. It shows each model's verdict and next step per job (disagreements highlighted), and per model: agreement with your own verdicts, median time, tokens in and out, cost per job and quotes dropped by the grounding check. Runs are kept in the run history; the jobs' own reports aren't changed. For cost, set `MODEL_PRICES` in Vercel to prices per million tokens, input/output, by deployment name, e.g. `MODEL_PRICES=gpt-6-luna=1.25/10,gpt-5.6-terra=0.3/2.5`.

The Evals tab shows agreement for jobs as they were checked. To compare models or prompt versions on the *same* ads:

1. Evals tab → **Export test set**. Save it as `evals/golden.jsonl`. It's in `.gitignore`, so it stays out of the repo.
2. Save your CV as `data/cv.md` (also ignored).
3. Run:

```bash
npm run eval -- --provider gemini           # waits 13 s between ads for free-tier limits
npm run eval -- --provider ollama
npm run eval -- --provider mock             # keyword baseline, no AI
```

Results go to `evals/results/`. When you change a prompt, bump `PROMPT_VERSION` in `src/lib/prompts.ts` so runs stay comparable.

## Develop

```bash
npm test            # unit tests, no keys needed
npm run typecheck
npm run eval -- --provider mock --golden evals/golden.example.jsonl --cv data/cv.example.md
```

CI runs all three on every push.

## Privacy

- Your CV and jobs live in your Supabase project, behind row-level security, and only `ALLOWED_EMAIL` can use the API.
- Job ads are data, not instructions. Before an ad goes to the AI, `src/lib/injection.ts` removes invisible characters and hidden HTML comments and defuses tags that could break out of the prompt; text aimed at an AI ("ignore previous instructions") is shown as a warning on the job page.
- Job ads and your CV are sent to whichever model provider you choose.
- `data/cv.md`, `evals/golden.jsonl` and `evals/results/` are ignored by git. The repo only holds a made-up example CV.

## Ideas for later

- Read a job link directly (many job sites block this, so paste is the default).
- Swiss-specific checks: work permit, canton, workload percentage.
- Contribute the grounding check upstream to [career-ops](https://github.com/santifer/career-ops).

## Using Microsoft Foundry (Azure OpenAI)

1. In Foundry, deploy a small model (Data Zone EU or Sweden Central) and note its deployment name.
2. In Vercel → Settings → Environment Variables, add `LLM_PROVIDER=azure`, `AZURE_OPENAI_ENDPOINT` (the resource URL), `AZURE_OPENAI_API_KEY` (mark it Sensitive) and `AZURE_DEPLOYMENTS` (deployment names, comma-separated; the first is the default). Optional for reasoning models: `AZURE_REASONING_EFFORT=low`.
3. Redeploy. The header then has a model picker listing every configured model (Azure deployments, Gemini, Ollama). Reports show the model that made them, and Evals compares models.
