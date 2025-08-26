const WebSocket = require("ws")
const fetch = require("node-fetch")

class SyncManager {
  constructor(dbUtils, mainWindow) {
    this.dbUtils = dbUtils
    this.mainWindow = mainWindow
    this.ws = null
    this.serverUrl = null
    this.isConnected = false
    this.reconnectAttempts = 0
    this.maxReconnectAttempts = 5
    this.reconnectInterval = 5000
    this.syncInterval = null
    this.autoSyncEnabled = false
    this.onStatusChangeCallback = null
  }

  async initialize(settings) {
    this.serverUrl = settings.server_url
    this.autoSyncEnabled = settings.auto_sync_interval > 0
    this.syncIntervalMs = (settings.auto_sync_interval || 300) * 1000

    if (settings.websocket_enabled === "1") {
      await this.connectWebSocket()
    }

    if (this.autoSyncEnabled) {
      this.startAutoSync()
    }
  }

  async connectWebSocket() {
    if (!this.serverUrl) {
      throw new Error("Server URL not configured")
    }

    try {
      const wsUrl = this.serverUrl.replace("http://", "ws://").replace("https://", "wss://")
      this.ws = new WebSocket(`${wsUrl}/ws/attendance`)

      this.ws.on("open", () => {
        this.isConnected = true
        this.reconnectAttempts = 0
        console.log("WebSocket connected to server")
        this.notifyStatusChange("connected")

        // Send client identification
        this.ws.send(
          JSON.stringify({
            type: "client_info",
            data: {
              client_type: "attendance_client",
              timestamp: new Date().toISOString(),
            },
          }),
        )
      })

      this.ws.on("message", (data) => {
        try {
          const message = JSON.parse(data.toString())
          this.handleServerMessage(message)
        } catch (error) {
          console.error("Error parsing WebSocket message:", error)
        }
      })

      this.ws.on("close", () => {
        this.isConnected = false
        console.log("WebSocket connection closed")
        this.notifyStatusChange("disconnected")
        this.scheduleReconnect()
      })

      this.ws.on("error", (error) => {
        console.error("WebSocket error:", error)
        this.notifyStatusChange("error", error.message)
      })
    } catch (error) {
      console.error("Failed to connect WebSocket:", error)
      throw error
    }
  }

  async handleServerMessage(message) {
    console.log("Received server message:", message)

    switch (message.type) {
      case "employee_update":
        await this.handleEmployeeUpdate(message.data)
        break
      case "sync_request":
        await this.handleSyncRequest(message.data)
        break
      case "server_status":
        this.notifyStatusChange("server_status", message.data)
        break
      case "ping":
        this.sendPong()
        break
      default:
        console.log("Unknown message type:", message.type)
    }
  }

  async handleEmployeeUpdate(data) {
    try {
      // Update local employee data
      await this.syncEmployeesFromServer()
      this.notifyStatusChange("employee_updated", data)
    } catch (error) {
      console.error("Error handling employee update:", error)
    }
  }

  async handleSyncRequest(data) {
    try {
      // Server is requesting attendance data sync
      await this.syncAttendanceToServer()
      this.notifyStatusChange("sync_completed", data)
    } catch (error) {
      console.error("Error handling sync request:", error)
    }
  }

