const sqlite3 = require("sqlite3").verbose()
const path = require("path")
const fs = require("fs")

class DatabaseUtils {
  constructor(dbPath) {
    this.dbPath = dbPath
  }

  // Get database connection
  getConnection() {
    return new Promise((resolve, reject) => {
      const db = new sqlite3.Database(this.dbPath, (err) => {
        if (err) {
          reject(err)
        } else {
          db.run("PRAGMA foreign_keys = ON")
          resolve(db)
        }
      })
    })
  }

  // Execute query with parameters
  async query(sql, params = []) {
    const db = await this.getConnection()

    return new Promise((resolve, reject) => {
      db.all(sql, params, (err, rows) => {
        db.close()
        if (err) {
          reject(err)
        } else {
          resolve(rows)
        }
      })
    })
  }

  // Execute single query (INSERT, UPDATE, DELETE)
  async run(sql, params = []) {
    const db = await this.getConnection()

    return new Promise((resolve, reject) => {
      db.run(sql, params, function (err) {
        db.close()
        if (err) {
          reject(err)
        } else {
          resolve({
            lastID: this.lastID,
            changes: this.changes,
          })
        }
      })
    })
  }

  // Get single record
  async get(sql, params = []) {
    const db = await this.getConnection()

    return new Promise((resolve, reject) => {
      db.get(sql, params, (err, row) => {
        db.close()
        if (err) {
          reject(err)
        } else {
          resolve(row)
        }
      })
    })
  }

  // Backup database
  async backup(backupPath) {
    return new Promise((resolve, reject) => {
      const sourceDb = new sqlite3.Database(this.dbPath)
      const backupDb = new sqlite3.Database(backupPath)

      sourceDb.backup(backupDb, (err) => {
        sourceDb.close()
        backupDb.close()

        if (err) {
          reject(err)
        } else {
          resolve(backupPath)
        }
      })
    })
  }

  // Get database statistics
  async getStats() {
    const stats = {}

    try {
      const tables = ["emp_list", "attendance_records", "sync_log", "hardware_events", "export_log"]

      for (const table of tables) {
        const result = await this.get(`SELECT COUNT(*) as count FROM ${table}`)
        stats[table] = result.count
      }

      // Get database file size
      const dbStats = fs.statSync(this.dbPath)
      stats.file_size = dbStats.size
      stats.last_modified = dbStats.mtime

      return stats
    } catch (error) {
      throw new Error(`Failed to get database stats: ${error.message}`)
    }
  }

  // Clean old records
  async cleanOldRecords(daysToKeep = 90) {
    const cutoffDate = new Date()
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep)
    const cutoffString = cutoffDate.toISOString().split("T")[0]

    try {
      // Clean old sync logs
      await this.run("DELETE FROM sync_log WHERE started_at < ?", [cutoffString])

      // Clean old hardware events
      await this.run("DELETE FROM hardware_events WHERE created_at < ?", [cutoffString])

      // Clean old export logs
      await this.run("DELETE FROM export_log WHERE created_at < ?", [cutoffString])

      return { success: true, cutoff_date: cutoffString }
    } catch (error) {
      throw new Error(`Failed to clean old records: ${error.message}`)
    }
  }

  // Vacuum database to reclaim space
  async vacuum() {
    const db = await this.getConnection()

    return new Promise((resolve, reject) => {
      db.run("VACUUM", (err) => {
        db.close()
        if (err) {
          reject(err)
        } else {
          resolve({ success: true })
        }
      })
    })
  }
}

module.exports = DatabaseUtils
