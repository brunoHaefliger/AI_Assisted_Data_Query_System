import type { SchemaDescription } from './IDatabase';

/**
 * Contract for any LLM provider.
 *
 * Developer: Implement this interface to swap in a different model (OpenAI,
 *   Groq, SAP AI Core) without changing orchestration. Three distinct methods
 *   are exposed rather than one generic "ask" call because each operation has a
 *   distinct prompt template, distinct inputs, and distinct output validation.
 * Business: Decouples the AI capability from the query pipeline, so the
 *   organisation can change AI vendors without re-engineering the product.
 */
export interface ILlmProvider {
  /**
   * Translate a plain-English question into an executable SQL string.
   *
   * Developer: Returns a single SQL SELECT statement, already stripped of any
   *   markdown fences or prose. Implementations should validate that the output
   *   begins with SELECT and throw {@link LlmError} otherwise.
   * Business: The core "ask a question, get an answer" step — the analyst types
   *   English and the system produces a query.
   *
   * @param question The natural-language question from the analyst.
   * @param schema The database schema (tables, columns, FK relationships).
   * @returns A single SQL SELECT statement as a string.
   * @throws LlmError on API failure, timeout, or malformed response.
   */
  generateSql(question: string, schema: SchemaDescription): Promise<string>;

  /**
   * Repair a SQL statement that the database rejected.
   *
   * Developer: Given the broken SQL and the exact DB error, returns corrected
   *   SQL. The original question and schema are threaded through so the model
   *   keeps full context. Same output validation as {@link ILlmProvider.generateSql}.
   * Business: The "self-correction" step — when the first attempt fails, the
   *   system fixes its own mistake instead of giving up on the analyst.
   *
   * @param brokenSql The SQL that the database refused.
   * @param dbError The exact error message from the database.
   * @param question The original user question (preserves context).
   * @param schema The database schema.
   * @returns A corrected SQL SELECT statement.
   * @throws LlmError on API failure.
   */
  fixSql(
    brokenSql: string,
    dbError: string,
    question: string,
    schema: SchemaDescription,
  ): Promise<string>;

  /**
   * Summarize query result rows in plain English (2 sentences max).
   *
   * Developer: Works on result data only, so no schema is needed. Any non-empty
   *   string is acceptable output — no structural validation is applied.
   * Business: Converts a grid of numbers into a sentence a non-technical
   *   stakeholder can act on.
   *
   * @param rows The result rows returned by the database.
   * @param question The original question, for context.
   * @returns A plain-English business summary containing no SQL.
   * @throws LlmError on API failure.
   */
  explainResult(
    rows: Array<Record<string, string>>,
    question: string,
  ): Promise<string>;
}
