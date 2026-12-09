# AI-Assisted Data Query System — Spec-Driven Development Document

> **Role:** Associate Business Process Consultant Technical Assessment  
> **Stack:** TypeScript + Node.js (alt-language submission)  
> **Strategy:** Skip ABAP/HANA (0/15 pts) → score all other criteria → claim Bonus Agentic (+15%) → reach 100/100

---

## 0. Score Strategy

| Criterion | Weight | Our approach | Achievable? |
|---|---|---|---|
| ABAP + HANA Stack | 15% | **Skip** — no access | 0 |
| OOP Design | 15% | TypeScript interfaces + Facade | ✅ Full |
| Text-to-SQL E2E | 20% | SQLite + Claude API | ✅ Full |
| Invalid SQL Retry | 15% | Facade retry path | ✅ Full |
| Prompt Engineering | 15% | prompt_log.md + live demo | ✅ Full |
| Documentation | 10% | README with all sections | ✅ Full |
| Unit Testing | 10% | Vitest with test doubles | ✅ Full |
| **Agentic Extension** | **+15% bonus** | Claude tool-calling loop | ✅ Full |

**Base (no ABAP): 85/100 → With bonus: 100/100**

---

## 1. Technology Decisions

### Language & Runtime
- **TypeScript 5.x** with `strict: true`, ES2022 target
- **Node.js 20 LTS**
- Compile with `tsc`, run compiled output with `node dist/cli/index.js` — same workflow an interviewer would use in a real project
- `tsx` kept only as a devDependency for rapid iteration during development; the submitted `start` script uses the compiled output

### Database (implemented backend)
- **SQLite** via `better-sqlite3` — zero setup, runs in-process, standard SQL dialect
- Remaining three stubs: PostgreSQL, Snowflake, SAP HANA — all throw `NotImplementedError`

**Why SQLite over others:** The assessment explicitly says "Good fallback if no HANA system is available. Zero setup." The interviewer can run with zero environment config. The SQL produced for SQLite is near-identical to standard SQL, so the prompt engineering discussion is fully valid.

### LLM Provider
- **No runtime HTTP call to an LLM in the core system.** The assessment is explicit (PDF §04 and §05): *"there is no runtime HTTP call to an LLM… the test double **is** the LLM layer."* Prompts are designed and validated **externally** in a chat tool (Claude.ai in the browser), and the validated SQL/summaries are copy-pasted into a test double that implements `ILlmProvider`. That class, `LlmTestDouble`, **is** the runtime LLM layer for the Facade and the CLI — deterministic, no network, no API key.
- **For the live walkthrough demo**: the chat tool itself (Claude.ai) is the "provider" — you type a prompt live and show the SQL it returns (see §10). This, plus `prompt_log.md`, is the evidence that the SQL was AI-designed, not hand-written.
- **Optional bonus only**: the agentic extension (§12) uses `@anthropic-ai/sdk` for its tool-calling types and, *if you choose to run it live*, a real Anthropic client. Only then are env credentials needed (`ANTHROPIC_API_KEY`, optional `ANTHROPIC_BASE_URL`), loaded via `dotenv`, never hardcoded. Nothing in the core system or the test suite requires a key.
- **No live `ClaudeLlmProvider` is written.** An earlier draft of this plan added one; it was removed to match the requirements exactly, since the test double is the designated LLM layer.

### Testing
- **Vitest** — native TypeScript support, no transformer needed, Jest-compatible API
- Test doubles for both database and LLM layers (Strategy pattern proves architecture)

---

## 2. Project Structure

```
ai-query-system/
├── src/
│   ├── interfaces/
│   │   ├── IDatabase.ts          # Database strategy contract
│   │   └── ILlmProvider.ts       # LLM strategy contract
│   ├── errors/
│   │   ├── DatabaseError.ts      # Equivalent of CX_STATIC_CHECK for DB
│   │   └── LlmError.ts           # Equivalent of CX_STATIC_CHECK for LLM
│   ├── database/
│   │   ├── SqliteDatabase.ts     # FULLY IMPLEMENTED
│   │   ├── PostgresDatabase.ts   # STUB — throws NotImplementedError
│   │   ├── SnowflakeDatabase.ts  # STUB — throws NotImplementedError
│   │   └── HanaDatabase.ts       # STUB — throws NotImplementedError
│   ├── llm/
│   │   └── LlmTestDouble.ts      # The runtime LLM layer — configurable test double (no HTTP)
│   ├── facade/
│   │   └── QueryOrchestrator.ts  # Single entry point, never throws
│   ├── agent/
│   │   └── AgenticOrchestrator.ts # BONUS: tool-calling loop
│   ├── seed/
│   │   └── setup.ts              # Idempotent DB creation + seeding
│   └── cli/
│       └── index.ts              # Interactive console entry point
├── tests/
│   ├── helpers/
│   │   └── DatabaseTestDouble.ts
│   ├── QueryOrchestrator.test.ts
│   └── AgenticOrchestrator.test.ts
├── prompt_log.md                 # Mandatory — >= 5 entries
├── README.md                     # Mandatory — all sections
├── vitest.config.ts              # Vitest configuration
├── tsconfig.json                 # Compilation only (src/ — excludes tests)
├── tsconfig.test.json            # Test type-checking (extends tsconfig.json, adds vitest types)
├── package.json
├── tsconfig.json
└── .env.example
```

---

## 2a. Code Quality Requirements (applies to all files)

Equivalent of PDF §3.3 for the alt-language submission. Every exported class and every public method must have a JSDoc block with **two perspectives**:

```typescript
/**
 * Developer: what this does technically and how to extend it.
 * Business: what business capability this enables for the analyst.
 */
```

Rule: if a class or public method has no JSDoc, the documentation criterion loses points. Apply to: all interfaces, error classes, strategy implementations, the Facade, the agentic orchestrator, and the CLI module.

---

## 3. Interface Contracts

### 3.1 `IDatabase` — Database Strategy

**File:** [src/interfaces/IDatabase.ts](src/interfaces/IDatabase.ts)

