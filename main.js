const { app, BrowserWindow, ipcMain, dialog } = require("electron")
const path = require("path")
const fs = require("fs")
const sqlite3 = require("sqlite3").verbose()
const WebSocket = require("ws")
const DatabaseSchema = require("./database/schema")
const DatabaseUtils = require("./database/utils")
const HardwareManager = require("./hardware/hardware-manager")
const SyncManager = require("./sync/sync-manager")
const ExportManager = require("./export/export-manager")

// Production logging setup
const logDir = path.join(__dirname, "logs")
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true })
}

const logFile = path.join(logDir, `app_${new Date().toISOString().split("T")[0]}.log`)

function logToFile(level, message, error = null) {
  const timestamp = new Date().toISOString()
  const logEntry = `[${timestamp}] ${level.toUpperCase()}: ${message}${error ? ` - ${error.stack || error}` : ""}\n`

  fs.appendFileSync(logFile, logEntry)

  // Also log to console in development
  if (process.env.NODE_ENV === "development") {
    console.log(logEntry.trim())
  }
}

// Global error handlers for production
process.on("uncaughtException", (error) => {
  logToFile("error", "Uncaught Exception", error)
  // Don't exit in production, try to recover
})

process.on("unhandledRejection", (reason, promise) => {
  logToFile("error", `Unhandled Rejection at: ${promise}`, reason)
})

class AttendanceApp {
  constructor() {
    this.mainWindow = null
    this.db = null
    this.dbUtils = null
    this.ws = null
    this.settings = this.loadSettings()
    this.hardwareManager = new HardwareManager()
    this.syncManager = null
    this.exportManager = null
    this.isProduction = process.env.NODE_ENV === "production"
  }

