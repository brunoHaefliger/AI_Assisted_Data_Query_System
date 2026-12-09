import type { IDatabase, QueryResult } from '../interfaces/IDatabase';
import type { ILlmProvider } from '../interfaces/ILlmProvider';
import { DatabaseError } from '../errors/DatabaseError';
import { LlmError } from '../errors/LlmError';

/**
 * The single, structured outcome of a {@link QueryOrchestrator.query} call.
 *
 * Developer: Returned on both success and failure — `error` is the only channel
 *   that signals failure, because `query()` never throws. On success `error` is
 *   `null` (never an empty string); on failure the data fields are empty and
 *   `error` holds a human-readable message.
 * Business: A self-contained answer object the UI can render directly: the data
 *   rows, the SQL that produced them, a plain-English summary, and an error slot.
 */
export interface QueryResponse {
  /** Result rows; empty on any failure. */
  rows: Array<Record<string, string>>;
  /** Column headers for the rows; empty on any failure. */
  columns: string[];
  /** The SQL actually run against the database (the repaired SQL if a repair succeeded). */
  sqlExecuted: string;
  /** Plain-English summary of the rows, or a standard fallback if the AI summary step failed. */
  summary: string;
  /** `null` on success; a human-readable message on failure. */
  error: string | null;
}

/** Shown to the analyst when the (non-fatal) AI summary step fails. */
const SUMMARY_UNAVAILABLE =
  'Summary unavailable — an error occurred while generating the AI summary. ' +
  'This may be a temporary issue with the LLM provider.';

/**
 * Facade that wires the database and LLM strategies into one natural-language
 * query pipeline.
 *
 * Developer: Holds the single orchestration method {@link QueryOrchestrator.query}.
 *   It owns the one-shot SQL repair logic and catches {@link DatabaseError} and
 *   {@link LlmError} separately because they have different recovery semantics.
 *   The two strategies are injected at construction — the Facade contains no
 *   factory logic and depends only on the {@link IDatabase} and
 *   {@link ILlmProvider} contracts, so any backend or model can be swapped in.
 * Business: The single front door for the whole system. An analyst asks a
 *   question; this class guarantees a clean, structured answer back every time —
 *   it never crashes the caller, even when the database or AI misbehaves.
 */
export class QueryOrchestrator {
  /**
   * @param db The database strategy (SQLite, Postgres stub, test double, …).
   * @param llm The LLM strategy — any {@link ILlmProvider} (this project wires
   *   the {@link LlmTestDouble}, the designated LLM layer per §04/§05).
   */
  constructor(
    private readonly db: IDatabase,
    private readonly llm: ILlmProvider,
  ) {}

  /**
   * Answer a natural-language question end-to-end: connect, generate SQL, run
   * it (repairing once if the database rejects it), then summarise the rows.
   *
   * Developer: **Never throws.** Every failure path is caught internally and
   *   surfaced through {@link QueryResponse.error}. The pipeline is:
   *   connect → getSchema → generateSql → execute → (on DB error) fixSql →
   *   execute → explainResult. At most **one** repair attempt is made — there is
   *   no retry loop. A failure in the final summarise step is non-fatal: the
   *   query is still considered successful and a standard message is returned.
   * Business: Does everything needed to turn one English question into a
   *   trustworthy answer, including automatically fixing its own first-draft
   *   query if the database complains.
   *
   * @param question The analyst's natural-language question.
   * @returns A {@link QueryResponse}; `error` is `null` only on success.
   */
  async query(question: string): Promise<QueryResponse> {
    // Step 1 — connect. A connection failure ends the pipeline immediately.
    try {
      await this.db.connect();
    } catch (err) {
      return this.failure(this.describeError(err, 'Database connection failed'));
    }

    // Step 2 — fetch the static schema (synchronous, cannot fail by contract).
    const schema = this.db.getSchema();

    // Step 3 — generate SQL from the question. An LLM failure ends the pipeline.
    let sql: string;
    try {
      sql = await this.llm.generateSql(question, schema);
    } catch (err) {
      return this.failure(this.describeError(err, 'LLM failed to generate SQL'));
    }

    // Step 4 — execute. On a DB error, attempt exactly one LLM-driven repair.
    let result: QueryResult;
    let sqlExecuted: string;
    try {
      result = await this.db.execute(sql);
      sqlExecuted = sql; // Step 5 — direct success.
    } catch (firstErr) {
      if (!(firstErr instanceof DatabaseError)) {
        // Non-DB error from execute() is unexpected; surface it, do not retry.
        return this.failure(this.describeError(firstErr, 'Database execution failed'));
      }

      // Step 4a — ask the LLM to repair the SQL using the exact DB error text.
      let repairedSql: string;
      try {
        repairedSql = await this.llm.fixSql(
          sql,
          firstErr.dbMessage,
          question,
          schema,
        );
      } catch (err) {
        return this.failure(this.describeError(err, 'LLM failed to repair SQL'));
      }

      // Step 4b — execute the repaired SQL. This is the LAST attempt: no retry.
      try {
        result = await this.db.execute(repairedSql);
        sqlExecuted = repairedSql;
      } catch (secondErr) {
        return this.failure(
          this.describeError(secondErr, 'Repaired SQL also failed to execute'),
        );
      }
    }

    // Step 6 — summarise the rows. A failure here is non-fatal.
    let summary: string;
    try {
      summary = await this.llm.explainResult(result.rows, question);
    } catch {
      summary = SUMMARY_UNAVAILABLE;
    }

    // Step 7 — success.
    return {
      rows: result.rows,
      columns: result.columns,
      sqlExecuted,
      summary,
      error: null,
    };
  }

  /**
   * Build a failed {@link QueryResponse} with empty data fields.
   *
   * Developer: Centralises the "early return" shape so every failure path is
   *   identical except for the message.
   * Business: Guarantees the caller always receives a well-formed answer object.
   */
  private failure(error: string): QueryResponse {
    return { rows: [], columns: [], sqlExecuted: '', summary: '', error };
  }

  /**
   * Derive a human-readable error string from an unknown thrown value.
   *
   * Developer: Prefixes a stage-specific label so the caller can tell which step
   *   failed, and appends the underlying message. Keeps the word "LLM" in LLM
   *   failures and the driver text in DB failures for diagnosability.
   * Business: Produces a message the analyst can understand or forward to support.
   */
  private describeError(err: unknown, label: string): string {
    if (err instanceof LlmError || err instanceof DatabaseError) {
      return `${label}: ${err.message}`;
    }
    if (err instanceof Error) {
      return `${label}: ${err.message}`;
    }
    return `${label}: ${String(err)}`;
  }
}