```typescript
/**
 * Contract for any database backend.
 * Developer: Implement this interface to plug a new data source
 *   into the system without touching orchestration code.
 * Business: Allows the application to query any database
 *   (HANA, SQLite, Postgres, Snowflake) interchangeably.
 */
export interface IDatabase {
  /**
   * Establish a connection to the data source.
   * @throws DatabaseError if connection fails
   */
  connect(): Promise<void>;

  /**
   * Execute a SQL string generated at runtime (e.g., from an LLM).
   * Returns rows as an array of objects with string values,
   * keyed by column name. String values are used because:
   *   - Column names are only known at runtime (dynamic SQL)
   *   - Avoids type coercion surprises in tabular display
   *   - Matches what the LLM summary layer expects
   * @param sql  The SQL string to execute (SELECT only)
   * @returns    Array of row objects: Array<Record<string, string>>
   * @throws DatabaseError with the exact DB error message on failure
   */
  execute(sql: string): Promise<QueryResult>;

  /**
   * Returns a SchemaDescription object listing all tables,
   * their columns, types, and foreign-key relationships.
   * This is passed to the LLM on every call so it has full context.
   */
  getSchema(): SchemaDescription;
}

export interface QueryResult {
  columns: string[];
  rows: Array<Record<string, string>>;
}

export interface SchemaDescription {
  dialect: string;           // e.g. "SQLite", "PostgreSQL", "SAP HANA"
  tables: TableSchema[];
}

export interface TableSchema {
  name: string;
  columns: ColumnSchema[];
  foreignKeys: ForeignKey[];
}

export interface ColumnSchema {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
}

export interface ForeignKey {
  column: string;
  referencedTable: string;
  referencedColumn: string;
}
```

**Design decisions recorded here:**
- Result rows are `Record<string, string>` (string values) rather than typed objects because column names are only known at runtime — there's no compile-time schema to type against.
- Parameters are NOT bound separately: the LLM generates a complete, self-contained SQL string. Parameterized binding would require the LLM to output a separate parameter list, which complicates prompt design significantly and doesn't improve safety for read-only SELECT queries.
- The exception carries both a `message` and an optional `originalError` so the caller can pass the exact DB error text to the LLM repair prompt.

---

### 3.2 `ILlmProvider` — LLM Strategy

**File:** [src/interfaces/ILlmProvider.ts](src/interfaces/ILlmProvider.ts)

```typescript
/**
 * Contract for any LLM provider.
 * Developer: Implement this interface to swap in a different model
 *   (OpenAI, Groq, SAP AI Core) without changing orchestration.
 * Business: Decouples AI capability from the query pipeline.
 */
export interface ILlmProvider {
  /**
   * Translate a plain-English question into an executable SQL string.
   * @param question  The natural-language question from the analyst
   * @param schema    The database schema (tables, columns, FK relationships)
   * @returns         A single SQL SELECT statement as a string
   * @throws LlmError on API failure, timeout, or malformed response
   */
  generateSql(question: string, schema: SchemaDescription): Promise<string>;

  /**
   * Repair a SQL statement that was rejected by the database.
   * @param brokenSql    The SQL that the database refused
   * @param dbError      The exact error message from the database
   * @param question     The original user question (preserves context)
   * @param schema       The database schema
   * @returns            A corrected SQL SELECT statement
   * @throws LlmError on API failure
   */
  fixSql(
    brokenSql: string,
    dbError: string,
    question: string,
    schema: SchemaDescription
  ): Promise<string>;

  /**
   * Summarize query result rows in plain English (2 sentences max).
   * @param rows      The result rows returned by the database
   * @param question  The original question for context
   * @returns         A plain-English business summary with no SQL in it
   * @throws LlmError on API failure
   */
  explainResult(
    rows: Array<Record<string, string>>,
    question: string
  ): Promise<string>;
}
```

**Design decisions recorded here:**
- Three separate methods (not one generic "ask LLM") because: each operation has a distinct prompt template, distinct inputs, and distinct output validation needs. A generic method would force the caller to manage prompt construction.
- `schema` is passed to `generateSql` and `fixSql` but not to `explainResult` because the explain step works on result data, not schema structure.
- `question` is threaded through every method to maintain context across pipeline steps.

---

## 4. Error Classes

### `DatabaseError`

**File:** [src/errors/DatabaseError.ts](src/errors/DatabaseError.ts)

```typescript
export class DatabaseError extends Error {
  readonly dbMessage: string;     // Exact message from the DB driver
  readonly sql?: string;          // SQL that caused the error (if known)

  constructor(message: string, dbMessage: string, sql?: string) {
    super(message);
    this.name = 'DatabaseError';
    this.dbMessage = dbMessage;
    this.sql = sql;
  }
}

export class NotImplementedError extends DatabaseError {
  constructor(backendName: string) {
    super(
      `Backend "${backendName}" is not implemented`,
      'NOT_IMPLEMENTED'
    );
    this.name = 'NotImplementedError';
  }
}
```

### `LlmError`

**File:** [src/errors/LlmError.ts](src/errors/LlmError.ts)

```typescript
export class LlmError extends Error {
  readonly statusCode?: number;   // HTTP status if from API call

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'LlmError';
    this.statusCode = statusCode;
  }
}
```

---

## 5. Database Implementations

### 5.1 SQLiteDatabase (FULL IMPLEMENTATION)

**File:** [src/database/SqliteDatabase.ts](src/database/SqliteDatabase.ts)

**Dependencies:** `better-sqlite3`, `@types/better-sqlite3`

**Behavior contract:**
- `connect()`: Calls `fs.mkdirSync('./data', { recursive: true })` first (idempotent), then opens the SQLite file at `./data/query_system.db`. Calling twice does not error. If opening fails, throws `DatabaseError`.
- `execute(sql)`: Runs the SQL using `better-sqlite3`'s synchronous `.prepare().all()`. Wraps any exception in `DatabaseError` with `dbMessage` set to the original error message and `sql` set to the input SQL. Returns columns derived from the first row's keys; empty result is valid (`{ columns: [], rows: [] }`).
- `getSchema()`: Returns a hardcoded `SchemaDescription` object matching the two Z-tables below. This is static because the schema doesn't change at runtime — the LLM always needs the same description.

**SQLite dialect notes for prompts:** SQLite uses `DATE('now', '-1 month')` for date arithmetic, not `ADD_MONTHS`. Document this in prompt_log.md.

---

### 5.2 Stubs (PostgresDatabase, SnowflakeDatabase, HanaDatabase)

Each stub:
- Implements `IDatabase`
- `connect()` → throws `NotImplementedError('PostgreSQL')` (or Snowflake, HANA)
- `execute()` → throws `NotImplementedError(...)`
- `getSchema()` → returns empty schema with just the dialect name

This satisfies: "The remaining three stubs must signal 'Not implemented' and exit cleanly."

---

## 6. Schema & Seed Data

### Tables

**`customers`** — master entity

| Column | Type | Constraints |
|---|---|---|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT |
| name | TEXT | NOT NULL |
| email | TEXT | NOT NULL UNIQUE |
| country | TEXT | NOT NULL |
| created_at | TEXT | NOT NULL (ISO date string) |

**`orders`** — transaction table (FK → customers)

| Column | Type | Constraints |
|---|---|---|
| id | INTEGER | PRIMARY KEY AUTOINCREMENT |
| customer_id | INTEGER | NOT NULL, FK → customers(id) |
| product | TEXT | NOT NULL |
| amount | REAL | NOT NULL |
| status | TEXT | NOT NULL ('pending', 'shipped', 'cancelled') |
| order_date | TEXT | NOT NULL (ISO date string) |

