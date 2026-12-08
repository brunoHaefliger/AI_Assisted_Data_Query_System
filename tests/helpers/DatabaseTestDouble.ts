import type {
  IDatabase,
  QueryResult,
  SchemaDescription,
} from '../../src/interfaces/IDatabase';
import { DatabaseError } from '../../src/errors/DatabaseError';

/**
 * A deterministic, in-memory stand-in for a real {@link IDatabase}.
 *
 * Developer: Satisfies the {@link IDatabase} contract with no real database. The
 *   `connect()` outcome and a queue of `execute()` outcomes are configured in
 *   advance; each queued entry is either a {@link QueryResult} (resolve) or a
 *   {@link DatabaseError} (throw), so tests can script the happy path, the
 *   repair path (fail then succeed), and the double-failure path. Call counters
 *   let tests assert the orchestrator stopped after exactly one repair.
 * Business: Lets us verify the query pipeline's recovery logic without a live
 *   database, including failures that are hard to reproduce on demand.
 */
export class DatabaseTestDouble implements IDatabase {
  private connectResponse: DatabaseError | null = null;
  private responses: Array<QueryResult | DatabaseError> = [];

  /** Number of times {@link DatabaseTestDouble.execute} was called. */
  executeCallCount = 0;
  /** Number of times {@link DatabaseTestDouble.connect} was called. */
  connectCallCount = 0;

  /** Configure {@link DatabaseTestDouble.connect} to throw the given error. */
  setConnectResponse(error: DatabaseError): void {
    this.connectResponse = error;
  }

  /** Queue a single outcome for the next {@link DatabaseTestDouble.execute} call. */
  setExecuteResponse(response: QueryResult | DatabaseError): void {
    this.responses = [response];
  }

  /**
   * Queue an ordered list of outcomes; each {@link DatabaseTestDouble.execute}
   * call consumes the next one.
   */
  setExecuteResponses(responses: Array<QueryResult | DatabaseError>): void {
    this.responses = [...responses];
  }

  /**
   * No-op unless a connect error was configured, in which case it throws it.
   *
   * Developer: Increments {@link DatabaseTestDouble.connectCallCount}.
   * Business: Simulates a reachable (or unreachable) data source.
   */
  async connect(): Promise<void> {
    this.connectCallCount++;
    if (this.connectResponse) {
      throw this.connectResponse;
    }
  }

  /**
   * Pop the next queued outcome: resolve a {@link QueryResult} or throw a
   * {@link DatabaseError}.
   *
   * Developer: Increments {@link DatabaseTestDouble.executeCallCount}. Throws a
   *   plain {@link DatabaseError} if the queue is exhausted, which signals a test
   *   that called `execute()` more times than it scripted.
   * Business: Replays a pre-recorded database response for a given query.
   */
  async execute(_sql: string): Promise<QueryResult> {
    this.executeCallCount++;
    const next = this.responses.shift();
    if (next === undefined) {
      throw new DatabaseError(
        'No execute response configured',
        'TEST_DOUBLE_EMPTY_QUEUE',
        _sql,
      );
    }
    if (next instanceof DatabaseError) {
      throw next;
    }
    return next;
  }

  /**
   * Return a minimal but valid schema stub.
   *
   * Developer: The Facade passes this straight to the LLM double, which ignores
   *   it, so only its shape matters here.
   * Business: Stands in for the data map the AI would normally receive.
   */
  getSchema(): SchemaDescription {
    return {
      dialect: 'SQLite',
      tables: [
        {
          name: 'customers',
          columns: [
            { name: 'id', type: 'INTEGER', nullable: false, primaryKey: true },
            { name: 'name', type: 'TEXT', nullable: false, primaryKey: false },
          ],
          foreignKeys: [],
        },
      ],
    };
  }
}
