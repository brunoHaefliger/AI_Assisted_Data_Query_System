import type {
  IDatabase,
  QueryResult,
  SchemaDescription,
} from '../interfaces/IDatabase';
import { NotImplementedError } from '../errors/DatabaseError';

/** Display name used in error messages and the schema dialect field. */
const BACKEND_NAME = 'SAP HANA';

/**
 * Stub SAP HANA backend — present but intentionally unimplemented.
 *
 * Developer: Satisfies the {@link IDatabase} Strategy structurally; its
 *   connection path throws {@link NotImplementedError} so the CLI exits cleanly.
 *   This is the backend the original (ABAP/HANA) assessment targets; here it is
 *   a stub because no HANA system is available. Swap in `@sap/hana-client` to go
 *   live — no orchestration changes required.
 * Business: Signals that SAP HANA support is planned but not yet available.
 */
export class HanaDatabase implements IDatabase {
  /**
   * Developer: Always throws {@link NotImplementedError}; caught by the CLI to
   *   exit without a stack trace.
   * Business: Reports that this data source is not available yet.
   *
   * @throws NotImplementedError always.
   */
  async connect(): Promise<void> {
    throw new NotImplementedError(BACKEND_NAME);
  }

  /**
   * Developer: Also throws {@link NotImplementedError}; implemented for contract
   *   completeness.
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
