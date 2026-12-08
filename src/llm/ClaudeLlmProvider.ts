import Anthropic from '@anthropic-ai/sdk';
import type { ILlmProvider } from '../interfaces/ILlmProvider';
import type { SchemaDescription } from '../interfaces/IDatabase';
import { LlmError } from '../errors/LlmError';

/**
 * Model id used for every call. Kept as a single constant so swapping models
 * (e.g. when the Hyperspace proxy's catalog changes) is a one-line edit. The
 * value below is verified working through the SAP Hyperspace LLM proxy.
 */
const MODEL = 'claude-haiku-4-5';

/** Upper bound on output tokens per call — SQL and 2-sentence summaries are small. */
const MAX_TOKENS = 1024;

/** Most result rows we ever paste into the explain prompt, to cap token usage. */
const MAX_EXPLAIN_ROWS = 20;

/**
 * Live {@link ILlmProvider} backed by Anthropic's Claude API.
 *
 * Developer: Wraps the `@anthropic-ai/sdk` client behind the three-method
 *   {@link ILlmProvider} contract. The client is constructed with no arguments
 *   so it reads `ANTHROPIC_API_KEY` and (optionally) `ANTHROPIC_BASE_URL` from
 *   the environment — the same code therefore works against both the public
 *   Anthropic API and the SAP Hyperspace proxy with no changes. The schema is
 *   serialised to CREATE TABLE DDL (the format models are most reliably trained
 *   on) and dialect-specific hints are injected per {@link SchemaDescription.dialect}.
 *   Every SDK failure is normalised to {@link LlmError} so the orchestrator sees
 *   one error type regardless of transport details.
 * Business: The production AI brain of the system — it turns the analyst's
 *   English into SQL, repairs queries the database rejects, and explains results
 *   in plain language, all through a swappable vendor boundary.
 */
export class ClaudeLlmProvider implements ILlmProvider {
  /** The Anthropic SDK client; reads credentials and base URL from the environment. */
  private readonly client: Anthropic;

  /**
   * @param client Optional pre-built client (used by tests). When omitted, a
   *   default `new Anthropic()` is created, reading `ANTHROPIC_API_KEY` and
   *   `ANTHROPIC_BASE_URL` from `process.env`.
   */
  constructor(client?: Anthropic) {
    this.client = client ?? new Anthropic();
  }

  /**
   * Translate a plain-English question into a single SQL SELECT statement.
   *
   * Developer: Sends the DDL-rendered schema plus the question, strips any
   *   markdown fences from the reply, and asserts the result begins with SELECT.
   *   Throws {@link LlmError} on API failure or if the cleaned reply is not a
   *   SELECT — this is what lets the orchestrator treat a malformed model reply
   *   the same as a transport failure.
   * Business: The "ask in English, get a query" step.
   *
   * @param question The analyst's natural-language question.
   * @param schema The database schema, serialised into the prompt as DDL.
   * @returns A single SQL SELECT statement.
   * @throws LlmError on API failure or non-SELECT output.
   */
  async generateSql(question: string, schema: SchemaDescription): Promise<string> {
    const system =
      'You are a SQL expert. Output ONLY a valid SQL SELECT statement with no ' +
      'markdown, no explanation, and no code block fences. ' +
      `The database dialect is ${schema.dialect}.` +
      this.dialectHint(schema.dialect);

    const user =
      `Schema:\n${this.renderSchema(schema)}\n\n` +
      `Question: ${question}`;

    const raw = await this.complete(system, user);
    return this.assertSelect(this.cleanSql(raw));
  }