**Foreign key:** `orders.customer_id → customers.id` (INNER JOIN is meaningful)

### Seed Data

**`customers`** — 6 rows from 4 countries:

```
(1, 'Alice Müller',   'alice@example.com',   'Germany',  '2024-01-15')
(2, 'Bob Silva',      'bob@example.com',     'Brazil',   '2024-02-20')
(3, 'Carol Chen',     'carol@example.com',   'China',    '2024-03-10')
(4, 'David Okafor',   'david@example.com',   'Nigeria',  '2024-04-05')
(5, 'Eva Rossi',      'eva@example.com',     'Italy',    '2024-05-18')
(6, 'Frank Jones',    'frank@example.com',   'USA',      '2024-06-01')
```

**`orders`** — 12 rows with varied statuses and dates:

```
(1,  1, 'Laptop',     1200.00, 'shipped',   '2025-11-02')
(2,  1, 'Mouse',        25.00, 'shipped',   '2025-11-15')
(3,  1, 'Keyboard',     80.00, 'shipped',   '2025-11-20')
(4,  2, 'Monitor',     350.00, 'pending',   '2025-11-05')
(5,  2, 'Webcam',       60.00, 'cancelled', '2025-11-10')
(6,  3, 'Headphones',  150.00, 'shipped',   '2025-10-28')
(7,  3, 'USB Hub',      40.00, 'shipped',   '2025-11-01')
(8,  4, 'Desk Chair',  400.00, 'pending',   '2025-11-18')
(9,  5, 'Notebook',     15.00, 'shipped',   '2025-10-05')
(10, 5, 'Pen Set',       8.00, 'shipped',   '2025-10-12')
(11, 6, 'Tablet',      500.00, 'shipped',   '2025-11-22')
(12, 6, 'Phone Case',   20.00, 'cancelled', '2025-11-25')
```

**Key properties of this data:**
- Alice (customer 1) has 3 shipped orders in November — good for `> 2 orders` queries
- Bob (customer 2) has a cancelled order — WHERE status = 'shipped' excludes a row
- Frank (customer 6) has the most recent orders
- Low amount orders exist (< $30) — meaningful for `amount > X` queries

### Idempotent Setup

**File:** [src/seed/setup.ts](src/seed/setup.ts)

Uses `CREATE TABLE IF NOT EXISTS` and `INSERT OR IGNORE INTO` — running twice produces the same DB state. Exports a `setupDatabase(db: Database)` function callable from the CLI or tests.

---

## 7. LLM Implementations

### 7.1 No live provider (by design)

There is **no** `ClaudeLlmProvider` and no runtime call to an LLM. Per the assessment
(PDF §04/§05) the **test double below is the LLM layer** — it returns SQL and summaries
that were validated externally in a chat tool and recorded in `prompt_log.md`. The
`@anthropic-ai/sdk` dependency is retained **only** for the optional bonus agent (§12);
the full prompt templates (system + user) live in §10 and are what you paste into the
chat tool during design and the live demo.

---

### 7.2 LlmTestDouble (the runtime LLM layer)

**File:** [src/llm/LlmTestDouble.ts](src/llm/LlmTestDouble.ts)

This class satisfies `ILlmProvider` without making HTTP calls. It is configurable before each test.

```typescript
export class LlmTestDouble implements ILlmProvider {
  private generateSqlResponse: string | LlmError = '';
  private fixSqlResponse: string | LlmError = '';
  private explainResultResponse: string | LlmError = '';

  // Call counts — used in test assertions
  generateSqlCallCount = 0;
  fixSqlCallCount = 0;
  explainResultCallCount = 0;

  setGenerateSqlResponse(response: string | LlmError): void
  setFixSqlResponse(response: string | LlmError): void
  setExplainResultResponse(response: string | LlmError): void

  async generateSql(...): Promise<string>  // returns configured value or throws
  async fixSql(...): Promise<string>       // returns configured value or throws
  async explainResult(...): Promise<string> // returns configured value or throws
}
```

**Key design:** Accepts either a `string` (success) or an `LlmError` instance (failure path) as configured response. This lets tests cover the LLM failure path in the Facade.

---

## 8. Facade — QueryOrchestrator

**File:** [src/facade/QueryOrchestrator.ts](src/facade/QueryOrchestrator.ts)

This is the **core of the assessment**. It wires the two strategies together and must **never throw**.

### Constructor
```typescript
constructor(
  private readonly db: IDatabase,
  private readonly llm: ILlmProvider
)
```
Both strategies are injected at construction time. No factory logic inside.

### Return Type
```typescript
interface QueryResponse {
  rows: Array<Record<string, string>>;
  columns: string[];
  sqlExecuted: string;
  summary: string;
  error: string | null;    // null = success
}
```

### Public Method
```typescript
async query(question: string): Promise<QueryResponse>
```

**This method must never throw.** All exceptions are caught internally. The error field is the only way a failure is communicated to the caller.

### Internal Flow (required by assessment §06)

```
1. db.connect()
   └─ DatabaseError → set error field, return early

2. schema = db.getSchema()

3. sql = llm.generateSql(question, schema)
   └─ LlmError → set error field, return early

4. TRY: result = db.execute(sql)
   └─ DatabaseError (bad SQL) →
       4a. repairedSql = llm.fixSql(sql, dbError.dbMessage, question, schema)
           └─ LlmError → set error field, return early
       4b. TRY: result = db.execute(repairedSql)
           └─ DatabaseError → set error field, return early  ← DO NOT RETRY AGAIN
       sqlExecuted = repairedSql (if repair succeeded)

5. sqlExecuted = sql (if step 4 succeeded directly)

6. summary = llm.explainResult(result.rows, question)
   └─ LlmError → summary = 'Summary unavailable — an error occurred while generating
      the AI summary. This may be a temporary issue with the LLM provider.' (non-fatal)

7. Return { rows, columns, sqlExecuted, summary, error: null }
```

**Critical invariants:**
- Exactly **one** repair attempt maximum. No loop.
- `LlmError` and `DatabaseError` are caught **separately** — different failure semantics.
- The explain step failure is non-fatal — `summary` is set to a standard user-facing message rather than an empty string, so the caller always has something meaningful to display.
- `error` field is `null` on success, never an empty string.
- On failure, the `error` message must name the stage that failed. In particular,
  an LLM-stage failure (`generateSql`/`fixSql`) must contain the word "LLM" so it
  is recognizable regardless of the underlying `LlmError` message. Test 4 asserts
  `result.error` matches `/LLM|timeout/i`; this invariant is what makes that
  assertion robust rather than dependent on the exact `LlmError` text.

---

## 9. CLI Entry Point

**File:** [src/cli/index.ts](src/cli/index.ts)

**Dependencies:** `readline` (Node.js built-in)

