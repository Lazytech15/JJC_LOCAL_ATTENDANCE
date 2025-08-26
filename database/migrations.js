const sqlite3 = require("sqlite3").verbose()

class DatabaseMigrations {
  constructor(dbPath) {
    this.dbPath = dbPath
    this.migrations = [
      {
        version: 1,
        description: "Add nfc_code column to emp_list",
        sql: "ALTER TABLE emp_list ADD COLUMN nfc_code TEXT UNIQUE",
      },
      {
        version: 2,
        description: "Add sync_log table",
        sql: `CREATE TABLE IF NOT EXISTS sync_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sync_type TEXT NOT NULL,
          status TEXT NOT NULL,
          records_count INTEGER DEFAULT 0,
          error_message TEXT,
          started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          completed_at DATETIME,
          server_url TEXT
        )`,
      },
      {
        version: 3,
        description: "Add hardware_events table",
        sql: `CREATE TABLE IF NOT EXISTS hardware_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_type TEXT NOT NULL,
          raw_data TEXT,
          processed_data TEXT,
          employee_id TEXT,
          success INTEGER DEFAULT 0,
          error_message TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
      },
    ]
  }

  async runMigrations() {
    const db = new sqlite3.Database(this.dbPath)

    return new Promise((resolve, reject) => {
      // Create migrations table if it doesn't exist
      db.run(
        `
        CREATE TABLE IF NOT EXISTS migrations (
          version INTEGER PRIMARY KEY,
          description TEXT,
          applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `,
        (err) => {
          if (err) {
            reject(err)
            return
          }

          // Get applied migrations
          db.all("SELECT version FROM migrations", (err, rows) => {
            if (err) {
              reject(err)
              return
            }

            const appliedVersions = rows.map((row) => row.version)
            const pendingMigrations = this.migrations.filter(
              (migration) => !appliedVersions.includes(migration.version),
            )

            if (pendingMigrations.length === 0) {
              db.close()
              resolve({ message: "No pending migrations" })
              return
            }

            // Apply pending migrations
            this.applyMigrations(db, pendingMigrations).then(resolve).catch(reject)
          })
        },
      )
    })
  }

  async applyMigrations(db, migrations) {
    return new Promise((resolve, reject) => {
      let completed = 0
      const total = migrations.length
      const results = []

      migrations.forEach((migration) => {
        db.run(migration.sql, (err) => {
          if (err) {
            reject(new Error(`Migration ${migration.version} failed: ${err.message}`))
            return
          }

          // Record migration as applied
          db.run(
            "INSERT INTO migrations (version, description) VALUES (?, ?)",
            [migration.version, migration.description],
            (err) => {
              if (err) {
                reject(new Error(`Failed to record migration ${migration.version}: ${err.message}`))
                return
              }

              results.push({
                version: migration.version,
                description: migration.description,
                status: "applied",
              })

              completed++
              if (completed === total) {
                db.close()
                resolve({
                  message: `Applied ${total} migrations`,
                  migrations: results,
                })
              }
            },
          )
        })
      })
    })
  }
}

module.exports = DatabaseMigrations