  /**
   * Repair a SQL statement the database rejected.
   *
   * Developer: Supplies the broken SQL, the exact driver error, the original
   *   question and the schema so the model has full context, then applies the
   *   same clean-and-validate pass as {@link ClaudeLlmProvider.generateSql}.
   * Business: The self-correction step — the system fixes its own first draft
   *   instead of surfacing a raw database error to the analyst.
   *
   * @param brokenSql The SQL the database refused.
   * @param dbError The exact error message from the database.
   * @param question The original user question (preserves context).
   * @param schema The database schema.
   * @returns A corrected SQL SELECT statement.
   * @throws LlmError on API failure or non-SELECT output.
   */
  async fixSql(
    brokenSql: string,
    dbError: string,
    question: string,
    schema: SchemaDescription,
  ): Promise<string> {
    const system =
      'You are a SQL expert. The following SQL query failed. Fix it and return ' +
      'ONLY the corrected SQL SELECT statement with no markdown, no explanation, ' +
      'and no code block fences. ' +
      `The database dialect is ${schema.dialect}.` +
      this.dialectHint(schema.dialect);

    const user =
      `Database schema:\n${this.renderSchema(schema)}\n\n` +
      `Original question: ${question}\n\n` +
      `Broken SQL:\n${brokenSql}\n\n` +
      `Database error message: ${dbError}\n\n` +
      'Return only the corrected SQL.';

    const raw = await this.complete(system, user);
    return this.assertSelect(this.cleanSql(raw));
  }

  /**
   * Summarise result rows in exactly two plain-English sentences.
   *
   * Developer: Formats up to {@link MAX_EXPLAIN_ROWS} rows as a markdown table
   *   and asks for a non-technical summary. No structural validation is applied —
   *   any non-empty string is acceptable, matching the contract — but an API
   *   failure is still surfaced as {@link LlmError} so the Facade can fall back
   *   to its standard "summary unavailable" message.
   * Business: Turns a grid of numbers into a sentence a stakeholder can act on.
   *
   * @param rows The result rows returned by the database.
   * @param question The original question, for context.
   * @returns A plain-English business summary containing no SQL.
   * @throws LlmError on API failure.
   */
  async explainResult(
    rows: Array<Record<string, string>>,
    question: string,
  ): Promise<string> {
    const system =
      'You are a business analyst assistant. Write exactly 2 sentences ' +
      'summarizing the following query results for a non-technical business ' +
      'user. Do not include any SQL, column names, table names, or technical ' +
      'terms. Focus only on the business insight.';

    const user =
      `Question asked: ${question}\n\n` +
      `Results:\n${this.renderRows(rows)}`;

    return this.complete(system, user);
  }

  /**
   * Issue a single-turn message and return the concatenated text reply.
   *
   * Developer: The one place the SDK is actually called. Normalises every
   *   failure to {@link LlmError}: an {@link Anthropic.APIError} contributes its
   *   HTTP status, any other throw becomes a message-only {@link LlmError}. An
   *   empty/non-text reply is treated as a malformed response.
   */
  private async complete(system: string, user: string): Promise<string> {
    try {
      const message = await this.client.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system,
        messages: [{ role: 'user', content: user }],
      });

      const text = message.content
        .filter((block): block is Anthropic.TextBlock => block.type === 'text')
        .map((block) => block.text)
        .join('')
        .trim();

