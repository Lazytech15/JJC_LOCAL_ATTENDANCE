const sqlite3 = require("sqlite3").verbose()
const path = require("path")

class DatabaseSchema {
  constructor(dbPath) {
    this.dbPath = dbPath
  }

  async initialize() {
    return new Promise((resolve, reject) => {
      const db = new sqlite3.Database(this.dbPath, (err) => {
        if (err) {
          reject(err)
          return
        }

        // Enable foreign keys
        db.run("PRAGMA foreign_keys = ON")

        this.createTables(db)
          .then(() => {
            this.createIndexes(db)
              .then(() => {
                this.insertDefaultData(db)
                  .then(() => {
                    db.close()
                    resolve()
                  })
                  .catch(reject)
              })
              .catch(reject)
          })
          .catch(reject)
      })
    })
  }

  createTables(db) {
    return new Promise((resolve, reject) => {
      const tables = [
        // Employee list table (synced from server)
        `CREATE TABLE IF NOT EXISTS emp_list (
          uid INTEGER PRIMARY KEY AUTOINCREMENT,
          last_name TEXT NOT NULL,
          first_name TEXT NOT NULL,
          middle_name TEXT,
          username TEXT UNIQUE,
          access_level TEXT,
          password_salt TEXT,
          password_hash TEXT,
          tfa_salt TEXT,
          tfa_hash TEXT,
          department TEXT,
          action TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          philhealth_number TEXT,
          age INTEGER CHECK(age >= 0 AND age <= 150),
          birth_date TEXT,
          contact_number TEXT,
          email TEXT,
          civil_status TEXT,
          address TEXT,
          hire_date TEXT,
          position TEXT,
          status TEXT DEFAULT 'Active' CHECK(status IN ('Active', 'Inactive', 'Suspended')),
          salary TEXT,
          id_number TEXT UNIQUE NOT NULL,
          id_barcode TEXT UNIQUE,
          tin_number TEXT,
          sss_number TEXT,
          pagibig_number TEXT,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          profile_picture BLOB,
          document BLOB,
          nfc_code TEXT UNIQUE
        )`,

        // Attendance records table
        `CREATE TABLE IF NOT EXISTS attendance_records (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id TEXT NOT NULL,
          employee_name TEXT NOT NULL,
          time_in DATETIME,
          time_out DATETIME,
          date TEXT NOT NULL,
          hours_worked REAL DEFAULT 0 CHECK(hours_worked >= 0),
          overtime_hours REAL DEFAULT 0 CHECK(overtime_hours >= 0),
          is_late INTEGER DEFAULT 0 CHECK(is_late IN (0, 1)),
          late_minutes INTEGER DEFAULT 0 CHECK(late_minutes >= 0),
          status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
          synced INTEGER DEFAULT 0 CHECK(synced IN (0, 1)),
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (employee_id) REFERENCES emp_list(id_number) ON DELETE CASCADE
        )`,

        // Settings table
        `CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          description TEXT,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,

        // Sync log table for tracking synchronization
        `CREATE TABLE IF NOT EXISTS sync_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sync_type TEXT NOT NULL CHECK(sync_type IN ('employees', 'attendance', 'full')),
          status TEXT NOT NULL CHECK(status IN ('success', 'failed', 'partial')),
          records_count INTEGER DEFAULT 0,
          error_message TEXT,
          started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          completed_at DATETIME,
          server_url TEXT
        )`,

        // Hardware events log
        `CREATE TABLE IF NOT EXISTS hardware_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_type TEXT NOT NULL CHECK(event_type IN ('barcode_scan', 'nfc_read', 'camera_capture', 'manual_input')),
          raw_data TEXT,
          processed_data TEXT,
          employee_id TEXT,
          success INTEGER DEFAULT 0 CHECK(success IN (0, 1)),
          error_message TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (employee_id) REFERENCES emp_list(id_number) ON DELETE SET NULL
        )`,

        // Data export log
        `CREATE TABLE IF NOT EXISTS export_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          export_type TEXT NOT NULL CHECK(export_type IN ('csv', 'excel', 'json')),
          file_path TEXT,
          records_count INTEGER DEFAULT 0,
          date_range_start TEXT,
          date_range_end TEXT,
          status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'completed', 'failed')),
          error_message TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
      ]

      let completed = 0
      const total = tables.length

      tables.forEach((tableSQL, index) => {
        db.run(tableSQL, (err) => {
          if (err) {
            reject(new Error(`Failed to create table ${index}: ${err.message}`))
            return
          }

          completed++
          if (completed === total) {
            resolve()
          }
        })
      })
    })
  }

  createIndexes(db) {
    return new Promise((resolve, reject) => {
      const indexes = [
        // Employee indexes
        "CREATE INDEX IF NOT EXISTS idx_emp_id_number ON emp_list(id_number)",
        "CREATE INDEX IF NOT EXISTS idx_emp_id_barcode ON emp_list(id_barcode)",
        "CREATE INDEX IF NOT EXISTS idx_emp_nfc_code ON emp_list(nfc_code)",
        "CREATE INDEX IF NOT EXISTS idx_emp_status ON emp_list(status)",
        "CREATE INDEX IF NOT EXISTS idx_emp_department ON emp_list(department)",

        // Attendance indexes
        "CREATE INDEX IF NOT EXISTS idx_attendance_employee_id ON attendance_records(employee_id)",
        "CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_records(date)",
        "CREATE INDEX IF NOT EXISTS idx_attendance_synced ON attendance_records(synced)",
        "CREATE INDEX IF NOT EXISTS idx_attendance_status ON attendance_records(status)",
        "CREATE INDEX IF NOT EXISTS idx_attendance_created_at ON attendance_records(created_at)",

        // Settings indexes
        "CREATE INDEX IF NOT EXISTS idx_settings_key ON settings(key)",

        // Sync log indexes
        "CREATE INDEX IF NOT EXISTS idx_sync_log_type ON sync_log(sync_type)",
        "CREATE INDEX IF NOT EXISTS idx_sync_log_status ON sync_log(status)",
        "CREATE INDEX IF NOT EXISTS idx_sync_log_started_at ON sync_log(started_at)",

        // Hardware events indexes
        "CREATE INDEX IF NOT EXISTS idx_hardware_events_type ON hardware_events(event_type)",
        "CREATE INDEX IF NOT EXISTS idx_hardware_events_employee_id ON hardware_events(employee_id)",
        "CREATE INDEX IF NOT EXISTS idx_hardware_events_created_at ON hardware_events(created_at)",

        // Export log indexes
        "CREATE INDEX IF NOT EXISTS idx_export_log_type ON export_log(export_type)",
        "CREATE INDEX IF NOT EXISTS idx_export_log_created_at ON export_log(created_at)",
      ]

      let completed = 0
      const total = indexes.length

      indexes.forEach((indexSQL, index) => {
        db.run(indexSQL, (err) => {
          if (err) {
            reject(new Error(`Failed to create index ${index}: ${err.message}`))
            return
          }

          completed++
          if (completed === total) {
            resolve()
          }
        })
      })
    })
  }

  insertDefaultData(db) {
    return new Promise((resolve, reject) => {
      const defaultSettings = [
        { key: "server_url", value: "http://localhost:3000", description: "Server URL for synchronization" },
        { key: "hardware_method", value: "barcode", description: "Default hardware input method" },
        { key: "morning_start", value: "08:00", description: "Morning shift start time" },
        { key: "morning_end", value: "12:00", description: "Morning shift end time" },
        { key: "afternoon_start", value: "13:00", description: "Afternoon shift start time" },
        { key: "afternoon_end", value: "17:00", description: "Afternoon shift end time" },
        { key: "late_threshold", value: "5", description: "Late threshold in minutes" },
        { key: "last_sync", value: "", description: "Last synchronization timestamp" },
        { key: "auto_sync_interval", value: "300", description: "Auto sync interval in seconds (0 to disable)" },
        { key: "backup_enabled", value: "1", description: "Enable automatic database backup" },
        { key: "backup_interval", value: "86400", description: "Backup interval in seconds (daily)" },
        { key: "max_records_display", value: "50", description: "Maximum records to display in UI" },
        { key: "websocket_enabled", value: "1", description: "Enable WebSocket real-time connection" },
        { key: "export_format", value: "csv", description: "Default export format" },
      ]

      const stmt = db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES (?, ?, ?)")

      let completed = 0
      const total = defaultSettings.length

      defaultSettings.forEach((setting) => {
        stmt.run([setting.key, setting.value, setting.description], (err) => {
          if (err) {
            reject(new Error(`Failed to insert setting ${setting.key}: ${err.message}`))
            return
          }

          completed++
          if (completed === total) {
            stmt.finalize()
            resolve()
          }
        })
      })
    })
  }
}

module.exports = DatabaseSchema