### Startup flow

1. Display banner: "AI-Assisted Data Query System" (no env/dotenv needed — the CLI uses the test-double LLM layer and makes no network call).
3. Prompt: "Select database backend: [1] SQLite  [2] PostgreSQL  [3] Snowflake  [4] SAP HANA"
4. Instantiate selected backend:
   - 1 → `new SqliteDatabase()`
   - 2 → `new PostgresDatabase()` (stub)
   - 3 → `new SnowflakeDatabase()` (stub)
   - 4 → `new HanaDatabase()` (stub)
5. Stub detection — call `db.connect()` immediately. Catch `NotImplementedError` specifically: print `"Backend X is not implemented. Exiting cleanly."` (no stack trace) and call `process.exit(0)`. Do NOT let `NotImplementedError` propagate or display a stack trace.
6. Instantiate the LLM layer: `LlmTestDouble`, preloaded with the validated SQL/summary
   from `prompt_log.md` (the test double **is** the runtime LLM per §04/§05 — no live API
   call). Known limitation: a question outside the pre-validated set returns the canned
   SQL; the genuine NL→SQL capability is proven via `prompt_log.md` and the live chat demo.
7. Instantiate `QueryOrchestrator(db, llm)`
8. Enter question loop:
   ```
   Enter your question (or 'exit' to quit):
   > _
   ```
8. For each question:
   - Show "Thinking..."
   - Call `orchestrator.query(question)`
   - If `error` is set: display error message
   - Else: display SQL executed, tabular rows, AI summary

**Tabular display:** Minimal ASCII table using column widths derived from data. No external table library needed.

---

## 10. Prompt Engineering Plan

This section gives you the **exact prompts to paste into Claude.ai** for each required topic. Run each one, document the output (including failures), then iterate. The final accepted SQL must be copy-pasted verbatim into the test doubles.

---

### Entry 1 — Schema Representation

**Goal:** Find which schema format produces the cleanest SQL. Test two formats and pick the winner.

**Test format A — DDL (paste this into Claude.ai first):**
```
System: You are a SQL expert. Return ONLY a valid SQL SELECT statement with no markdown, no explanation, no code block fences. The database dialect is SQLite.

User:
Schema:
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  country TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  product TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL,  -- values: 'pending', 'shipped', 'cancelled'
  order_date TEXT NOT NULL
);

Question: Which customers placed more than 2 orders?
```

**Test format B — JSON (paste this second to compare):**
```
System: You are a SQL expert. Return ONLY a valid SQL SELECT statement with no markdown, no explanation, no code block fences. The database dialect is SQLite.

User:
Schema: {"tables":[{"name":"customers","columns":["id INTEGER PK","name TEXT","email TEXT","country TEXT","created_at TEXT"]},{"name":"orders","columns":["id INTEGER PK","customer_id INTEGER FK->customers.id","product TEXT","amount REAL","status TEXT (values: pending/shipped/cancelled)","order_date TEXT"]}]}

Question: Which customers placed more than 2 orders?
```