      if (text.length === 0) {
        throw new LlmError('LLM returned an empty response');
      }
      return text;
    } catch (err) {
      throw this.toLlmError(err);
    }
  }

  /**
   * Render a {@link SchemaDescription} as CREATE TABLE DDL.
   *
   * Developer: Produces generic, dialect-neutral DDL from the structured schema —
   *   NOT NULL for non-nullable columns, inline PRIMARY KEY, and REFERENCES for
   *   foreign keys. DDL is used because models are most reliably trained on it
   *   (see README design decisions). Works for any backend's schema shape.
   */
  private renderSchema(schema: SchemaDescription): string {
    return schema.tables
      .map((table) => {
        const columnLines = table.columns.map((column) => {
          const parts = [`  ${column.name}`, column.type];
          if (column.primaryKey) {
            parts.push('PRIMARY KEY');
          }
          if (!column.nullable && !column.primaryKey) {
            parts.push('NOT NULL');
          }
          const fk = table.foreignKeys.find((key) => key.column === column.name);
          if (fk) {
            parts.push(`REFERENCES ${fk.referencedTable}(${fk.referencedColumn})`);
          }
          return parts.join(' ');
        });
        return `CREATE TABLE ${table.name} (\n${columnLines.join(',\n')}\n);`;
      })
      .join('\n\n');
  }

  /**
   * Format result rows as a compact markdown table for the explain prompt.
   *
   * Developer: Caps at {@link MAX_EXPLAIN_ROWS} rows and notes the truncation so
   *   the model knows it is seeing a sample. Returns a sentinel line for an empty
   *   result set so the model can describe "no matching data".
   */
  private renderRows(rows: Array<Record<string, string>>): string {
    if (rows.length === 0) {
      return '(no rows returned)';
    }

    const columns = Object.keys(rows[0]);
    const shown = rows.slice(0, MAX_EXPLAIN_ROWS);

    const header = `| ${columns.join(' | ')} |`;
    const divider = `| ${columns.map(() => '---').join(' | ')} |`;
    const body = shown
      .map((row) => `| ${columns.map((column) => row[column] ?? '').join(' | ')} |`)
      .join('\n');

    const table = [header, divider, body].join('\n');
    if (rows.length > MAX_EXPLAIN_ROWS) {
      return `${table}\n(showing ${MAX_EXPLAIN_ROWS} of ${rows.length} rows)`;
    }
    return table;
  }

  /**
   * Dialect-specific guidance appended to the system prompt.
   *
   * Developer: Keeps dialect quirks out of the generic DDL rendering. The SQLite
   *   hint steers the model away from `ADD_MONTHS`/`DATEADD` toward SQLite's
   *   `DATE('now', ...)` arithmetic (documented in prompt_log.md). Extend this
   *   switch when adding a new backend dialect.
   */
  private dialectHint(dialect: string): string {
    if (dialect === 'SQLite') {
      return (
        " Date arithmetic in SQLite uses DATE('now', '-1 month') or " +
        "DATE('now', '-30 days') syntax, not ADD_MONTHS, DATEADD, or INTERVAL."
      );
    }
    return '';
  }

  /**
   * Strip markdown code fences and surrounding whitespace from a model reply.
   *
   * Developer: Defensive — the system prompt forbids fences, but models
   *   occasionally add them anyway. Removes a leading ```sql/``` fence and a
   *   trailing ``` fence, then trims.
   */
  private cleanSql(raw: string): string {
    let sql = raw.trim();
    sql = sql.replace(/^```(?:sql)?\s*/i, '');
    sql = sql.replace(/\s*```$/i, '');
    return sql.trim();
  }

  /**
   * Assert the cleaned reply is a SELECT statement, else throw {@link LlmError}.
   *
   * Developer: The contract promises a SELECT; a non-SELECT reply (prose, DML,
   *   empty) is a malformed response and is treated as an LLM failure so the
   *   orchestrator never forwards it to the database.
   */
  private assertSelect(sql: string): string {
    if (!/^select\b/i.test(sql)) {
      throw new LlmError(
        `LLM did not return a SELECT statement. Got: ${sql.slice(0, 120)}`,
      );
    }
    return sql;
  }

  /**
   * Normalise any thrown value into an {@link LlmError}.
   *
   * Developer: Preserves an already-{@link LlmError} unchanged (e.g. the
   *   validation errors above), attaches the HTTP status from an
   *   {@link Anthropic.APIError}, and wraps anything else by message.
   */
  private toLlmError(err: unknown): LlmError {
    if (err instanceof LlmError) {
      return err;
    }
    if (err instanceof Anthropic.APIError) {
      return new LlmError(`Anthropic API error: ${err.message}`, err.status);
    }
    if (err instanceof Error) {
      return new LlmError(err.message);
    }
    return new LlmError(String(err));
  }
}
