# AI-Assisted Data Query System

> Associate Business Process Consultant — Technical Assessment
> TypeScript + Node.js submission (ABAP/HANA stack not available; see *Design Decisions*).

## 1. Scenario Summary

A business analyst needs answers from a database but does not write SQL. This system
lets them ask a question in plain English — *"Which customers placed more than 2
orders?"* — and get back the SQL that was run, a table of results, and a two-sentence
plain-English summary of what the data means. Natural-language-to-SQL translation,
query execution, one-shot self-repair of broken SQL, and result summarisation are
wired together behind a single facade. Both the **database** and the **LLM** are
pluggable strategies: SQLite is fully implemented, three more backends (PostgreSQL,
Snowflake, SAP HANA) are stubs that signal "not implemented", and the LLM
layer can be swapped without touching the orchestration code. A bonus **agentic**
orchestrator extends the same backends with an autonomous tool-calling loop.

## 2. Architecture

```
┌──────────────────────────────────────────────────────────┐
│                    CLI (src/cli/index.ts)                  │
└──────────────────────┬─────────────────────────────────────┘
                       │ question: string
                       ▼
┌──────────────────────────────────────────────────────────┐
│              QueryOrchestrator (Facade)                    │
│  - never throws                                            │
│  - owns one-shot SQL repair logic                          │
│  - returns QueryResponse { rows, columns, sql, summary,    │
│                            error }                         │
└───────────┬──────────────────────────┬─────────────────────┘
            │                          │
            ▼                          ▼
┌───────────────────────┐  ┌───────────────────────────────┐
│   IDatabase           │  │   ILlmProvider                │
│   (Strategy Layer 1)  │  │   (Strategy Layer 2)          │
├───────────────────────┤  ├───────────────────────────────┤
│ ✅ SqliteDatabase     │  │ ✅ LlmTestDouble (LLM layer)  │
│ 🔧 PostgresDatabase   │  │    validated SQL · no HTTP    │
│ 🔧 SnowflakeDatabase  │  └───────────────────────────────┘
│ 🔧 HanaDatabase       │
└───────────────────────┘

BONUS ─ src/agent/AgenticOrchestrator.ts
  Autonomous tool-calling loop over the SAME four IDatabase backends,
  registered as four tools. The LLM decides which backend to call;
  a MAX_TURNS guardrail prevents infinite loops.

✅ = implemented   🔧 = stub (signals "not implemented", exits cleanly)
```

**Flow of a single query** (`QueryOrchestrator.query`):

```
connect → getSchema → generateSql → execute
                                        │
                              (DatabaseError?)
                                        │ yes
                                        ▼
                        fixSql(brokenSql, dbError) → execute   ← at most ONE repair
                                        │
                                        ▼
                                  explainResult            ← failure here is non-fatal
```

## 3. Setup & Run

Requires **Node.js 20 LTS**. No API key or network is needed — the LLM layer is a
deterministic test double (see *Design Decisions*).

```bash
npm install          # install dependencies
npm start            # compile (tsc) then launch the interactive CLI
```

In the CLI: choose backend `[1] SQLite`, then ask one of the validated questions it
lists — by its **number** or by typing the text (e.g. `Which customers placed more than
2 orders?`). The ten questions and their AI-designed SQL/summaries live in
[src/llm/validatedResponses.ts](src/llm/validatedResponses.ts) (each traceable to
[prompt_log.md](prompt_log.md)); a question outside that set gets an honest "not in the
validated set" message rather than a canned answer. Selecting a stub backend (`2`/`3`/`4`)
prints a "not implemented" message and exits cleanly.

Run the test suite (no network, no key):

```bash
npm test             # 19 tests: 6 QueryOrchestrator + 3 AgenticOrchestrator + 10 scenario-SQL checks
```

Other scripts:

```bash
npm run build        # compile src/ to dist/
npm run typecheck    # type-check src/ without emitting
```

## 4. Design Decisions

- **Language — TypeScript (strict).** OOP-capable with interfaces for the Strategy
  pattern, strong typing, and first-class Anthropic SDK support. Compiled with `tsc`
  and run from `dist/` — the same workflow an interviewer would use in a real project.
- **Database — SQLite via `better-sqlite3`.** Zero setup, runs in-process, standard SQL
  dialect. The assessment names it as the recommended fallback when no HANA system is
  available. The other three backends are deliberate stubs that throw
  `NotImplementedError`, proving the `IDatabase` Strategy is genuinely pluggable.