**What to look for:** Which format produces SQL that runs *and* returns only what was asked? Run the same question with both forms and keep the cleaner result. (In this project's actual run the compact JSON form won — the DDL form over-selected columns — which inverts the common "DDL always wins" assumption; document what you actually observe, in Entry #1 and Entry #2.) The chosen format becomes the schema representation you use in every prompt and record in `prompt_log.md`.

---

### Entry 2 — `generateSql` Happy Path

**Goal:** Confirm the final prompt template reliably produces clean SQL for a simple question.

**Paste this into Claude.ai:**
```
System: You are a SQL expert. Return ONLY a valid SQL SELECT statement with no markdown, no explanation, no code block fences. The database dialect is SQLite. Date arithmetic in SQLite uses DATE('now', '-1 month') syntax, not ADD_MONTHS or DATEADD. Status values are: 'pending', 'shipped', 'cancelled'.

User:
Schema:
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  country TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  product TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL,
  order_date TEXT NOT NULL
);

Question: Which customers placed more than 2 orders?
```

**Expected output:** Clean SQL starting with `SELECT`, no fences, no prose. If you get markdown fences, add "Do not wrap the SQL in code fences." to the system prompt and retry (document the failed attempt).

**This SQL goes into:** `LlmTestDouble.setGenerateSqlResponse()` in Test 1.

---

### Entry 3 — `generateSql` Edge Case

**Goal:** Find a question that breaks the prompt, then fix it.

**Paste the same system prompt as Entry 2, but with this question:**
```
Question: What is the total revenue per country for shipped orders in the last 30 days?
```

**Expected failure:** LLM uses `DATEADD`, `INTERVAL`, or `ADD_MONTHS` instead of SQLite's `DATE('now', '-30 days')`. Document this as a rejected entry.

**Fix:** verify that the system prompt hint "Date arithmetic in SQLite uses DATE('now', '-1 month') syntax" covers this case. If not, adjust the hint and retry. The final working SQL goes into the prompt log as the accepted entry.

---

### Entry 4 — `fixSql` Design

**Goal:** Get reliable SQL repair when given a broken query and a database error message.

**Paste this into Claude.ai:**
```
System: You are a SQL expert. The following SQL query failed. Fix it and return ONLY the corrected SQL SELECT statement with no markdown, no explanation, no code block fences.

User:
Database schema:
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  country TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  product TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL,
  order_date TEXT NOT NULL
);

Original question: Which customers placed more than 2 orders?

Broken SQL:
SELECT c.full_name, COUNT(o.id) AS order_count
FROM customers c
INNER JOIN orders o ON o.customer_id = c.id
GROUP BY c.id
HAVING COUNT(o.id) > 2

Database error message: no such column: c.full_name

Return only the corrected SQL.
```

**Expected output:** SQL replacing `c.full_name` with `c.name` and fixing the GROUP BY. Document the exact SQL returned. This goes into `LlmTestDouble.setGenerateSqlResponse()` (the broken SQL) and `LlmTestDouble.setFixSqlResponse()` (the repaired SQL) in Test 2.

---

### Entry 5 — `explainResult` Design

**Goal:** Get a plain 2-sentence business summary with no SQL, column names, or technical terms.

**Paste this into Claude.ai:**
```
System: You are a business analyst assistant. Write exactly 2 sentences summarizing the following query results for a non-technical business user. Do not include any SQL, column names, table names, or technical terms. Focus only on the business insight.

User:
Question asked: Which customers placed more than 2 orders?

Results:
| name         | order_count |
|--------------|-------------|
| Alice Muller | 3           |
```

**Common failures to document:**
- LLM writes "The query returned..." or "The SQL shows..." → rejected, add "Do not reference SQL or queries" to system prompt
- LLM includes column name `order_count` → rejected, add "Do not mention column names"
- LLM writes more than 2 sentences → rejected, reinforce "exactly 2 sentences"

**The final accepted summary goes into:** `LlmTestDouble.setExplainResultResponse()` in Tests 1 and 2.

---

### After all 5 entries: update test doubles

Go back to `QueryOrchestrator.test.ts` and replace the placeholder SQL strings with the **verbatim** SQL from your prompt log entries. The strings must match character-for-character — this is what the traceability check verifies.

---

## 11. Test Specifications

**File:** [tests/QueryOrchestrator.test.ts](tests/QueryOrchestrator.test.ts)

### Test 1: Happy Path

**Setup:**
```typescript
const db = new DatabaseTestDouble();
db.setExecuteResponse({ columns: ['name', 'order_count'], rows: [{ name: 'Alice Müller', order_count: '3' }] });

const llm = new LlmTestDouble();
llm.setGenerateSqlResponse(
  // SQL from prompt_log.md Entry #2:
  "SELECT c.name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2"
);
llm.setExplainResultResponse(
  // Summary from prompt_log.md Entry #5:
  "Alice Müller is the only customer who placed more than 2 orders, with a total of 3 orders placed. This suggests strong engagement from this individual customer."
);

const orchestrator = new QueryOrchestrator(db, llm);
const result = await orchestrator.query("Which customers placed more than 2 orders?");
```

**Assertions:**
- `result.error` is `null`
- `result.rows` has 1 row with `name === 'Alice Müller'`
- `result.sqlExecuted` equals the SQL from the test double
- `result.summary` is non-empty
- `llm.generateSqlCallCount === 1`
- `llm.fixSqlCallCount === 0`

---

### Test 2: Retry Path (broken SQL → repair → success)

**Setup:**
```typescript
const db = new DatabaseTestDouble();
db.setExecuteResponses([
  new DatabaseError('Query failed', 'no such column: c.full_name', brokenSql),  // first call fails
  { columns: ['name', 'order_count'], rows: [{ name: 'Alice Müller', order_count: '3' }] }  // second call succeeds
]);

const llm = new LlmTestDouble();
llm.setGenerateSqlResponse(
  // Broken SQL from prompt_log.md Entry #4:
  "SELECT c.full_name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id HAVING COUNT(o.id) > 2"
);
llm.setFixSqlResponse(
  // Repaired SQL from prompt_log.md Entry #4:
  "SELECT c.name, COUNT(o.id) AS order_count FROM customers c INNER JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2"
);
llm.setExplainResultResponse("Alice Müller is the only customer who placed more than 2 orders.");
```

**Assertions:**
- `result.error` is `null`
- `result.rows` has 1 row
- `result.sqlExecuted` equals the **repaired** SQL (not the broken one)
- `llm.generateSqlCallCount === 1`
- `llm.fixSqlCallCount === 1`
- `db.executeCallCount === 2`

---

### Test 3: Double Failure (both attempts fail)

**Setup:** DB throws on both execute calls; LLM returns different SQL each time.

**Assertions:**
- `result.error` is set (non-null, non-empty string)
- `result.rows` is empty
- `db.executeCallCount === 2` (not 3 — no third retry)

---

### Test 4: LLM Failure on generateSql

**Setup:** `llm.setGenerateSqlResponse(new LlmError('API timeout'))`

**Assertions:**
- `result.error` contains "LLM" or "timeout"
- `db.executeCallCount === 0` (DB never called)

---

### Test 5: Explain Step Failure is Non-Fatal

**Setup:** DB returns valid rows; `llm.setExplainResultResponse(new LlmError('API error'))`

**Assertions:**
- `result.error` is `null` (overall query succeeded)
- `result.rows` has data
- `result.summary` equals `'Summary unavailable — an error occurred while generating the AI summary. This may be a temporary issue with the LLM provider.'`

---

### Test 6: connect() Failure Returns Error (Never Throws)

**Setup:**
```typescript
const db = new DatabaseTestDouble();
db.setConnectResponse(new DatabaseError('Connection refused', 'ECONNREFUSED'));

const llm = new LlmTestDouble();
const orchestrator = new QueryOrchestrator(db, llm);
const result = await orchestrator.query("Any question");
```

**Assertions:**
- `result.error` is set (non-null)
- `result.rows` is empty
- `llm.generateSqlCallCount === 0` (LLM never called if DB can't connect)
- No exception propagates (the `await` resolves normally)

---

### DatabaseTestDouble

**File:** [tests/helpers/DatabaseTestDouble.ts](tests/helpers/DatabaseTestDouble.ts)

```typescript
export class DatabaseTestDouble implements IDatabase {
  private connectResponse: DatabaseError | null = null;   // null = success
  private responses: Array<QueryResult | DatabaseError> = [];
  executeCallCount = 0;
  connectCallCount = 0;

  setConnectResponse(error: DatabaseError): void         // configure connect() to throw
  setExecuteResponse(r: QueryResult | DatabaseError): void
  setExecuteResponses(r: Array<QueryResult | DatabaseError>): void

  async connect(): Promise<void>  // throws if connectResponse is set, no-op otherwise
  async execute(sql: string): Promise<QueryResult>  // pops from responses queue
  getSchema(): SchemaDescription  // returns minimal schema stub
}
```

---

## 12. Bonus Extension — Agentic Tool-Calling

**File:** [src/agent/AgenticOrchestrator.ts](src/agent/AgenticOrchestrator.ts)

**Weight:** +15% bonus. This recovers the ABAP/HANA points.

### Concept

Instead of the one-shot Facade, `AgenticOrchestrator` runs a loop:
1. Present the LLM with a tool registry (the database `execute` method is a registered tool)
2. The LLM can call the tool or return a final answer
3. If tool called → dispatch, append result to conversation, call LLM again
4. Loop until final answer or max turns reached

This mirrors how SAP Joule and GitHub Copilot Workspace function.

### Tool Registry Design

The PDF requires "each database class is registered as a callable tool" so the LLM can reason about which backend to invoke. Register **four tools** — one per database class:

```typescript
const tools: Tool[] = [
  {
    name: "sqlite_query",
    description: "Execute a SQL SELECT query against the SQLite database (this backend is fully implemented and working)",
    input_schema: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] }
  },
  {
    name: "postgres_query",
    description: "Execute a SQL SELECT query against PostgreSQL (not yet implemented)",
    input_schema: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] }
  },
  {
    name: "snowflake_query",
    description: "Execute a SQL SELECT query against Snowflake (not yet implemented)",
    input_schema: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] }
  },
  {
    name: "hana_query",
    description: "Execute a SQL SELECT query against SAP HANA (not yet implemented)",
    input_schema: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] }
  }
];
```

The dispatch function maps `tool_name → IDatabase instance`. When a stub tool is called, it returns a `tool_result` with the "not implemented" error message — the LLM then naturally chooses `sqlite_query` on the next turn. This is what distinguishes the agentic design from the Facade: **the LLM makes the routing decision**, not the code.

### Signal Detection
- LLM signals "call a tool": response has `stop_reason: "tool_use"` and content contains `tool_use` block
- LLM signals "final answer": response has `stop_reason: "end_turn"` and content is `text` only

### Max-Turn Guardrail
- `MAX_TURNS = 5` (configurable via constructor)
- If loop reaches max turns without a final answer: return an error response
- This prevents infinite loops on unanswerable questions

### Message Format

```typescript
interface AgentMessage {
  role: 'user' | 'assistant';
  content: string | MessageContent[];
}
```

Conversation history is maintained in-memory for the duration of one `run()` call.

### How It Interacts With Existing Strategy Interfaces

`AgenticOrchestrator` takes an `IDatabase` (same as the Facade), but calls `ILlmProvider` with a different method path — it uses the raw Anthropic client for multi-turn conversation with tool-calling, which the `ILlmProvider` interface does not expose directly. Solution: `AgenticOrchestrator` accepts the Anthropic client directly for this extended capability, while still using `IDatabase` for DB dispatch. This shows the architecture's extensibility — new capabilities don't break existing contracts.

### Return Type

```typescript
interface AgentResponse {
  answer: string;          // Final plain-English answer from LLM
  toolCallCount: number;   // How many SQL queries the agent ran
  sqlsExecuted: string[];  // All SQLs the agent ran (audit trail)
  error: string | null;
}
```

### Public Method

```typescript
async run(question: string): Promise<AgentResponse>
```

Never throws. Same contract as the Facade.

### Test for Agentic Extension

**File:** [tests/AgenticOrchestrator.test.ts](tests/AgenticOrchestrator.test.ts)

Since this uses the real Anthropic API for multi-turn, the test uses an `AgentTestDouble` that simulates the full tool-calling turn sequence deterministically. Tests:
1. Single tool call → final answer
2. Max-turn guardrail fires before final answer
3. Tool call returns error → LLM still produces final answer

---

## 13. README Structure

**File:** [README.md](README.md)

Must contain exactly these sections (matches assessment §9.1):

### 1. Project Title + Scenario Summary

One paragraph explaining what the system does (NL→SQL, analyst-facing, pluggable backends/LLMs).

### 2. Architecture Diagram (ASCII)

```
┌──────────────────────────────────────────────────────────┐
│                    CLI (index.ts)                         │
└──────────────────────┬───────────────────────────────────┘
                       │ question: string
                       ▼
┌──────────────────────────────────────────────────────────┐
│              QueryOrchestrator (Facade)                   │
│  - never throws                                           │
│  - owns retry logic                                       │
│  - returns QueryResponse { rows, sql, summary, error }   │
└───────────┬──────────────────────────┬────────────────────┘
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

✅ = implemented  🔧 = stub
```

### 3. Setup Instructions

```bash
npm install
cp .env.example .env
# edit .env: set ANTHROPIC_API_KEY=sk-ant-...
npm start
```

For tests (no API key needed — uses test doubles):
```bash
npm test
```

### 4. Design Decisions

- **Language:** TypeScript — OOP-capable, strong typing, excellent Anthropic SDK
- **Database:** SQLite — zero setup, standard SQL, runs in-process
- **LLM layer:** `LlmTestDouble` holding SQL/summaries validated externally in Claude.ai — the test double **is** the LLM layer (no runtime API call), per assessment §04/§05
- **Schema representation:** evaluated CREATE TABLE DDL vs. a compact JSON description (prompt_log.md Entries #1–#2). Both produced correct SQL; chose the JSON form for the one-shot pipeline because DDL over-selected columns the question did not ask for. DDL is kept in the bonus agent's prompt for self-documentation across tool-call turns.
- **Alt-language note:** ABAP/HANA not available; Agentic Extension attempted for bonus points

### 5. AI Collaboration Section

Answer all four questions verbatim as the PDF phrases them:
- Which chat tool(s) did you use to design and validate your prompts?
- Which prompt took the most iterations to get right, and why?
- Where did the LLM produce output you had to reject or heavily modify?
- **What would change in your prompt design if the database dialect changed from HANA to PostgreSQL?** (Use this exact framing — the interviewer asks it verbatim from §7.3)

### 6. Known Limitations

- Three database backends are stubs (by design)
- No query history / conversation memory between sessions
- LLM-generated SQL is SELECT-only by design; no DDL/DML safety enforced at code level

---

## 14. `prompt_log.md` Structure

**File:** [prompt_log.md](prompt_log.md)

### Iteration evidence rule (scored dimension)

Each required topic **must include at least one failed or modified iteration before the final accepted entry**. The evaluator scores "Iteration evidence" and "Honest reflection" as separate dimensions — a log that shows only final winning prompts scores zero on those. Document the prompt that failed, what it returned, why you rejected it, and what you changed.

Minimum structure per topic:
- Entry #N — first attempt → rejected/modified (why)
- Entry #N+1 — improved attempt → accepted (or further modified)

This means the minimum total entry count is higher than 5 in practice (each topic needs ≥1 failed + 1 accepted). Aim for ~8–10 entries.

### Entry format

Each entry follows this format exactly (fields match §7.1 of the PDF):

```markdown
---

## Entry #N

**#:** N
**Tool:** Claude.ai

**Topic:** [one of: schema-representation / generate-sql-happy / generate-sql-edge / fix-sql / explain-result]

**Prompt:**
\```
[Full system + user prompt pasted here]
\```

**AI Output:**
\```sql
[Exact SQL or text the LLM returned]
\```

**Your Action:** Accepted as-is / Modified / Rejected
**Reason:** [Why — be specific. For rejections: what was wrong. For modifications: what you changed.]

**Used in:** `LlmTestDouble.setGenerateSqlResponse()` in `QueryOrchestrator.test.ts` Test 1
(omit this field for rejected/modified entries that are not used in tests)
```

**Traceability rule (enforced):** Every SQL string in `LlmTestDouble` configuration calls must appear verbatim in an AI Output block here. If the interviewer cannot trace a SQL string back to a prompt log entry, it scores zero.

---

## 15. Package Configuration

### `vitest.config.ts`

Vitest needs no TypeScript transformer — it handles `.ts` files natively.

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    passWithNoTests: true,
  },
});
```

`globals: true` makes `describe`/`it`/`expect` available without imports (paired with `"types": ["vitest/globals"]` in `tsconfig.test.json`). `passWithNoTests: true` lets `vitest run` exit 0 before any tests exist (during scaffolding) instead of failing the build.

### `package.json`

```json
{
  "name": "ai-query-system",
  "version": "1.0.0",
  "scripts": {
    "build": "tsc",
    "start": "npm run build && node dist/cli/index.js",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "^0.30.0",
    "better-sqlite3": "^9.0.0",
    "dotenv": "^16.0.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.0",
    "@types/node": "^20.0.0",
    "tsx": "^4.0.0",
    "typescript": "^5.0.0",
    "vitest": "^2.0.0"
  }
}
```

**Note on `tsx`:** kept as a devDependency only for rapid development iteration (`npx tsx src/cli/index.ts`). The `start` script uses compiled output. Never use `tsx` in the submitted run command.

### `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "commonjs",
    "lib": ["ES2022"],
    "strict": true,
    "esModuleInterop": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src"]
}
```

### `tsconfig.test.json` — test type-checking only

Extends the base config, adds Vitest globals, includes `tests/`. Without this separate file, `tsc` fails because Vitest types are not available during compilation.

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "types": ["vitest/globals"],
    "rootDir": "."
  },
  "include": ["src", "tests"]
}
```

