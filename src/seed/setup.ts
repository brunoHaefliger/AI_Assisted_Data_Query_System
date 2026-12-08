import type Database from 'better-sqlite3';

/** Seed rows for the `customers` table (see SPEC §6). */
const CUSTOMERS: ReadonlyArray<
  [id: number, name: string, email: string, country: string, createdAt: string]
> = [
  [1, 'Alice Müller', 'alice@example.com', 'Germany', '2024-01-15'],
  [2, 'Bob Silva', 'bob@example.com', 'Brazil', '2024-02-20'],
  [3, 'Carol Chen', 'carol@example.com', 'China', '2024-03-10'],
  [4, 'David Okafor', 'david@example.com', 'Nigeria', '2024-04-05'],
  [5, 'Eva Rossi', 'eva@example.com', 'Italy', '2024-05-18'],
  [6, 'Frank Jones', 'frank@example.com', 'USA', '2024-06-01'],
];

/** Seed rows for the `orders` table (see SPEC §6). */
const ORDERS: ReadonlyArray<
  [
    id: number,
    customerId: number,
    product: string,
    amount: number,
    status: string,
    orderDate: string,
  ]
> = [
  [1, 1, 'Laptop', 1200.0, 'shipped', '2025-11-02'],
  [2, 1, 'Mouse', 25.0, 'shipped', '2025-11-15'],
  [3, 1, 'Keyboard', 80.0, 'shipped', '2025-11-20'],
  [4, 2, 'Monitor', 350.0, 'pending', '2025-11-05'],
  [5, 2, 'Webcam', 60.0, 'cancelled', '2025-11-10'],
  [6, 3, 'Headphones', 150.0, 'shipped', '2025-10-28'],
  [7, 3, 'USB Hub', 40.0, 'shipped', '2025-11-01'],
  [8, 4, 'Desk Chair', 400.0, 'pending', '2025-11-18'],
  [9, 5, 'Notebook', 15.0, 'shipped', '2025-10-05'],
  [10, 5, 'Pen Set', 8.0, 'shipped', '2025-10-12'],
  [11, 6, 'Tablet', 500.0, 'shipped', '2025-11-22'],
  [12, 6, 'Phone Case', 20.0, 'cancelled', '2025-11-25'],
];

/**
 * Create the schema and seed deterministic demo data — idempotently.
 *
 * Developer: Uses `CREATE TABLE IF NOT EXISTS` and `INSERT OR IGNORE` with
 *   explicit primary keys, so running it any number of times leaves the database
 *   in exactly the same state (no duplicate rows, no errors). All inserts run
 *   inside a single transaction for atomicity. Accepts the raw `better-sqlite3`
 *   handle so it can be driven from the CLI, a test, or a one-off script.
 * Business: Guarantees the analyst always sees the same, predictable dataset —
 *   six customers across four countries and twelve orders — so demos and
 *   example questions behave consistently every time.
 *
 * @param db An open `better-sqlite3` database handle.
 */
export function setupDatabase(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      country TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      product TEXT NOT NULL,
      amount REAL NOT NULL,
      status TEXT NOT NULL,
      order_date TEXT NOT NULL
    );
  `);

  const insertCustomer = db.prepare(
    `INSERT OR IGNORE INTO customers (id, name, email, country, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const insertOrder = db.prepare(
    `INSERT OR IGNORE INTO orders (id, customer_id, product, amount, status, order_date)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );

  const seed = db.transaction(() => {
    for (const customer of CUSTOMERS) {
      insertCustomer.run(...customer);
    }
    for (const order of ORDERS) {
      insertOrder.run(...order);
    }
  });

  seed();
}