  sendPong() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "pong", timestamp: new Date().toISOString() }))
    }
  }

  scheduleReconnect() {
    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.reconnectAttempts++
      console.log(`Scheduling reconnect attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts}`)

      setTimeout(() => {
        this.connectWebSocket().catch((error) => {
          console.error("Reconnect failed:", error)
        })
      }, this.reconnectInterval * this.reconnectAttempts)
    } else {
      console.log("Max reconnect attempts reached")
      this.notifyStatusChange("max_reconnect_reached")
    }
  }

  startAutoSync() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval)
    }

    this.syncInterval = setInterval(async () => {
      try {
        await this.performFullSync()
      } catch (error) {
        console.error("Auto sync failed:", error)
      }
    }, this.syncIntervalMs)

    console.log(`Auto sync started with interval: ${this.syncIntervalMs}ms`)
  }

  stopAutoSync() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval)
      this.syncInterval = null
      console.log("Auto sync stopped")
    }
  }

  async performFullSync() {
    console.log("Starting full sync...")
    const syncLogId = await this.logSyncStart("full")

    try {
      // Sync employees from server
      const employeeResult = await this.syncEmployeesFromServer()

      // Sync attendance to server
      const attendanceResult = await this.syncAttendanceToServer()

      await this.logSyncComplete(syncLogId, "success", employeeResult.count + attendanceResult.count)

      this.notifyStatusChange("full_sync_completed", {
        employees: employeeResult.count,
        attendance: attendanceResult.count,
      })

      return {
        success: true,
        employees: employeeResult.count,
        attendance: attendanceResult.count,
      }
    } catch (error) {
      await this.logSyncComplete(syncLogId, "failed", 0, error.message)
      throw error
    }
  }

  async syncEmployeesFromServer() {
    if (!this.serverUrl) {
      throw new Error("Server URL not configured")
    }

    console.log("Syncing employees from server...")
    const syncLogId = await this.logSyncStart("employees")

    try {
      const response = await fetch(`${this.serverUrl}/api/tables/emp_list/data`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
        timeout: 30000,
      })

      if (!response.ok) {
        throw new Error(`Server responded with status: ${response.status}`)
      }

      const employees = await response.json()

      // Clear existing employees and insert new ones
      await this.dbUtils.run("DELETE FROM emp_list")

      if (employees.length > 0) {
        const insertQuery = `
          INSERT INTO emp_list (
            uid, last_name, first_name, middle_name, username, access_level,
            password_salt, password_hash, tfa_salt, tfa_hash, department, action,
            created_at, philhealth_number, age, birth_date, contact_number, email,
            civil_status, address, hire_date, position, status, salary, id_number,
            id_barcode, tin_number, sss_number, pagibig_number, updated_at,
            profile_picture, document, nfc_code
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `

        for (const emp of employees) {
          await this.dbUtils.run(insertQuery, [
            emp.uid,
            emp.last_name,
            emp.first_name,
            emp.middle_name,
            emp.username,
            emp.access_level,
            emp.password_salt,
            emp.password_hash,
            emp.tfa_salt,
            emp.tfa_hash,
            emp.department,
            emp.action,
            emp.created_at,
            emp.philhealth_number,
            emp.age,
            emp.birth_date,
            emp.contact_number,
            emp.email,
            emp.civil_status,
            emp.address,
            emp.hire_date,
            emp.position,
            emp.status,
            emp.salary,
            emp.id_number,
            emp.id_barcode,
            emp.tin_number,
            emp.sss_number,
            emp.pagibig_number,
            emp.updated_at,
            emp.profile_picture,
            emp.document,
            emp.nfc_code,
          ])
        }
      }

      await this.logSyncComplete(syncLogId, "success", employees.length)

      console.log(`Successfully synced ${employees.length} employees`)
      return { success: true, count: employees.length }
    } catch (error) {
      await this.logSyncComplete(syncLogId, "failed", 0, error.message)
      console.error("Employee sync failed:", error)
      throw error
    }
  }

  async syncAttendanceToServer() {
    if (!this.serverUrl) {
      throw new Error("Server URL not configured")
    }

    console.log("Syncing attendance to server...")
    const syncLogId = await this.logSyncStart("attendance")

    try {
      // Get unsynced attendance records
      const unsyncedRecords = await this.dbUtils.query("SELECT * FROM attendance_records WHERE synced = 0")

      if (unsyncedRecords.length === 0) {
        await this.logSyncComplete(syncLogId, "success", 0)
        return { success: true, count: 0 }
      }

      // Send records to server
      const response = await fetch(`${this.serverUrl}/api/attendance/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          records: unsyncedRecords,
          client_id: "attendance_client",
          timestamp: new Date().toISOString(),
        }),
        timeout: 30000,
      })

      if (!response.ok) {
        throw new Error(`Server responded with status: ${response.status}`)
      }

      const result = await response.json()

      // Mark records as synced
      const recordIds = unsyncedRecords.map((record) => record.id)
      const placeholders = recordIds.map(() => "?").join(",")
      await this.dbUtils.run(`UPDATE attendance_records SET synced = 1 WHERE id IN (${placeholders})`, recordIds)

      await this.logSyncComplete(syncLogId, "success", unsyncedRecords.length)

      console.log(`Successfully synced ${unsyncedRecords.length} attendance records`)
      return { success: true, count: unsyncedRecords.length }
    } catch (error) {
      await this.logSyncComplete(syncLogId, "failed", 0, error.message)
      console.error("Attendance sync failed:", error)
      throw error
    }
  }

  async testConnection() {
    if (!this.serverUrl) {
      throw new Error("Server URL not configured")
    }

    try {
      const response = await fetch(`${this.serverUrl}/api/health`, {
        method: "GET",
        timeout: 10000,
      })

      if (response.ok) {
        const data = await response.json()
        return {
          success: true,
          status: "connected",
          server_info: data,
          timestamp: new Date().toISOString(),
        }
      } else {
        throw new Error(`Server responded with status: ${response.status}`)
      }
    } catch (error) {
      return {
        success: false,
        status: "error",
        error: error.message,
        timestamp: new Date().toISOString(),
      }
    }
  }

  async logSyncStart(syncType) {
    const result = await this.dbUtils.run("INSERT INTO sync_log (sync_type, status, server_url) VALUES (?, ?, ?)", [
      syncType,
      "started",
      this.serverUrl,
    ])
    return result.lastID
  }

  async logSyncComplete(syncLogId, status, recordsCount, errorMessage = null) {
    await this.dbUtils.run(
      "UPDATE sync_log SET status = ?, records_count = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?",
      [status, recordsCount, errorMessage, syncLogId],
    )
  }

  notifyStatusChange(status, data = null) {
    const statusData = {
      status,
      data,
      connected: this.isConnected,
      timestamp: new Date().toISOString(),
    }

    console.log("Sync status change:", statusData)

    if (this.onStatusChangeCallback) {
      this.onStatusChangeCallback(statusData)
    }

    // Send to renderer process
    if (this.mainWindow) {
      this.mainWindow.webContents.send("sync-status-change", statusData)
    }
  }

  onStatusChange(callback) {
    this.onStatusChangeCallback = callback
  }

  disconnect() {
    this.stopAutoSync()

    if (this.ws) {
      this.ws.close()
      this.ws = null
    }

    this.isConnected = false
    console.log("Sync manager disconnected")
  }

  getStatus() {
    return {
      connected: this.isConnected,
      serverUrl: this.serverUrl,
      autoSyncEnabled: this.autoSyncEnabled,
      reconnectAttempts: this.reconnectAttempts,
      timestamp: new Date().toISOString(),
    }
  }

  // Manual sync methods
  async manualSyncEmployees() {
    return await this.syncEmployeesFromServer()
  }

  async manualSyncAttendance() {
    return await this.syncAttendanceToServer()
  }

  async manualFullSync() {
    return await this.performFullSync()
  }
}

module.exports = SyncManager