Note: Vitest does **not** type-check tests — it strips types with esbuild — and it has **no `tsconfig` option**. Test type-checking is a separate step: `tsc -p tsconfig.test.json --noEmit`. (Do not add a `tsconfig` key to `vitest.config.ts`; it is silently ignored.)

Pattern: `npm run build` compiles only `src/` via `tsconfig.json`. Test type-checking uses `tsconfig.test.json`. The two never conflict.

### `.env.example`

**Optional — only needed to run the bonus agent (§12) live.** The core system and the
entire test suite run with no key and no `.env`.

```
# Direct Anthropic key (sk-ant-...) OR the SAP Hyperspace proxy-issued key
ANTHROPIC_API_KEY=your-key-here
# Set when routing through a proxy (e.g. SAP Hyperspace). The SDK appends /v1/messages.
# ANTHROPIC_BASE_URL=http://localhost:6655/anthropic/
```

---

## 16. Implementation Order (2 Days)

> **Rule for the coding agent:** After each step, run the verification command listed. If it fails, fix it before moving to the next step — never skip forward on a broken state. After each successful verification, commit and push to `https://github.com/brunoHaefliger/AI_Assisted_Data_Query_System`.

---

### Day 1 — De-risk First, Then Architecture

---

**Step 0 — Environment verification**

