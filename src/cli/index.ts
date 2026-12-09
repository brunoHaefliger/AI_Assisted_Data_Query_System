import * as readline from 'node:readline';
import type Database from 'better-sqlite3';
import type { IDatabase } from '../interfaces/IDatabase';
import type { QueryResponse } from '../facade/QueryOrchestrator';
import { QueryOrchestrator } from '../facade/QueryOrchestrator';
import { LlmTestDouble } from '../llm/LlmTestDouble';
import { SqliteDatabase } from '../database/SqliteDatabase';
import { PostgresDatabase } from '../database/PostgresDatabase';
import { SnowflakeDatabase } from '../database/SnowflakeDatabase';
import { HanaDatabase } from '../database/HanaDatabase';
import { setupDatabase } from '../seed/setup';
import { NotImplementedError } from '../errors/DatabaseError';

/**
 * Interactive console entry point for the AI-Assisted Data Query System.
 *
 * Developer: A thin presentation layer over {@link QueryOrchestrator}. It picks a
 *   backend, wires the orchestrator to the {@link LlmTestDouble} LLM layer
 *   (preloaded with the SQL/summary validated in `prompt_log.md` — no network, no
 *   API key, per assessment §04/§05), then runs a read-eval-print loop. All query
 *   failures are reported through {@link QueryResponse.error}; the CLI itself only
 *   handles input/output and the stub-backend exit path.
 * Business: The screen an analyst actually uses — choose a data source, ask a
 *   question in English, and read back the SQL, a results table, and a plain
 *   summary.
 */

// ── Validated LLM responses (verbatim from prompt_log.md) ────────────────────
// The test double IS the runtime LLM layer (§04/§05). These strings are the
// AI-designed outputs, copy-pasted character-for-character from prompt_log.md so
// they remain traceable.

/** Happy-path SQL — prompt_log.md Entry #1 / #3. */
const VALIDATED_SQL =
  'SELECT c.id, c.name, COUNT(o.id) AS order_count FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name HAVING COUNT(o.id) > 2 ORDER BY order_count DESC';

/** Repair fallback SQL — prompt_log.md Entry #5 (SQLite dialect). */
const VALIDATED_REPAIR =
  "SELECT c.country, SUM(o.amount) AS total_revenue FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.status = 'shipped' AND o.order_date >= date('now', '-30 days') GROUP BY c.country ORDER BY total_revenue DESC";

/** Business summary — prompt_log.md Entry #7. */
const VALIDATED_SUMMARY =
  'Only one customer, Alice Müller, has placed more than two orders, with a total of three. This suggests she is currently the most repeat-engaged buyer among your customers.';

/** A selectable backend: its display label and a factory for its {@link IDatabase}. */
interface BackendChoice {
  label: string;
  create: () => IDatabase;
}

/** Menu of backends, keyed by the number the analyst types. */
const BACKENDS: Record<string, BackendChoice> = {
  '1': { label: 'SQLite', create: () => new SqliteDatabase() },
  '2': { label: 'PostgreSQL', create: () => new PostgresDatabase() },
  '3': { label: 'Snowflake', create: () => new SnowflakeDatabase() },
  '4': { label: 'SAP HANA', create: () => new HanaDatabase() },
};

/**
 * Run the interactive CLI: banner → backend selection → stub check → query loop.
 *
 * Developer: Never throws to the top level under normal use — stub selection
 *   exits via `process.exit(0)` with no stack trace, and every per-question
 *   failure is surfaced through {@link QueryResponse.error}. Only an unexpected
 *   connection failure (not a stub) exits non-zero.
 * Business: Starts the analyst's session and keeps it running until they quit.
 */
