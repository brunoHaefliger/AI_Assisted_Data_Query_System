/**
 * Contract for any database backend.
 *
 * Developer: Implement this interface to plug a new data source into the
 *   system without touching orchestration code. The {@link QueryOrchestrator}
 *   depends only on this contract, so a new backend (e.g. PostgreSQL) becomes
 *   a drop-in Strategy once its three methods are implemented.
 * Business: Allows the application to query any database (SAP HANA, SQLite,
 *   PostgreSQL, Snowflake) interchangeably, so the analyst's experience is
 *   identical regardless of where the data physically lives.
 */
export interface IDatabase {
  /**
   * Establish a connection to the data source.
   *
   * Developer: Must be idempotent — calling it twice must not error. Opens the
   *   underlying driver/handle and prepares it for {@link IDatabase.execute}.
   * Business: Readies the data source so questions can be answered.
   *
   * @throws DatabaseError if the connection cannot be established.
   */
  connect(): Promise<void>;

  /**
   * Execute a SQL string generated at runtime (e.g., from an LLM).
   *
   * Developer: Returns rows as an array of objects with string values, keyed by
   *   column name. String values are used because:
   *   - Column names are only known at runtime (dynamic SQL), so there is no
   *     compile-time type to target.
   *   - It avoids type-coercion surprises in tabular display.
   *   - It matches what the LLM summary layer expects as input.
   * Business: Turns a machine-generated query into concrete rows of data the
   *   analyst can read.
   *
   * @param sql The SQL string to execute (SELECT only).
   * @returns A {@link QueryResult}: column names plus row objects.
   * @throws DatabaseError with the exact DB error message on failure, so the
   *   caller can feed that message into the LLM repair prompt.
   */
  execute(sql: string): Promise<QueryResult>;

  /**
   * Return a {@link SchemaDescription} listing all tables, their columns,
   * types, and foreign-key relationships.
   *
   * Developer: Synchronous and static — the schema does not change at runtime,
   *   and the LLM needs the same description on every call. Passed to the LLM on
   *   each request so it has full context when generating SQL.
   * Business: Gives the AI the "map" of the data so it can translate plain
   *   English into the correct query.
   */
  getSchema(): SchemaDescription;
}

/**
 * The result of executing a SQL statement.
 *
 * Developer: `columns` is derived from the keys of the first row; an empty
 *   result set is valid and yields `{ columns: [], rows: [] }`.
 * Business: A table of answers — the column headers and the data beneath them.
 */
export interface QueryResult {
  /** Ordered column names, derived from the first row's keys. */
  columns: string[];
  /** Result rows; every value is a string (see {@link IDatabase.execute}). */
  rows: Array<Record<string, string>>;
}

/**
 * A full description of a database's structure.
 *
 * Developer: Serialized into the prompt so the model knows what it can query.
 *   `dialect` drives dialect-specific prompt hints (e.g. SQLite date syntax).
 * Business: The complete inventory of available data and how its parts relate.
 */
export interface SchemaDescription {
  /** Human-readable dialect name, e.g. "SQLite", "PostgreSQL", "SAP HANA". */
  dialect: string;
  /** Every table exposed to the query layer. */
  tables: TableSchema[];
}

/**
 * The structure of a single table.
 *
 * Developer: `foreignKeys` lets the model reason about valid JOINs.
 * Business: One entity (e.g. customers) and how it links to others.
 */
export interface TableSchema {
  /** Table name as used in SQL. */
  name: string;
  /** All columns in declaration order. */
  columns: ColumnSchema[];
  /** Foreign-key relationships originating from this table. */
  foreignKeys: ForeignKey[];
}

/**
 * The definition of a single column.
 *
 * Developer: `type` is the dialect's declared type string (e.g. "INTEGER").
 * Business: One field of data and its basic rules (required, unique key).
 */
export interface ColumnSchema {
  /** Column name as used in SQL. */
  name: string;
  /** Declared SQL type, e.g. "INTEGER", "TEXT", "REAL". */
  type: string;
  /** True if the column may contain NULL. */
  nullable: boolean;
  /** True if the column is part of the primary key. */
  primaryKey: boolean;
}

/**
 * A foreign-key relationship between two tables.
 *
 * Developer: Expressed as "this column references referencedTable.referencedColumn".
 *   Enables the model to generate correct INNER JOINs.
 * Business: Describes how two sets of records (e.g. orders and customers) connect.
 */
export interface ForeignKey {
  /** The column in the owning table that holds the reference. */
  column: string;
  /** The table being referenced. */
  referencedTable: string;
  /** The column in the referenced table (usually its primary key). */
  referencedColumn: string;
}