```bash
# Build at the repo root — SPEC.md and src/ live side by side (no nested folder).
git init -b main
git remote add origin https://github.com/brunoHaefliger/AI_Assisted_Data_Query_System.git
npm init -y
npm install better-sqlite3 @anthropic-ai/sdk dotenv
npm install -D typescript vitest @types/node @types/better-sqlite3 tsx
```

Create `src/index.ts`:
```typescript
console.log('ok');
```

Create `tsconfig.json`, `tsconfig.test.json`, `vitest.config.ts` as specified in §15.

✅ **Verification — must pass before continuing:**
```bash
npx tsc --noEmit          # no errors
npm test                  # Vitest runs (0 tests is fine)
```

If either fails: fix the config. Do not proceed.

```bash
git add .
git commit -m "chore: project scaffold and config"
git push -u origin main
```

---

**Step 1 — Walking skeleton**

> The LLM half of this check validates the `@anthropic-ai/sdk` install and connectivity,
> which is only needed for the **optional bonus agent** (§12). If you are not running the
> agent live, the DB half alone is sufficient and the LLM half can be skipped.

Create `src/scratch.ts`:
```typescript
import Database from 'better-sqlite3';
import Anthropic from '@anthropic-ai/sdk';
import 'dotenv/config';

const db = new Database(':memory:');
db.exec(`CREATE TABLE test (id INTEGER PRIMARY KEY, name TEXT)`);
db.exec(`INSERT INTO test VALUES (1, 'Alice')`);
const rows = db.prepare('SELECT * FROM test').all();
console.log('DB works:', rows);

// This project is CommonJS, so top-level `await` is not allowed under tsx —
// wrap the async call in an IIFE (the same pattern the CLI entry point uses).
async function main() {
  const client = new Anthropic();
  const msg = await client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 50,
    messages: [{ role: 'user', content: 'Say "LLM works" and nothing else.' }]
  });
  console.log('LLM:', msg.content[0]);
}
void main();
```

✅ **Verification — must pass before continuing:**
```bash
npx tsx src/scratch.ts
# Must print: DB works: [ { id: 1, name: 'Alice' } ]
# Must print: LLM: { type: 'text', text: 'LLM works' }
```

If DB line fails: `better-sqlite3` install issue — reinstall or switch to `sqlite3`.
If LLM line fails: check `ANTHROPIC_API_KEY` and `ANTHROPIC_BASE_URL` in `.env`, and that the Hyperspace proxy is running.

Once passing, delete `src/scratch.ts`.

```bash
git add .
git commit -m "chore: validate SQLite and Anthropic API connectivity"
git push
```

---

**Step 2 — Interfaces + errors**

Write: `src/interfaces/IDatabase.ts`, `src/interfaces/ILlmProvider.ts`, `src/errors/DatabaseError.ts`, `src/errors/LlmError.ts` with full JSDoc on every exported item.

✅ **Verification — must pass before continuing:**
```bash
npx tsc --noEmit
# Zero errors. If any type errors appear, fix them now.
```

```bash
git add .
git commit -m "feat: define IDatabase and ILlmProvider strategy interfaces"
git push
```

---

**Step 3 — SQLite + seed + stubs**

Write: `src/database/SqliteDatabase.ts`, `src/seed/setup.ts`, `src/database/PostgresDatabase.ts` (stub), `src/database/SnowflakeDatabase.ts` (stub), `src/database/HanaDatabase.ts` (stub).

✅ **Verification — must pass before continuing:**
```bash
npx tsc --noEmit
# Zero errors.

# This project is CommonJS — top-level `await` fails under `tsx -e`.
# Put the check in a temp file wrapped in an async main(), run it, then delete it:
cat > verify-seed.ts <<'EOF'
import { SqliteDatabase } from './src/database/SqliteDatabase';
import { setupDatabase } from './src/seed/setup';
async function main() {
  const db = new SqliteDatabase();
  await db.connect();
  setupDatabase((db as any)['db']);
  const result = await db.execute('SELECT COUNT(*) as n FROM customers');
  console.log('Seed rows:', result.rows[0]);
}
void main();
EOF
npx tsx verify-seed.ts && rm verify-seed.ts
# Must print: Seed rows: { n: '6' }
```

If the seed count is wrong: check `INSERT OR IGNORE` in setup.ts.

```bash
git add .
git commit -m "feat: implement SqliteDatabase with seed data and three backend stubs"
git push
```

---

**Step 4 — Facade**

Write: `src/facade/QueryOrchestrator.ts` with the full retry logic from §8 (connect → generateSql → execute → fixSql on failure → execute → explainResult).

✅ **Verification — must pass before continuing:**
```bash
npx tsc --noEmit
# Zero errors. The Facade depends on IDatabase and ILlmProvider — if interfaces changed, fix here.
```