export async function main(): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  // Robust input: a persistent 'line' listener feeds a queue, so lines that
  // arrive while we are busy (e.g. seeding the DB after backend selection) are
  // buffered rather than dropped. This makes the CLI behave identically whether
  // the analyst types interactively or input is piped in all at once. `ask`
  // returns null at end-of-input (EOF / Ctrl-D), which the loops treat as quit.
  const EOF = Symbol('eof');
  const lineQueue: string[] = [];
  const waiters: Array<(line: string | typeof EOF) => void> = [];
  let closed = false;

  rl.on('line', (line) => {
    const waiter = waiters.shift();
    if (waiter) {
      waiter(line);
    } else {
      lineQueue.push(line);
    }
  });
  rl.on('close', () => {
    closed = true;
    while (waiters.length > 0) {
      waiters.shift()!(EOF);
    }
  });

  const ask = (prompt: string): Promise<string | null> => {
    process.stdout.write(prompt);
    const buffered = lineQueue.shift();
    if (buffered !== undefined) {
      return Promise.resolve(buffered);
    }
    if (closed) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) =>
      waiters.push((value) => resolve(value === EOF ? null : value)),
    );
  };

  banner();

  // ── Backend selection ──────────────────────────────────────────────────────
  let choice: BackendChoice | undefined;
  while (!choice) {
    const answer = await ask(
      'Select database backend: [1] SQLite  [2] PostgreSQL  [3] Snowflake  [4] SAP HANA\n> ',
    );
    if (answer === null) {
      rl.close();
      return;
    }
    choice = BACKENDS[answer.trim()];
    if (!choice) {
      console.log('Please enter 1, 2, 3, or 4.\n');
    }
  }

  const db = choice.create();

  // ── Stub detection ──────────────────────────────────────────────────────────
  // Connect immediately. A stub backend throws NotImplementedError — catch that
  // specific type and exit cleanly (no stack trace), per §09 step 5.
  try {
    await db.connect();
  } catch (err) {
    if (err instanceof NotImplementedError) {
      console.log(`\nBackend ${choice.label} is not implemented. Exiting cleanly.`);
      rl.close();
      process.exit(0);
    }
    console.error(
      `\nCould not connect to ${choice.label}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    rl.close();
    process.exit(1);
  }

  // SQLite is the implemented backend — seed it idempotently so questions have
  // data to answer. The handle is reached through the deliberately-named `db`
  // field (see SqliteDatabase JSDoc).
  if (db instanceof SqliteDatabase) {
    const handle = (db as unknown as { db: Database.Database }).db;
    setupDatabase(handle);
  }

  console.log(`\nConnected to ${choice.label}. Ready.\n`);

  // ── LLM layer + Facade ───────────────────────────────────────────────────────
  // The test double is the runtime LLM layer (§04/§05): preloaded with the
  // responses validated in prompt_log.md. No network call, no API key.
  const llm = new LlmTestDouble();
  llm.setGenerateSqlResponse(VALIDATED_SQL);
  llm.setFixSqlResponse(VALIDATED_REPAIR);
  llm.setExplainResultResponse(VALIDATED_SUMMARY);

  const orchestrator = new QueryOrchestrator(db, llm);

  // ── Question loop ─────────────────────────────────────────────────────────────
  for (;;) {
    const question = await ask("Enter your question (or 'exit' to quit):\n> ");
    if (question === null) {
      break;
    }
    const trimmed = question.trim();

    if (trimmed.toLowerCase() === 'exit') {
      break;
    }
    if (trimmed === '') {
      continue;
    }

    console.log('\nThinking...');
    const result = await orchestrator.query(trimmed);
    render(result);
    console.log('');
  }

  console.log('\nGoodbye.');
  rl.close();
}

/** Print the startup banner. */
function banner(): void {
  console.log('══════════════════════════════════════════════════');
  console.log('        AI-Assisted Data Query System');
  console.log('══════════════════════════════════════════════════');
  console.log(
    'Natural-language questions → SQL → results, with an AI summary.\n' +
      'The LLM layer is a deterministic test double preloaded with SQL\n' +
      'validated in prompt_log.md — no network and no API key required.\n',
  );
}

/**
 * Render a {@link QueryResponse} to the console.
 *
 * Developer: On failure prints only the error message. On success prints the SQL
 *   actually executed, an ASCII table of the rows, and the plain-English summary.
 * Business: Turns the structured answer into something readable at a glance.
 */
function render(result: QueryResponse): void {
  if (result.error) {
    console.log(`\nError: ${result.error}`);
    return;
  }

  console.log('\nSQL executed:');
  console.log(`  ${result.sqlExecuted}`);

  console.log('\nResults:');
  printTable(result.columns, result.rows);

  console.log('\nSummary:');
  console.log(`  ${result.summary}`);
}

/**
 * Print rows as a minimal ASCII table sized to the data.
 *
 * Developer: Column widths are the max of the header and every cell in that
 *   column. An empty result (no columns/rows) prints a placeholder line. No
 *   external table library is used.
 * Business: Presents results in an aligned, readable grid.
 */
function printTable(columns: string[], rows: Array<Record<string, string>>): void {
  if (columns.length === 0 || rows.length === 0) {
    console.log('  (no rows)');
    return;
  }

  const widths = columns.map((col) =>
    Math.max(col.length, ...rows.map((row) => (row[col] ?? '').length)),
  );

  const separator =
    '+' + widths.map((w) => '-'.repeat(w + 2)).join('+') + '+';
  const formatRow = (cells: string[]): string =>
    '| ' + cells.map((cell, i) => cell.padEnd(widths[i])).join(' | ') + ' |';

  console.log(separator);
  console.log(formatRow(columns));
  console.log(separator);
  for (const row of rows) {
    console.log(formatRow(columns.map((col) => row[col] ?? '')));
  }
  console.log(separator);
}

// CommonJS: no top-level await — kick off the async entry point in an IIFE-style
// call and fail loudly on any unexpected error.
void main().catch((err) => {
  console.error('Fatal error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
