/**
 * Error raised by any database backend when an operation fails.
 *
 * Developer: The alt-language equivalent of ABAP's `CX_STATIC_CHECK` for the DB
 *   layer. Carries both a human-facing `message` and the raw `dbMessage` from
 *   the driver, plus the offending `sql`, so the orchestrator can feed the exact
 *   driver error into the LLM repair prompt.
 * Business: Represents a data-access failure (bad query, no connection) in a way
 *   the system can recover from rather than crash on.
 */
export class DatabaseError extends Error {
  /** Exact, unmodified message from the underlying DB driver. */
  readonly dbMessage: string;
  /** The SQL statement that triggered the error, when known. */
  readonly sql?: string;

  /**
   * @param message A human-readable description of what went wrong.
   * @param dbMessage The exact message from the DB driver (used in repair prompts).
   * @param sql The SQL that caused the error, if available.
   */
  constructor(message: string, dbMessage: string, sql?: string) {
    super(message);
    this.name = 'DatabaseError';
    this.dbMessage = dbMessage;
    this.sql = sql;
  }
}

/**
 * Error signalling that a selected backend has not been implemented.
 *
 * Developer: A specialised {@link DatabaseError} thrown by the stub backends
 *   (PostgreSQL, Snowflake, HANA). The CLI catches this type specifically to
 *   exit cleanly (no stack trace) instead of treating it as a real failure.
 * Business: Communicates "this data source is planned but not available yet"
 *   gracefully, so selecting it never looks like a crash.
 */
export class NotImplementedError extends DatabaseError {
  /**
   * @param backendName The display name of the unimplemented backend,
   *   e.g. "PostgreSQL", "Snowflake", "SAP HANA".
   */
  constructor(backendName: string) {
    super(`Backend "${backendName}" is not implemented`, 'NOT_IMPLEMENTED');
    this.name = 'NotImplementedError';
  }
}