- **LLM layer — `LlmTestDouble`, not a live HTTP call.** Per the assessment (§04/§05)
  *there is no runtime HTTP call to an LLM — the test double **is** the LLM layer.*
  Prompts were designed and validated externally in Claude.ai (documented in
  [prompt_log.md](prompt_log.md)); the accepted SQL and summaries are copy-pasted
  verbatim into `LlmTestDouble`, which the facade and CLI use at runtime. This makes
  the whole system deterministic, offline, and free to run.
- **Facade that never throws.** `QueryOrchestrator.query()` catches every failure and
  reports it through a single `error` field, so the caller always receives a
  well-formed `QueryResponse`. `DatabaseError` and `LlmError` are caught *separately*
  because they have different recovery semantics. Exactly **one** SQL repair attempt is
  made — there is no retry loop. A failed summary step is non-fatal.
- **Schema representation — compact JSON over DDL for the one-shot pipeline.** Both a
  `CREATE TABLE` DDL form and a compact JSON description were evaluated
  (prompt_log.md Entries #1–#2). Both produced correct SQL, but the verbose DDL made
  every column equally salient and the model over-selected columns the question never
  asked for. The compact JSON form produced exactly the requested columns, so it was
  chosen for the pipeline. DDL is retained in the bonus agent's system prompt, where
  self-documentation across multiple tool-call turns is worth the extra verbosity.
- **Bonus — agentic tool-calling.** `AgenticOrchestrator` registers all four backends
  as tools and lets the model choose which to call, feeding a stub's "not implemented"
  error back as a tool result so the model self-corrects to SQLite. A `MAX_TURNS`
  guardrail bounds the loop. It is built against the Anthropic SDK's tool-calling
  message shape (a richer surface than `ILlmProvider` exposes) and is driven in the
  tests by a deterministic double — a demonstration that new capabilities extend the
  architecture without breaking the existing contracts.

## 5. AI Collaboration

**Which chat tool(s) did you use to design and validate your prompts?**
Claude.ai (browser chat). Every prompt and the model's actual reply are recorded in
[prompt_log.md](prompt_log.md); each accepted SQL query was then executed against the
seeded SQLite database to confirm it runs and returns the expected rows.

**Which prompt took the most iterations to get right, and why?**
The `generateSql` date-filter prompt (prompt_log.md Entries #4–#5). The question *"total
revenue per country for shipped orders in the last 30 days"* is a dialect trap: told the
dialect was PostgreSQL, the model emitted `order_date::date` and
`CURRENT_DATE - INTERVAL '30 days'`, which fail on SQLite with the real error
`unrecognized token: ":"`. The fix was not in the question but in the prompt — naming
the dialect as SQLite switched the model to the portable `date('now', '-30 days')`. This
is exactly the retry/repair case the system is built to recover from.

**Where did the LLM produce output you had to reject or heavily modify?**
Two places, both documented as rejected entries. (1) The DDL schema form
(Entry #2) over-selected `email` and `country` that the question never asked for — I
rejected it in favour of the compact JSON form. (2) The PostgreSQL-dialect query above
(Entry #4) was rejected because it does not run on SQLite; it is reused as the
deliberately-broken input that the repair path fixes.

**What would change in your prompt design if the database dialect changed from HANA to
PostgreSQL?**
The dialect name in the system prompt is the single most important lever — Entries #4→#5
show that changing just that line flips the model between incompatible date syntaxes.
Moving HANA→PostgreSQL, I would: (1) change the stated dialect so the model targets
PostgreSQL's functions (`CURRENT_DATE - INTERVAL '30 days'`, `::date` casts) instead of
HANA's (`ADD_DAYS(CURRENT_DATE, -30)`, `TO_DATE`); (2) update the dialect-specific hints
in the system prompt (date arithmetic, string functions, `LIMIT`/`TOP`, identifier
quoting); and (3) re-run the prompt log's edge-case queries against the new engine, since
the repair prompt relies on the exact driver error text, which differs per database. The
schema representation and the overall prompt structure would stay the same — only the
dialect-specific layer changes, which is precisely why it is isolated in the system
prompt.

## 6. Known Limitations

- Three of the four database backends (PostgreSQL, Snowflake, SAP HANA) are stubs by
  design; selecting one prints a "not implemented" message and exits cleanly.
- The runtime LLM layer is a test double preloaded with externally-validated responses
  (per §04/§05). It answers a fixed catalogue of ten prompt-log-validated questions; a
  question outside that set is declined with an honest message (not answered with a canned
  result). The genuine NL→SQL capability is evidenced by [prompt_log.md](prompt_log.md) and
  the Claude.ai walkthrough.
- No query history or conversation memory is kept between CLI sessions.
- Generated SQL is expected to be read-only `SELECT`; no DDL/DML safety is enforced at
  the code level (a hardening step for a production deployment).
