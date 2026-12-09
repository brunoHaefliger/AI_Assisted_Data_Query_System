import * as fs from 'node:fs';
import Database from 'better-sqlite3';
import type {
  IDatabase,
  QueryResult,
  SchemaDescription,
} from '../interfaces/IDatabase';
import { DatabaseError } from '../errors/DatabaseError';
import { setupDatabase } from '../seed/setup';

/** Directory that holds the on-disk SQLite file. */
const DATA_DIR = './data';
/** Path to the SQLite database file. */
const DB_PATH = `${DATA_DIR}/query_system.db`;

/**
 * Fully-implemented SQLite backend — the reference {@link IDatabase}.
 *
 * Developer: Wraps `better-sqlite3` (synchronous, in-process) behind the async
 *   {@link IDatabase} contract. Chosen for zero setup: no server, no container,
 *   standard SQL dialect. Use it as the template when implementing the other
 *   backends — the three public methods are the entire surface to reproduce.
 * Business: Lets the analyst query a real, seeded dataset with no installation
 *   or configuration — the system works the moment it is cloned.
 */
export class SqliteDatabase implements IDatabase {
  /**
   * The live `better-sqlite3` handle, or `null` before {@link connect} runs.
   * Named `db` deliberately so tooling and tests can reach the raw handle.
   */
  private db: Database.Database | null = null;

  /**
   * Open (or reuse) the SQLite file at `./data/query_system.db`.
   *
   * Developer: Idempotent — ensures `./data` exists via `mkdirSync(..., {
   *   recursive: true })`, then opens the file. A second call is a no-op because
   *   the handle is cached. Any failure is wrapped in {@link DatabaseError}.
   * Business: Prepares the local data store so questions can be answered.
   *
   * @throws DatabaseError if the directory or database file cannot be opened.
   */
  async connect(): Promise<void> {
    if (this.db) {
      return;
    }
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      this.db = new Database(DB_PATH);
    } catch (err) {
      throw new DatabaseError(
        'Failed to connect to the SQLite database',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  /**
   * Execute a read-only SQL statement and return rows as string-valued objects.
   *
   * Developer: Uses `prepare().all()`. Column list is derived from the first
   *   row's keys; an empty result is valid and returns `{ columns: [], rows: []
   *   }`. Every value is coerced with `String(...)` (NULL becomes `''`) so the
   *   result matches the `Record<string, string>` contract. Any driver error is
   *   re-thrown as {@link DatabaseError} carrying the original message and SQL.
   * Business: Runs the generated query and hands back a clean table of results.
   *
   * @param sql The SQL SELECT statement to run.
   * @returns The columns and rows produced by the query.
   * @throws DatabaseError if not connected or if the SQL fails.
   */
  async execute(sql: string): Promise<QueryResult> {
    if (!this.db) {
      throw new DatabaseError(
        'Database not connected — call connect() before execute()',
        'NOT_CONNECTED',
        sql,
      );
    }
    try {
      const statement = this.db.prepare(sql);
      const rawRows = statement.all() as Array<Record<string, unknown>>;

      if (rawRows.length === 0) {
        return { columns: [], rows: [] };
      }

      const columns = Object.keys(rawRows[0]);
      const rows = rawRows.map((rawRow) => {
        const row: Record<string, string> = {};
        for (const column of columns) {
          const value = rawRow[column];
          row[column] = value === null || value === undefined ? '' : String(value);
        }
        return row;
      });

      return { columns, rows };
    } catch (err) {
      throw new DatabaseError(
        'SQL execution failed',
        err instanceof Error ? err.message : String(err),
        sql,
      );
    }
  }

  /**
   * Seed the database with the project's reference data.
   *
   * Developer: Delegates to {@link setupDatabase} using the live handle. Only
   *   callable after {@link connect}; throws {@link DatabaseError} if the
   *   handle is not yet open. Keeps the raw handle private — callers never
   *   need to reach inside the class.
   * Business: Populates the customers and orders tables so the system has data
   *   to query out of the box.
   *
   * @throws DatabaseError if called before {@link connect}.
   */
  seed(): void {
    if (!this.db) {
      throw new DatabaseError(
        'Cannot seed — database not connected. Call connect() first.',
        'NOT_CONNECTED',
      );
    }
    setupDatabase(this.db);
  }

  /**
   * Return the static schema description for the seeded database.
   *
   * Developer: Hardcoded because the schema never changes at runtime and the
   *   LLM needs the same description on every call. Keep this in sync with
   *   `src/seed/setup.ts` if the tables ever change.
   * Business: Gives the AI the map of the available data (customers and their
   *   orders) so it can translate questions into correct queries.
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
            { name: 'email', type: 'TEXT', nullable: false, primaryKey: false },
            { name: 'country', type: 'TEXT', nullable: false, primaryKey: false },
            { name: 'created_at', type: 'TEXT', nullable: false, primaryKey: false },
          ],
          foreignKeys: [],
        },
        {
          name: 'orders',
          columns: [
            { name: 'id', type: 'INTEGER', nullable: false, primaryKey: true },
            { name: 'customer_id', type: 'INTEGER', nullable: false, primaryKey: false },
            { name: 'product', type: 'TEXT', nullable: false, primaryKey: false },
            { name: 'amount', type: 'REAL', nullable: false, primaryKey: false },
            { name: 'status', type: 'TEXT', nullable: false, primaryKey: false },
            { name: 'order_date', type: 'TEXT', nullable: false, primaryKey: false },
          ],
          foreignKeys: [
            {
              column: 'customer_id',
              referencedTable: 'customers',
              referencedColumn: 'id',
            },
          ],
        },
      ],
    };
  }
}
