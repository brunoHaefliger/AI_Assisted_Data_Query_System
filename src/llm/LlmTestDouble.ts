import type { ILlmProvider } from '../interfaces/ILlmProvider';
import type { SchemaDescription } from '../interfaces/IDatabase';
import { LlmError } from '../errors/LlmError';

/**
 * A deterministic, network-free stand-in for a real {@link ILlmProvider}.
 *
 * Developer: Satisfies the {@link ILlmProvider} contract without any HTTP calls,
 *   so the Facade can be unit-tested offline. Each method returns a value you
 *   configure in advance; configure an {@link LlmError} instead of a string to
 *   exercise the Facade's failure paths. Per-method call counters let tests
 *   assert exactly how the orchestrator drove the LLM (e.g. "repair called once").
 * Business: Lets us prove the query pipeline behaves correctly — including when
 *   the AI fails — without spending money or depending on a live AI service.
 */
export class LlmTestDouble implements ILlmProvider {
  private generateSqlResponse: string | LlmError = '';
  private fixSqlResponse: string | LlmError = '';
  private explainResultResponse: string | LlmError = '';

  /** Number of times {@link LlmTestDouble.generateSql} was called. */
  generateSqlCallCount = 0;
  /** Number of times {@link LlmTestDouble.fixSql} was called. */
  fixSqlCallCount = 0;
  /** Number of times {@link LlmTestDouble.explainResult} was called. */
  explainResultCallCount = 0;

  /**
   * Configure what {@link LlmTestDouble.generateSql} will return (a SQL string)
   * or throw (an {@link LlmError}).
   */
  setGenerateSqlResponse(response: string | LlmError): void {
    this.generateSqlResponse = response;
  }

  /**
   * Configure what {@link LlmTestDouble.fixSql} will return (the repaired SQL)
   * or throw (an {@link LlmError}).
   */
  setFixSqlResponse(response: string | LlmError): void {
    this.fixSqlResponse = response;
  }

  /**
   * Configure what {@link LlmTestDouble.explainResult} will return (a summary)
   * or throw (an {@link LlmError}).
   */
  setExplainResultResponse(response: string | LlmError): void {
    this.explainResultResponse = response;
  }

  /**
   * Return the configured SQL, or throw the configured {@link LlmError}.
   *
   * Developer: Increments {@link LlmTestDouble.generateSqlCallCount}. Parameters
   *   are accepted to satisfy the interface but ignored by the double.
   * Business: Simulates the "English → SQL" step with a known, fixed answer.
   */
  async generateSql(_question: string, _schema: SchemaDescription): Promise<string> {
    this.generateSqlCallCount++;
    return this.resolve(this.generateSqlResponse);
  }

  /**
   * Return the configured repaired SQL, or throw the configured {@link LlmError}.
   *
   * Developer: Increments {@link LlmTestDouble.fixSqlCallCount}. All parameters
   *   are ignored by the double.
   * Business: Simulates the "fix the broken query" step with a known answer.
   */
  async fixSql(
    _brokenSql: string,
    _dbError: string,
    _question: string,
    _schema: SchemaDescription,
  ): Promise<string> {
    this.fixSqlCallCount++;
    return this.resolve(this.fixSqlResponse);
  }

  /**
   * Return the configured summary, or throw the configured {@link LlmError}.
   *
   * Developer: Increments {@link LlmTestDouble.explainResultCallCount}. Both
   *   parameters are ignored by the double.
   * Business: Simulates the "explain the results in plain English" step.
   */
  async explainResult(
    _rows: Array<Record<string, string>>,
    _question: string,
  ): Promise<string> {
    this.explainResultCallCount++;
    return this.resolve(this.explainResultResponse);
  }

  /**
   * Return the value if it is a string, otherwise throw it as the failure.
   *
   * Developer: The single place the string-vs-error dispatch lives, shared by
   *   all three methods.
   */
  private resolve(response: string | LlmError): string {
    if (response instanceof LlmError) {
      throw response;
    }
    return response;
  }
}