  createWindow() {
    this.mainWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, "preload.js"),
        // Production security settings
        webSecurity: true,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
      },
      icon: path.join(__dirname, "assets", "icon.ico"),
      show: false,
      // Windows-specific optimizations
      titleBarStyle: process.platform === "win32" ? "default" : "hiddenInset",
      frame: true,
      resizable: true,
      minimizable: true,
      maximizable: true,
    })

    this.mainWindow.loadFile("index.html")

    // Production: Hide dev tools
    if (this.isProduction) {
      this.mainWindow.setMenu(null)
    }

    this.mainWindow.once("ready-to-show", () => {
      this.mainWindow.show()
      logToFile("info", "Application window shown")
    })

    this.mainWindow.on("closed", () => {
      this.mainWindow = null
      logToFile("info", "Main window closed")
    })

    // Initialize components with error handling
    this.initializeDatabase().catch((error) => {
      logToFile("error", "Database initialization failed", error)
      this.showErrorDialog("Database Error", "Failed to initialize database. Please check logs.")
    })

    this.initializeHardware().catch((error) => {
      logToFile("error", "Hardware initialization failed", error)
      // Don't show error dialog for hardware - it's optional
    })

    this.initializeSync().catch((error) => {
      logToFile("error", "Sync initialization failed", error)
      // Don't show error dialog for sync - it's optional
    })
  }

  async showErrorDialog(title, message) {
    if (this.mainWindow) {
      await dialog.showErrorBox(title, message)
    }
  }

  loadSettings() {
    try {
      const settingsPath = path.join(__dirname, "config", "settings.json")
      if (fs.existsSync(settingsPath)) {
        return JSON.parse(fs.readFileSync(settingsPath, "utf8"))
      }
    } catch (error) {
      logToFile("warn", "Failed to load settings file", error)
    }

    // Default settings
    return {
      hardware_method: "barcode",
      auto_sync_enabled: false,
      backup_enabled: true,
      backup_interval: 86400,
    }
  }

  async saveSettings(settings) {
    try {
      const configDir = path.join(__dirname, "config")
      if (!fs.existsSync(configDir)) {
        fs.mkdirSync(configDir, { recursive: true })
      }

      const settingsPath = path.join(configDir, "settings.json")
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
      this.settings = { ...this.settings, ...settings }
      logToFile("info", "Settings saved successfully")
    } catch (error) {
      logToFile("error", "Failed to save settings", error)
      throw error
    }
  }

  async initializeDatabase() {
    const dbPath = path.join(__dirname, "data", "attendance.db")

    // Ensure data directory exists
    const dataDir = path.dirname(dbPath)
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true })
    }

    try {
      const schema = new DatabaseSchema(dbPath)
      await schema.initialize()

      this.dbUtils = new DatabaseUtils(dbPath)
      logToFile("info", "Database initialized successfully")

      // Create backup if enabled
      await this.createBackupIfNeeded()
    } catch (error) {
      logToFile("error", "Database initialization failed", error)
      throw error
    }

    // Keep existing database connection for compatibility
    this.db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        logToFile("error", "Error opening database", err)
      } else {
        logToFile("info", "Connected to SQLite database")
      }
    })

    this.exportManager = new ExportManager(this.dbUtils)
  }

  async initializeHardware() {
    try {
      // Set up hardware event handlers
      this.hardwareManager.onData((eventData) => {
        logToFile("info", `Hardware data received from ${eventData.method}: ${eventData.data}`)

        // Log hardware event to database
        this.dbUtils
          .run("INSERT INTO hardware_events (event_type, raw_data, processed_data, success) VALUES (?, ?, ?, ?)", [
            eventData.method,
            eventData.data,
            eventData.data,
            1,
          ])
          .catch((error) => logToFile("error", "Failed to log hardware event", error))

        // Send to renderer process
        if (this.mainWindow) {
          if (eventData.method === "barcode" || eventData.method === "camera") {
            this.mainWindow.webContents.send("barcode-scanned", eventData.data)
          } else if (eventData.method === "nfc") {
            this.mainWindow.webContents.send("nfc-read", eventData.data)
          }
        }
      })

      this.hardwareManager.onError((errorData) => {
        logToFile("error", `Hardware error from ${errorData.method}`, errorData.error)

        // Log hardware error to database
        this.dbUtils
          .run("INSERT INTO hardware_events (event_type, error_message, success) VALUES (?, ?, ?)", [
            errorData.method,
            errorData.error,
            0,
          ])
          .catch((error) => logToFile("error", "Failed to log hardware error", error))

        // Send error to renderer process
        if (this.mainWindow) {
          this.mainWindow.webContents.send("hardware-error", errorData)
        }
      })

      this.hardwareManager.onStatusChange((statusData) => {
        logToFile("info", `Hardware status changed: ${statusData.status} for ${statusData.method}`)

        // Send status update to renderer process
        if (this.mainWindow) {
          this.mainWindow.webContents.send("hardware-status-change", statusData)
        }
      })

      // Set default hardware method from settings
      if (this.settings.hardware_method) {
        await this.hardwareManager.setMethod(this.settings.hardware_method)
      }

      logToFile("info", "Hardware manager initialized successfully")
    } catch (error) {
      logToFile("error", "Hardware initialization failed", error)
      throw error
    }
  }

  async initializeSync() {
    try {
      this.syncManager = new SyncManager(this.dbUtils, this.mainWindow)

      // Set up sync event handlers
      this.syncManager.onStatusChange((statusData) => {
        logToFile("info", `Sync status changed: ${statusData.status}`)

        // Send sync status to renderer process
        if (this.mainWindow) {
          this.mainWindow.webContents.send("sync-status-change", statusData)
        }
      })

      // Initialize with current settings
      const settings = await this.dbUtils.query("SELECT * FROM settings")
      const settingsObj = {}
      settings.forEach((setting) => {
        settingsObj[setting.key] = setting.value
      })

      await this.syncManager.initialize(settingsObj)
      logToFile("info", "Sync manager initialized successfully")
    } catch (error) {
      logToFile("error", "Sync initialization failed", error)
      throw error
    }
  }

  async createBackupIfNeeded() {
    try {
      const settings = await this.dbUtils.query("SELECT * FROM settings WHERE key IN (?, ?)", [
        "backup_enabled",
        "backup_interval",
      ])

      const backupEnabled = settings.find((s) => s.key === "backup_enabled")?.value === "1"
      const backupInterval = Number.parseInt(settings.find((s) => s.key === "backup_interval")?.value || "86400")

      if (backupEnabled) {
        const backupDir = path.join(__dirname, "data", "backups")
        if (!fs.existsSync(backupDir)) {
          fs.mkdirSync(backupDir, { recursive: true })
        }

        const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
        const backupPath = path.join(backupDir, `attendance_backup_${timestamp}.db`)

        await this.dbUtils.backup(backupPath)
        logToFile("info", "Database backup created:", backupPath)
      }
    } catch (error) {
      logToFile("error", "Backup creation failed:", error)
    }
  }

  setupIPC() {
    // Wrap all IPC handlers with error logging
    const wrapHandler = (name, handler) => {
      return async (...args) => {
        try {
          logToFile("debug", `IPC handler called: ${name}`)
          return await handler(...args)
        } catch (error) {
          logToFile("error", `IPC handler error in ${name}`, error)
          throw error
        }
      }
    }

    // Get employee data
    ipcMain.handle(
      "get-employees",
      wrapHandler("get-employees", async () => {
        return new Promise((resolve, reject) => {
          this.db.all('SELECT * FROM emp_list WHERE status = "Active"', (err, rows) => {
            if (err) reject(err)
            else resolve(rows)
          })
        })
      }),
    )

    // Record attendance
    ipcMain.handle(
      "record-attendance",
      wrapHandler("record-attendance", async (event, data) => {
        return new Promise((resolve, reject) => {
          const { employeeId, type } = data
          const now = new Date()
          const today = now.toISOString().split("T")[0]

          // Check if employee exists
          this.db.get(
            "SELECT * FROM emp_list WHERE id_number = ? OR id_barcode = ? OR nfc_code = ?",
            [employeeId, employeeId, employeeId],
            (err, employee) => {
              if (err) {
                reject(err)
                return
              }

              if (!employee) {
                reject(new Error("Employee not found"))
                return
              }

              // Check existing record for today
              this.db.get(
                "SELECT * FROM attendance_records WHERE employee_id = ? AND date = ?",
                [employee.id_number, today],
                (err, existingRecord) => {
                  if (err) {
                    reject(err)
                    return
                  }

                  if (type === "time_in") {
                    if (existingRecord && existingRecord.time_in) {
                      reject(new Error("Already timed in today"))
                      return
                    }

                    const isLate = this.calculateLateStatus(now)
                    const lateMinutes = this.calculateLateMinutes(now)

                    if (existingRecord) {
                      // Update existing record
                      this.db.run(
                        "UPDATE attendance_records SET time_in = ?, is_late = ?, late_minutes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                        [now.toISOString(), isLate ? 1 : 0, lateMinutes, existingRecord.id],
                        (err) => {
                          if (err) reject(err)
                          else resolve({ success: true, employee, isLate, lateMinutes })
                        },
                      )
                    } else {
                      // Create new record
                      this.db.run(
                        "INSERT INTO attendance_records (employee_id, employee_name, time_in, date, is_late, late_minutes) VALUES (?, ?, ?, ?, ?, ?)",
                        [
                          employee.id_number,
                          `${employee.first_name} ${employee.last_name}`,
                          now.toISOString(),
                          today,
                          isLate ? 1 : 0,
                          lateMinutes,
                        ],
                        (err) => {
                          if (err) reject(err)
                          else resolve({ success: true, employee, isLate, lateMinutes })
                        },
                      )
                    }
                  } else if (type === "time_out") {
                    if (!existingRecord || !existingRecord.time_in) {
                      reject(new Error("Must time in first"))
                      return
                    }

                    if (existingRecord.time_out) {
                      reject(new Error("Already timed out today"))
                      return
                    }

                    const timeIn = new Date(existingRecord.time_in)
                    const hoursWorked = this.calculateHoursWorked(timeIn, now)
                    const overtimeHours = this.calculateOvertimeHours(timeIn, now)

                    this.db.run(
                      "UPDATE attendance_records SET time_out = ?, hours_worked = ?, overtime_hours = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                      [now.toISOString(), hoursWorked, overtimeHours, existingRecord.id],
                      (err) => {
                        if (err) reject(err)
                        else resolve({ success: true, employee, hoursWorked, overtimeHours })
                      },
                    )
                  }
                },
              )
            },
          )
        })
      }),
    )

    // Get attendance records
    ipcMain.handle(
      "get-attendance-records",
      wrapHandler("get-attendance-records", async (event, limit = 10) => {
        return new Promise((resolve, reject) => {
          this.db.all("SELECT * FROM attendance_records ORDER BY created_at DESC LIMIT ?", [limit], (err, rows) => {
            if (err) reject(err)
            else resolve(rows)
          })
        })
      }),
    )

    // Sync with server
    ipcMain.handle(
      "sync-employees",
      wrapHandler("sync-employees", async (event, serverUrl) => {
        try {
          if (serverUrl) {
            // Update server URL in sync manager
            await this.dbUtils.run("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", [
              "server_url",
              serverUrl,
            ])
            this.syncManager.serverUrl = serverUrl
          }

          const result = await this.syncManager.manualSyncEmployees()
          return result
        } catch (error) {
          throw new Error(`Sync failed: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "sync-attendance",
      wrapHandler("sync-attendance", async () => {
        try {
          return await this.syncManager.manualSyncAttendance()
        } catch (error) {
          throw new Error(`Attendance sync failed: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "full-sync",
      wrapHandler("full-sync", async () => {
        try {
          return await this.syncManager.manualFullSync()
        } catch (error) {
          throw new Error(`Full sync failed: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "test-connection",
      wrapHandler("test-connection", async () => {
        try {
          return await this.syncManager.testConnection()
        } catch (error) {
          throw new Error(`Connection test failed: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "get-sync-status",
      wrapHandler("get-sync-status", async () => {
        try {
          return this.syncManager.getStatus()
        } catch (error) {
          throw new Error(`Failed to get sync status: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "get-sync-logs",
      wrapHandler("get-sync-logs", async (event, limit = 20) => {
        try {
          return await this.dbUtils.query("SELECT * FROM sync_log ORDER BY started_at DESC LIMIT ?", [limit])
        } catch (error) {
          throw new Error(`Failed to get sync logs: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "toggle-auto-sync",
      wrapHandler("toggle-auto-sync", async (event, enabled) => {
        try {
          await this.dbUtils.run("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", [
            "auto_sync_enabled",
            enabled ? "1" : "0",
          ])

          if (enabled) {
            this.syncManager.startAutoSync()
          } else {
            this.syncManager.stopAutoSync()
          }

          return { success: true, enabled }
        } catch (error) {
          throw new Error(`Failed to toggle auto sync: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "set-sync-interval",
      wrapHandler("set-sync-interval", async (event, intervalSeconds) => {
        try {
          await this.dbUtils.run("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", [
            "auto_sync_interval",
            intervalSeconds.toString(),
          ])

          this.syncManager.syncIntervalMs = intervalSeconds * 1000

          if (this.syncManager.autoSyncEnabled) {
            this.syncManager.startAutoSync()
          }

          return { success: true, interval: intervalSeconds }
        } catch (error) {
          throw new Error(`Failed to set sync interval: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "connect-websocket",
      wrapHandler("connect-websocket", async () => {
        try {
          await this.syncManager.connectWebSocket()
          return { success: true, message: "WebSocket connected" }
        } catch (error) {
          throw new Error(`WebSocket connection failed: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "disconnect-websocket",
      wrapHandler("disconnect-websocket", async () => {
        try {
          this.syncManager.disconnect()
          return { success: true, message: "WebSocket disconnected" }
        } catch (error) {
          throw new Error(`WebSocket disconnection failed: ${error.message}`)
        }
      }),
    )

    // Settings management
    ipcMain.handle(
      "get-settings",
      wrapHandler("get-settings", async () => {
        return new Promise((resolve, reject) => {
          this.db.all("SELECT * FROM settings", (err, rows) => {
            if (err) reject(err)
            else {
              const settings = {}
              rows.forEach((row) => {
                settings[row.key] = row.value
              })
              resolve(settings)
            }
          })
        })
      }),
    )

    ipcMain.handle(
      "save-settings",
      wrapHandler("save-settings", async (event, settings) => {
        return new Promise((resolve, reject) => {
          const stmt = this.db.prepare(
            "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)",
          )

          Object.entries(settings).forEach(([key, value]) => {
            stmt.run([key, value])
          })

          stmt.finalize((err) => {
            if (err) reject(err)
            else resolve({ success: true })
          })
        })
      }),
    )

    ipcMain.handle(
      "start-barcode-scanner",
      wrapHandler("start-barcode-scanner", async () => {
        try {
          await this.hardwareManager.setMethod("barcode")
          const result = await this.hardwareManager.start()

          await this.dbUtils.run("INSERT INTO hardware_events (event_type, success) VALUES (?, ?)", ["barcode_scan", 1])
          return result
        } catch (error) {
          await this.dbUtils.run("INSERT INTO hardware_events (event_type, success, error_message) VALUES (?, ?, ?)", [
            "barcode_scan",
            0,
            error.message,
          ])
          throw error
        }
      }),
    )

    ipcMain.handle(
      "stop-barcode-scanner",
      wrapHandler("stop-barcode-scanner", async () => {
        try {
          return await this.hardwareManager.stop()
        } catch (error) {
          console.error("Error stopping barcode scanner:", error)
          throw error
        }
      }),
    )

    ipcMain.handle(
      "start-camera",
      wrapHandler("start-camera", async () => {
        try {
          await this.hardwareManager.setMethod("camera")
          const result = await this.hardwareManager.start()

          await this.dbUtils.run("INSERT INTO hardware_events (event_type, success) VALUES (?, ?)", [
            "camera_capture",
            1,
          ])
          return result
        } catch (error) {
          await this.dbUtils.run("INSERT INTO hardware_events (event_type, success, error_message) VALUES (?, ?, ?)", [
            "camera_capture",
            0,
            error.message,
          ])
          throw error
        }
      }),
    )

    ipcMain.handle(
      "stop-camera",
      wrapHandler("stop-camera", async () => {
        try {
          return await this.hardwareManager.stop()
        } catch (error) {
          console.error("Error stopping camera:", error)
          throw error
        }
      }),
    )

    ipcMain.handle(
      "start-nfc-reader",
      wrapHandler("start-nfc-reader", async () => {
        try {
          await this.hardwareManager.setMethod("nfc")
          const result = await this.hardwareManager.start()

          await this.dbUtils.run("INSERT INTO hardware_events (event_type, success) VALUES (?, ?)", ["nfc_read", 1])
          return result
        } catch (error) {
          await this.dbUtils.run("INSERT INTO hardware_events (event_type, success, error_message) VALUES (?, ?, ?)", [
            "nfc_read",
            0,
            error.message,
          ])
          throw error
        }
      }),
    )

    ipcMain.handle(
      "stop-nfc-reader",
      wrapHandler("stop-nfc-reader", async () => {
        try {
          return await this.hardwareManager.stop()
        } catch (error) {
          console.error("Error stopping NFC reader:", error)
          throw error
        }
      }),
    )

    ipcMain.handle(
      "get-hardware-status",
      wrapHandler("get-hardware-status", async () => {
        try {
          return this.hardwareManager.getStatus()
        } catch (error) {
          throw new Error(`Failed to get hardware status: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "trigger-manual-scan",
      wrapHandler("trigger-manual-scan", async () => {
        try {
          this.hardwareManager.triggerManualScan()
          return { success: true, message: "Manual scan triggered" }
        } catch (error) {
          throw new Error(`Failed to trigger manual scan: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "set-hardware-method",
      wrapHandler("set-hardware-method", async (event, method) => {
        try {
          await this.hardwareManager.setMethod(method)
          return { success: true, method }
        } catch (error) {
          throw new Error(`Failed to set hardware method: ${error.message}`)
        }
      }),
    )

    // Data export IPC handlers
    ipcMain.handle(
      "export-to-csv",
      wrapHandler("export-to-csv", async (event, options) => {
        try {
          const { dateFrom, dateTo, employeeId } = options

          // Log export attempt
          const exportLogId = await this.dbUtils.run(
            "INSERT INTO export_log (export_type, date_range_start, date_range_end, status) VALUES (?, ?, ?, ?)",
            ["csv", dateFrom, dateTo, "pending"],
          )

          // Get attendance records
          let query = "SELECT * FROM attendance_records WHERE date BETWEEN ? AND ?"
          const params = [dateFrom, dateTo]

          if (employeeId) {
            query += " AND employee_id = ?"
            params.push(employeeId)
          }

          query += " ORDER BY date DESC, created_at DESC"
          const records = await this.dbUtils.query(query, params)

          // Show save dialog
          const saveResult = await this.exportManager.showSaveDialog(
            this.mainWindow,
            `attendance_${dateFrom}_to_${dateTo}.csv`,
            [{ name: "CSV Files", extensions: ["csv"] }],
          )

          if (saveResult.canceled) {
            await this.dbUtils.run("UPDATE export_log SET status = ? WHERE id = ?", ["cancelled", exportLogId.lastID])
            return { success: false, message: "Export cancelled" }
          }

          // Export to CSV
          const exportResult = await this.exportManager.exportToCSV(records, saveResult.filePath)

          // Generate summary
          const summary = await this.exportManager.generateSummaryReport(records)

          // Update export log
          await this.dbUtils.run("UPDATE export_log SET records_count = ?, file_path = ?, status = ? WHERE id = ?", [
            records.length,
            saveResult.filePath,
            "completed",
            exportLogId.lastID,
          ])

          return {
            success: true,
            filePath: saveResult.filePath,
            recordCount: records.length,
            summary,
          }
        } catch (error) {
          throw new Error(`CSV export failed: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "export-to-excel",
      wrapHandler("export-to-excel", async (event, options) => {
        try {
          const { dateFrom, dateTo, employeeId } = options

          // Log export attempt
          const exportLogId = await this.dbUtils.run(
            "INSERT INTO export_log (export_type, date_range_start, date_range_end, status) VALUES (?, ?, ?, ?)",
            ["excel", dateFrom, dateTo, "pending"],
          )

          // Get attendance records
          let query = "SELECT * FROM attendance_records WHERE date BETWEEN ? AND ?"
          const params = [dateFrom, dateTo]

          if (employeeId) {
            query += " AND employee_id = ?"
            params.push(employeeId)
          }

          query += " ORDER BY date DESC, created_at DESC"
          const records = await this.dbUtils.query(query, params)

          // Show save dialog
          const saveResult = await this.exportManager.showSaveDialog(
            this.mainWindow,
            `attendance_${dateFrom}_to_${dateTo}.xlsx`,
            [{ name: "Excel Files", extensions: ["xlsx", "xls"] }],
          )

          if (saveResult.canceled) {
            await this.dbUtils.run("UPDATE export_log SET status = ? WHERE id = ?", ["cancelled", exportLogId.lastID])
            return { success: false, message: "Export cancelled" }
          }

          // Export to Excel
          const exportResult = await this.exportManager.exportToExcel(records, saveResult.filePath)

          // Generate summary
          const summary = await this.exportManager.generateSummaryReport(records)

          // Update export log
          await this.dbUtils.run("UPDATE export_log SET records_count = ?, file_path = ?, status = ? WHERE id = ?", [
            records.length,
            saveResult.filePath,
            "completed",
            exportLogId.lastID,
          ])

          return {
            success: true,
            filePath: saveResult.filePath,
            recordCount: records.length,
            summary,
          }
        } catch (error) {
          throw new Error(`Excel export failed: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "export-to-pdf",
      wrapHandler("export-to-pdf", async (event, options) => {
        try {
          const { dateFrom, dateTo, employeeId } = options

          // Log export attempt
          const exportLogId = await this.dbUtils.run(
            "INSERT INTO export_log (export_type, date_range_start, date_range_end, status) VALUES (?, ?, ?, ?)",
            ["pdf", dateFrom, dateTo, "pending"],
          )

          // Get attendance records
          let query = "SELECT * FROM attendance_records WHERE date BETWEEN ? AND ?"
          const params = [dateFrom, dateTo]

          if (employeeId) {
            query += " AND employee_id = ?"
            params.push(employeeId)
          }

          query += " ORDER BY date DESC, created_at DESC"
          const records = await this.dbUtils.query(query, params)

          // Show save dialog
          const saveResult = await this.exportManager.showSaveDialog(
            this.mainWindow,
            `attendance_report_${dateFrom}_to_${dateTo}.txt`,
            [{ name: "Text Reports", extensions: ["txt"] }],
          )

          if (saveResult.canceled) {
            await this.dbUtils.run("UPDATE export_log SET status = ? WHERE id = ?", ["cancelled", exportLogId.lastID])
            return { success: false, message: "Export cancelled" }
          }

          // Export to PDF (text format)
          const exportResult = await this.exportManager.exportToPDF(records, saveResult.filePath)

          // Generate summary
          const summary = await this.exportManager.generateSummaryReport(records)

          // Update export log
          await this.dbUtils.run("UPDATE export_log SET records_count = ?, file_path = ?, status = ? WHERE id = ?", [
            records.length,
            saveResult.filePath,
            "completed",
            exportLogId.lastID,
          ])

          return {
            success: true,
            filePath: saveResult.filePath,
            recordCount: records.length,
            summary,
          }
        } catch (error) {
          throw new Error(`PDF export failed: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "get-export-logs",
      wrapHandler("get-export-logs", async (event, limit = 20) => {
        try {
          return await this.dbUtils.query("SELECT * FROM export_log ORDER BY created_at DESC LIMIT ?", [limit])
        } catch (error) {
          throw new Error(`Failed to get export logs: ${error.message}`)
        }
      }),
    )

    ipcMain.handle(
      "generate-summary-report",
      wrapHandler("generate-summary-report", async (event, options) => {
        try {
          const { dateFrom, dateTo, employeeId } = options

          let query = "SELECT * FROM attendance_records WHERE date BETWEEN ? AND ?"
          const params = [dateFrom, dateTo]

          if (employeeId) {
            query += " AND employee_id = ?"
            params.push(employeeId)
          }

          const records = await this.dbUtils.query(query, params)
          const summary = await this.exportManager.generateSummaryReport(records)

          return { success: true, summary, recordCount: records.length }
        } catch (error) {
          throw new Error(`Failed to generate summary report: ${error.message}`)
        }
      }),
    )

    // Add production-specific handlers
    ipcMain.handle(
      "get-app-info",
      wrapHandler("get-app-info", async () => {
        return {
          version: require("./package.json").version,
          platform: process.platform,
          arch: process.arch,
          isProduction: this.isProduction,
          logFile: logFile,
        }
      }),
    )

    ipcMain.handle(
      "get-logs",
      wrapHandler("get-logs", async (event, lines = 100) => {
        try {
          const logContent = fs.readFileSync(logFile, "utf8")
          const logLines = logContent.split("\n").slice(-lines).join("\n")
          return { success: true, logs: logLines }
        } catch (error) {
          return { success: false, error: error.message }
        }
      }),
    )

    ipcMain.handle(
      "clear-logs",
      wrapHandler("clear-logs", async () => {
        try {
          fs.writeFileSync(logFile, "")
          logToFile("info", "Log file cleared by user")
          return { success: true }
        } catch (error) {
          return { success: false, error: error.message }
        }
      }),
    )
  }

  calculateLateStatus(timeIn) {
    const hour = timeIn.getHours()
    const minute = timeIn.getMinutes()

    // Morning shift: 8:00 AM + 5 minutes threshold
    if (hour < 12) {
      return hour > 8 || (hour === 8 && minute > 5)
    }
    // Afternoon shift: 1:00 PM + 5 minutes threshold
    else {
      return hour > 13 || (hour === 13 && minute > 5)
    }
  }

  calculateLateMinutes(timeIn) {
    const hour = timeIn.getHours()
    const minute = timeIn.getMinutes()

    if (hour < 12) {
      // Morning shift
      const expectedTime = new Date(timeIn)
      expectedTime.setHours(8, 5, 0, 0)
      return Math.max(0, Math.floor((timeIn - expectedTime) / (1000 * 60)))
    } else {
      // Afternoon shift
      const expectedTime = new Date(timeIn)
      expectedTime.setHours(13, 5, 0, 0)
      return Math.max(0, Math.floor((timeIn - expectedTime) / (1000 * 60)))
    }
  }

  calculateHoursWorked(timeIn, timeOut) {
    const diffMs = timeOut - timeIn
    const diffHours = diffMs / (1000 * 60 * 60)

    // Subtract lunch break if worked through lunch
    const timeInHour = timeIn.getHours()
    const timeOutHour = timeOut.getHours()

    if (timeInHour < 12 && timeOutHour > 13) {
      return Math.max(0, diffHours - 1) // Subtract 1 hour lunch
    }

    return diffHours
  }

  calculateOvertimeHours(timeIn, timeOut) {
    const regularHours = 8 // 8 hours regular work
    const totalHours = this.calculateHoursWorked(timeIn, timeOut)
    return Math.max(0, totalHours - regularHours)
  }
}

// App initialization with production error handling
const attendanceApp = new AttendanceApp()

app.whenReady().then(() => {
  try {
    attendanceApp.createWindow()
    attendanceApp.setupIPC()
    logToFile("info", "Application started successfully")

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        attendanceApp.createWindow()
      }
    })
  } catch (error) {
    logToFile("error", "Application startup failed", error)
    app.quit()
  }
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    // Clean up sync manager
    if (attendanceApp.syncManager) {
      attendanceApp.syncManager.disconnect()
    }
    logToFile("info", "Application shutting down")
    app.quit()
  }
})

// Production: Handle app updates and crashes gracefully
app.on("before-quit", () => {
  logToFile("info", "Application is about to quit")
})
