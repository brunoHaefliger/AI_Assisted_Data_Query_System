import type {
  IDatabase,
  QueryResult,
  SchemaDescription,
} from '../interfaces/IDatabase';
import { NotImplementedError } from '../errors/DatabaseError';

/** Display name used in error messages and the schema dialect field. */
const BACKEND_NAME = 'PostgreSQL';

/**
 * Stub PostgreSQL backend — present but intentionally unimplemented.
 *
 * Developer: Demonstrates that the {@link IDatabase} Strategy is pluggable: the
 *   class satisfies the contract structurally, but its connection path throws
 *   {@link NotImplementedError} so the CLI can detect and exit cleanly. Replace
 *   the bodies with a real `pg` implementation to go live — no orchestration
 *   code changes.
 * Business: Signals that PostgreSQL support is planned but not yet available,
 *   without pretending to work.
 */
export class PostgresDatabase implements IDatabase {
  /**
   * Developer: Always throws {@link NotImplementedError}; the CLI catches this
   *   specific type to exit without a stack trace.
   * Business: Reports that this data source is not available yet.
   *
   * @throws NotImplementedError always.
   */
  async connect(): Promise<void> {
    throw new NotImplementedError(BACKEND_NAME);
  }

  /**
   * Developer: Unreachable once {@link connect} throws, but implemented for
   *   contract completeness; also throws {@link NotImplementedError}.
   * Business: Reports that this data source is not available yet.
   *
   * @throws NotImplementedError always.
   */
  async execute(_sql: string): Promise<QueryResult> {
    throw new NotImplementedError(BACKEND_NAME);
  }

  /**
   * Developer: Returns an empty schema carrying only the dialect name.
   * Business: Identifies the backend without exposing any (non-existent) data.
   */
  getSchema(): SchemaDescription {
    return { dialect: BACKEND_NAME, tables: [] };
  }
}