```bash
git add .
git commit -m "feat: implement QueryOrchestrator facade with SQL retry logic"
git push
```

---

**Step 5 — Test doubles + Entry 1 prompt engineering**

Write both test doubles and Tests 1–3: `src/llm/LlmTestDouble.ts`,
`tests/helpers/DatabaseTestDouble.ts`, `tests/QueryOrchestrator.test.ts`
(Tests 1–3 for now; Tests 4–6 are added in Step 6).

> **Why write `LlmTestDouble` now, not in Step 6?** The test file imports it, and
> the test typecheck (`tsc -p tsconfig.test.json`) runs *before* the tests do. A
> missing import is a **compile error** (`Cannot find module '../src/llm/LlmTestDouble'`),
> which stops the typecheck — you never reach a running-the-tests failure. So there
> is no useful "half-broken" intermediate here: writing both doubles up front keeps
> the step green and avoids a confusing compile error. (Earlier drafts told you to
> expect a runtime `LlmTestDouble is not defined`; that was wrong — the typecheck
> catches it first.)

Then go to Claude.ai and run the Entry 1 prompts from §10. Document both format attempts in `prompt_log.md`.

✅ **Verification — must pass before continuing:**
```bash
npx tsc -p tsconfig.test.json --noEmit
# Zero type errors in test files.

npm test
# Tests 1–3 must PASS (green). Tests 4–6 do not exist yet — that is fine.
```

```bash
git add .
git commit -m "test: add DatabaseTestDouble, LlmTestDouble, and Tests 1-3 (green)"
git push
```

---

### Day 2 — LLM Integration + Hardening

---

**Step 6 — all 6 tests green**

Complete `tests/QueryOrchestrator.test.ts` by adding Tests 4–6 (`LlmTestDouble`
was already written in Step 5).

✅ **Verification — must pass before continuing:**
```bash
npm test
# All 6 tests must pass. Zero failures, zero skips.
# If any test fails: fix it before continuing.
```

```bash
git add .
git commit -m "test: all 6 QueryOrchestrator tests passing with test doubles"
git push
```

---

**Step 7 — (intentionally none) No live LLM provider**

The assessment (§04/§05) designates the LLM **test double** as the runtime LLM layer and
states there is no runtime HTTP call to an LLM. `LlmTestDouble` (written in Step 5)
therefore already completes the LLM layer — no `ClaudeLlmProvider` is written.

> An earlier draft of this plan added a live `ClaudeLlmProvider`; it was built and then
> removed to match the requirements exactly. The `@anthropic-ai/sdk` dependency is kept
> only for the optional bonus agent (Step 9). Nothing in the core or the tests needs an
> API key.

✅ **Verification:**
```bash
npx tsc --noEmit          # zero errors
npm test                  # all 6 tests still green
```

---

**Step 8 — Prompt engineering entries 2–5**

Go to Claude.ai. Run the prompts for Entries 2–5 from §10. For each topic, document at least one failed attempt and the final accepted version. Update `LlmTestDouble` configuration in the tests with the verbatim SQL from the log.

✅ **Verification — must pass before continuing:**
```bash
npm test
# All 6 tests still green after updating test double SQL strings.
# If a test fails: the verbatim SQL doesn't match — copy-paste again from prompt_log.md.

grep -c "## Entry #" prompt_log.md
# Must print 8 or higher (5 topics × at least 1 failed + 1 accepted = ≥10 ideally).
```

```bash
git add .
git commit -m "docs: prompt_log.md with all 5 required topics and iteration evidence"
git push
```

---

**Step 9 — AgenticOrchestrator**

Write: `src/agent/AgenticOrchestrator.ts` with the 4-tool registry and max-turn guardrail. Write: `tests/AgenticOrchestrator.test.ts`.

✅ **Verification — must pass before continuing:**
```bash
npm test
# All tests (QueryOrchestrator × 6 + AgenticOrchestrator × 3) must pass.
```

```bash
git add .
git commit -m "feat: AgenticOrchestrator with tool-calling loop and max-turn guardrail"
git push
```

---

**Step 10 — CLI**

Write: `src/cli/index.ts` — banner, backend selection, stub detection via `NotImplementedError`, question loop, ASCII table display.

✅ **Verification — must pass before continuing:**
```bash
npm start
# Must compile with zero errors, then launch the CLI.
# Select backend [2] PostgreSQL — must print "not implemented" and exit cleanly.
# Select backend [1] SQLite — must reach the question prompt.
# Type: Which customers placed more than 2 orders?
# Must display SQL, rows, and AI summary without crashing.
```

The CLI wires `QueryOrchestrator` with a `LlmTestDouble` preloaded from `prompt_log.md`
(no network, no key). If the query returns wrong rows: check seed data with the temp-file
verifier from Step 3, and confirm the test double is loaded with the validated SQL.

```bash
git add .
git commit -m "feat: interactive CLI with backend selection and tabular display"
git push
```

---

**Step 11 — README + final submission check**

Write: `README.md` with all sections from §13.

✅ **Verification — full submission checklist from §17:**
```bash
npm test               # all tests green
npm start              # compiles and launches
```

Walk through §17 checklist line by line. Every item must be ticked before pushing.

```bash
git add .
git commit -m "docs: README with architecture diagram, setup instructions, AI collaboration section"
git push
```

**Final state:** every step committed, every commit pushed to `https://github.com/brunoHaefliger/AI_Assisted_Data_Query_System`. The repo is the submission.

## 17. Submission Checklist

- [ ] `npm install && npm start` works from a clean clone with no extra setup (`npm start` compiles then runs)
- [ ] `npm test` — all 6 tests pass without network connection
- [ ] `prompt_log.md` at repo root with ≥5 entries covering all 5 required topics — **each topic has at least one failed/modified iteration documented**
- [ ] Every SQL string in test double config is traceable to a prompt_log entry verbatim
- [ ] README has: title, scenario, ASCII diagram, setup commands, design decisions, AI collaboration section (all 4 questions answered using PDF wording), known limitations
- [ ] No hardcoded API keys anywhere (the core system needs none; the optional bonus agent reads `process.env.ANTHROPIC_API_KEY` only if run live)
- [ ] Every exported class and public method has JSDoc with developer + business perspective
- [ ] 3 stubs: selecting them exits with "not implemented" message, no stack trace, `process.exit(0)`
- [ ] `QueryOrchestrator.query()` never throws — verified in Test 4, Test 5, Test 6
- [ ] Retry path: exactly one repair attempt, no infinite loop — verified in Test 2 and Test 3
- [ ] `AgenticOrchestrator` registers 4 tools (one per DB class) and has max-turn guardrail
- [ ] **Run `npm test` live during walkthrough call** — both happy-path and retry tests pass on screen
- [ ] GitHub repository link or ZIP ready for submission
