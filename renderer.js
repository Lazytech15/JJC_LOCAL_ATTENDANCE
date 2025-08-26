class AttendanceTracker {
  constructor() {
    this.currentEmployee = null
    this.settings = {}
    this.isScanning = false
    this.syncStatus = { connected: false, lastSync: null }
    this.hardwareStatus = { method: "barcode", active: false }
    this.currentTime = new Date()
    this.init()
  }

  async init() {
    await this.loadSettings()
    this.setupEventListeners()
    this.loadRecentRecords()
    this.setupHardwareMethod()
    this.startClock()
    this.loadQuickStats()
    this.setupSyncStatusMonitoring()
  }

  async loadSettings() {
    try {
      this.settings = await window.electronAPI.getSettings()
      this.updateSettingsForm()
    } catch (error) {
      console.error("Failed to load settings:", error)
    }
  }

  setupEventListeners() {
    // Time In/Out buttons
    document.getElementById("timeInBtn").addEventListener("click", () => {
      this.handleTimeAction("time_in")
    })

    document.getElementById("timeOutBtn").addEventListener("click", () => {
      this.handleTimeAction("time_out")
    })

    // Settings
    document.getElementById("settingsBtn").addEventListener("click", () => {
      this.showSettings()
    })

    document.getElementById("closeSettingsBtn").addEventListener("click", () => {
      this.hideSettings()
    })

    document.getElementById("settingsForm").addEventListener("submit", (e) => {
      e.preventDefault()
      this.saveSettings()
    })

    // Settings tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        this.switchTab(e.target.dataset.tab)
      })
    })

    // Sync actions
    document.getElementById("syncEmployeesBtn").addEventListener("click", () => {
      this.syncEmployees()
    })

    document.getElementById("testConnectionBtn").addEventListener("click", () => {
      this.testConnection()
    })

    // Maintenance actions
    document.getElementById("cleanupBtn").addEventListener("click", () => {
      this.cleanupOldRecords()
    })

    document.getElementById("vacuumBtn").addEventListener("click", () => {
      this.vacuumDatabase()
    })

    document.getElementById("backupBtn").addEventListener("click", () => {
      this.createBackup()
    })

    document.getElementById("statsBtn").addEventListener("click", () => {
      this.showDatabaseStats()
    })

    // Export functionality
    document.getElementById("exportBtn").addEventListener("click", () => {
      this.showExportModal()
    })

    document.getElementById("closeExportBtn").addEventListener("click", () => {
      this.hideExportModal()
    })

    document.getElementById("cancelExportBtn").addEventListener("click", () => {
      this.hideExportModal()
    })

    document.getElementById("exportForm").addEventListener("submit", (e) => {
      e.preventDefault()
      this.handleExport()
    })

    // Records controls
    document.getElementById("refreshRecordsBtn").addEventListener("click", () => {
      this.loadRecentRecords()
    })

    // Hardware method selection
    document.getElementById("hardwareMethod").addEventListener("change", (e) => {
      this.changeHardwareMethod(e.target.value)
    })

    // Manual input
    document.getElementById("manualSubmitBtn").addEventListener("click", () => {
      this.handleManualInput()
    })

    document.getElementById("manualIdInput").addEventListener("keypress", (e) => {
      if (e.key === "Enter") {
        this.handleManualInput()
      }
    })

    // Notification close
    document.getElementById("notificationClose").addEventListener("click", () => {
      this.hideNotification()
    })

    // Hardware event listeners
    window.electronAPI.onBarcodeScanned((event, data) => {
      this.handleScannedData(data)
    })

    window.electronAPI.onNFCRead((event, data) => {
      this.handleScannedData(data)
    })

    window.electronAPI.onSyncProgress((event, progress) => {
      this.updateSyncStatus(progress)
    })

    window.electronAPI.onSyncStatusChange((event, status) => {
      this.handleSyncStatusChange(status)
    })

    window.electronAPI.onHardwareStatusChange((event, status) => {
      this.handleHardwareStatusChange(status)
    })

    window.electronAPI.onHardwareError((event, error) => {
      this.handleHardwareError(error)
    })
  }

  switchTab(tabName) {
    // Remove active class from all tabs and content
    document.querySelectorAll(".tab-btn").forEach((btn) => btn.classList.remove("active"))
    document.querySelectorAll(".tab-content").forEach((content) => content.classList.remove("active"))

    // Add active class to selected tab and content
    document.querySelector(`[data-tab="${tabName}"]`).classList.add("active")
    document.getElementById(`${tabName}Tab`).classList.add("active")
  }

  async testConnection() {
    const testBtn = document.getElementById("testConnectionBtn")
    const originalText = testBtn.textContent
    testBtn.innerHTML = '<span class="loading"></span> Testing...'
    testBtn.disabled = true

    try {
      const result = await window.electronAPI.testConnection()
      if (result.success) {
        this.showNotification("Connection test successful!", "success")
        this.updateSyncStatusIndicator(true)
      } else {
        this.showNotification(`Connection failed: ${result.error}`, "error")
        this.updateSyncStatusIndicator(false)
      }
    } catch (error) {
      this.showNotification(`Connection test failed: ${error.message}`, "error")
      this.updateSyncStatusIndicator(false)
    } finally {
      testBtn.textContent = originalText
      testBtn.disabled = false
    }
  }

  async cleanupOldRecords() {
    const cleanupDays = document.getElementById("cleanupDays").value || 90
    const cleanupBtn = document.getElementById("cleanupBtn")
    const originalText = cleanupBtn.textContent

    if (!confirm(`Are you sure you want to delete records older than ${cleanupDays} days?`)) {
      return
    }

    cleanupBtn.innerHTML = '<span class="loading"></span> Cleaning...'
    cleanupBtn.disabled = true

    try {
      const result = await window.electronAPI.cleanOldRecords(Number.parseInt(cleanupDays))
      this.showNotification(`Successfully cleaned old records. Cutoff date: ${result.cutoff_date}`, "success")
    } catch (error) {
      this.showNotification(`Cleanup failed: ${error.message}`, "error")
    } finally {
      cleanupBtn.textContent = originalText
      cleanupBtn.disabled = false
    }
  }

  async vacuumDatabase() {
    const vacuumBtn = document.getElementById("vacuumBtn")
    const originalText = vacuumBtn.textContent

    vacuumBtn.innerHTML = '<span class="loading"></span> Optimizing...'
    vacuumBtn.disabled = true

    try {
      await window.electronAPI.vacuumDatabase()
      this.showNotification("Database optimized successfully!", "success")
    } catch (error) {
      this.showNotification(`Database optimization failed: ${error.message}`, "error")
    } finally {
      vacuumBtn.textContent = originalText
      vacuumBtn.disabled = false
    }
  }

  async createBackup() {
    const backupBtn = document.getElementById("backupBtn")
    const originalText = backupBtn.textContent

    backupBtn.innerHTML = '<span class="loading"></span> Creating...'
    backupBtn.disabled = true

    try {
      // Trigger backup creation through settings save
      await window.electronAPI.saveSettings({ backup_enabled: "1" })
      this.showNotification("Database backup created successfully!", "success")
    } catch (error) {
      this.showNotification(`Backup creation failed: ${error.message}`, "error")
    } finally {
      backupBtn.textContent = originalText
      backupBtn.disabled = false
    }
  }

  async showDatabaseStats() {
    const statsBtn = document.getElementById("statsBtn")
    const originalText = statsBtn.textContent

    statsBtn.innerHTML = '<span class="loading"></span> Loading...'
    statsBtn.disabled = true

    try {
      const stats = await window.electronAPI.getDatabaseStats()
      const statsMessage = `
Database Statistics:
• Employees: ${stats.emp_list || 0}
• Attendance Records: ${stats.attendance_records || 0}
• Sync Logs: ${stats.sync_log || 0}
• Hardware Events: ${stats.hardware_events || 0}
• Export Logs: ${stats.export_log || 0}
• File Size: ${(stats.file_size / 1024 / 1024).toFixed(2)} MB
• Last Modified: ${new Date(stats.last_modified).toLocaleString()}
      `
      alert(statsMessage)
    } catch (error) {
      this.showNotification(`Failed to get database stats: ${error.message}`, "error")
    } finally {
      statsBtn.textContent = originalText
      statsBtn.disabled = false
    }
  }

  showExportModal() {
    // Set default dates
    const today = new Date()
    const lastWeek = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000)

    document.getElementById("dateFrom").value = lastWeek.toISOString().split("T")[0]
    document.getElementById("dateTo").value = today.toISOString().split("T")[0]

    // Load employee list for filter
    this.loadEmployeeFilter()

    document.getElementById("exportModal").classList.add("show")
  }

  hideExportModal() {
    document.getElementById("exportModal").classList.remove("show")
  }

  async loadEmployeeFilter() {
    try {
      const employees = await window.electronAPI.getEmployees()
      const select = document.getElementById("employeeFilter")

      // Clear existing options except "All Employees"
      select.innerHTML = '<option value="">All Employees</option>'

      employees.forEach((emp) => {
        const option = document.createElement("option")
        option.value = emp.id_number
        option.textContent = `${emp.first_name} ${emp.last_name} (${emp.id_number})`
        select.appendChild(option)
      })
    } catch (error) {
      console.error("Failed to load employees for filter:", error)
    }
  }

  async handleExport() {
    const format = document.getElementById("exportFormat").value
    const dateFrom = document.getElementById("dateFrom").value
    const dateTo = document.getElementById("dateTo").value
    const employeeId = document.getElementById("employeeFilter").value

    if (!dateFrom || !dateTo) {
      this.showNotification("Please select date range", "warning")
      return
    }

    this.showLoadingOverlay("Exporting data...")

    try {
      const options = { dateFrom, dateTo, employeeId }
      let result

      if (format === "csv") {
        result = await window.electronAPI.exportToCSV(options)
      } else {
        result = await window.electronAPI.exportToExcel(options)
      }

      if (result.success) {
        this.showNotification(`Successfully exported ${result.count} records`, "success")
        this.hideExportModal()

        // Create and download file
        this.downloadExportedData(result.records, format, dateFrom, dateTo)
      }
    } catch (error) {
      this.showNotification(`Export failed: ${error.message}`, "error")
    } finally {
      this.hideLoadingOverlay()
    }
  }

  downloadExportedData(records, format, dateFrom, dateTo) {
    const filename = `attendance_${dateFrom}_to_${dateTo}.${format}`

    if (format === "csv") {
      const csv = this.convertToCSV(records)
      this.downloadFile(csv, filename, "text/csv")
    } else {
      // For Excel, we'll create a simple CSV for now
      // In a real implementation, you'd use a library like xlsx
      const csv = this.convertToCSV(records)
      this.downloadFile(csv, filename.replace(".excel", ".csv"), "text/csv")
    }
  }

  convertToCSV(records) {
    if (records.length === 0) return ""

    const headers = [
      "Employee ID",
      "Employee Name",
      "Date",
      "Time In",
      "Time Out",
      "Hours Worked",
      "Overtime Hours",
      "Late",
      "Late Minutes",
      "Status",
    ]

    const csvContent = [
      headers.join(","),
      ...records.map((record) => [
        record.employee_id,
        `"${record.employee_name}"`,
        record.date,
        record.time_in ? new Date(record.time_in).toLocaleString() : "",
        record.time_out ? new Date(record.time_out).toLocaleString() : "",
        record.hours_worked || 0,
        record.overtime_hours || 0,
        record.is_late ? "Yes" : "No",
        record.late_minutes || 0,
        record.status || "pending",
      ]),
    ].join("\n")

    return csvContent
  }

  downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  showLoadingOverlay(text = "Processing...") {
    const overlay = document.getElementById("loadingOverlay")
    const loadingText = document.getElementById("loadingText")
    loadingText.textContent = text
    overlay.classList.add("show")
  }

  hideLoadingOverlay() {
    document.getElementById("loadingOverlay").classList.remove("show")
  }

  startClock() {
    this.updateClock()
    setInterval(() => {
      this.updateClock()
    }, 1000)
  }

  updateClock() {
    this.currentTime = new Date()
    const timeElement = document.getElementById("currentTime")
    if (timeElement) {
      timeElement.textContent = this.currentTime.toLocaleTimeString()
    }
  }

  async loadQuickStats() {
    try {
      const employees = await window.electronAPI.getEmployees()
      const records = await window.electronAPI.getAttendanceRecords(100)

      const today = new Date().toISOString().split("T")[0]
      const todayRecords = records.filter((record) => record.date === today)

      document.getElementById("totalEmployees").textContent = employees.length
      document.getElementById("presentToday").textContent = todayRecords.filter((r) => r.time_in).length
      document.getElementById("lateToday").textContent = todayRecords.filter((r) => r.is_late).length
      document.getElementById("overtimeToday").textContent = todayRecords.filter((r) => r.overtime_hours > 0).length
      document.getElementById("todayCount").textContent = todayRecords.length
    } catch (error) {
      console.error("Failed to load quick stats:", error)
    }
  }

  setupSyncStatusMonitoring() {
    // Check sync status periodically
    setInterval(async () => {
      try {
        const status = await window.electronAPI.getSyncStatus()
        this.updateSyncStatusIndicator(status.connected)
      } catch (error) {
        this.updateSyncStatusIndicator(false)
      }
    }, 30000) // Check every 30 seconds
  }

  updateSyncStatusIndicator(isOnline) {
    const syncStatus = document.getElementById("syncStatus")
    const indicator = syncStatus.querySelector(".status-indicator")
    const text = syncStatus.querySelector("span:last-child")

    if (isOnline) {
      indicator.classList.remove("offline")
      indicator.classList.add("online")
      text.textContent = "Online"
    } else {
      indicator.classList.remove("online")
      indicator.classList.add("offline")
      text.textContent = "Offline"
    }
  }

  handleSyncStatusChange(status) {
    console.log("Sync status changed:", status)
    this.syncStatus = status
    this.updateSyncStatusIndicator(status.connected)

    if (status.status === "full_sync_completed") {
      this.showNotification(
        `Sync completed: ${status.data.employees} employees, ${status.data.attendance} attendance records`,
        "success",
      )
      this.loadRecentRecords()
      this.loadQuickStats()
    }
  }

  handleHardwareStatusChange(status) {
    console.log("Hardware status changed:", status)
    this.hardwareStatus = status

    const hardwareStatus = document.getElementById("hardwareStatus")
    const indicator = document.getElementById("hardwareIndicator")
    const text = document.getElementById("hardwareStatusText")

    if (hardwareStatus && indicator && text) {
      indicator.className = "hardware-indicator"

      switch (status.status) {
        case "active":
          indicator.classList.add("ready")
          text.textContent = `${status.method} Active`
          break
        case "scanning":
          indicator.classList.add("scanning")
          text.textContent = "Scanning..."
          break
        case "error":
          indicator.classList.add("error")
          text.textContent = "Error"
          break
        default:
          indicator.classList.add("ready")
          text.textContent = "Ready"
      }
    }
  }

  handleHardwareError(error) {
    console.error("Hardware error:", error)
    this.showNotification(`Hardware error: ${error.error}`, "error")
  }

  async setupHardwareMethod() {
    const method = this.settings.hardware_method || "barcode"
    document.getElementById("hardwareMethod").value = method
    await this.changeHardwareMethod(method)
  }

  async changeHardwareMethod(method) {
    // Stop current method
    if (this.isScanning) {
      await this.stopCurrentMethod()
    }

    // Update settings
    this.settings.hardware_method = method
    await window.electronAPI.saveSettings({ hardware_method: method })

    // Show/hide manual input
    const manualInput = document.getElementById("manualInput")
    if (method === "manual") {
      manualInput.style.display = "flex"
    } else {
      manualInput.style.display = "none"
      await this.startMethod(method)
    }
  }

  async startMethod(method) {
    try {
      this.isScanning = true
      switch (method) {
        case "barcode":
          await window.electronAPI.startBarcodeScanner()
          break
        case "camera":
          await window.electronAPI.startCamera()
          break
        case "nfc":
          await window.electronAPI.startNFCReader()
          break
      }
    } catch (error) {
      console.error(`Failed to start ${method}:`, error)
      this.showNotification(`Failed to start ${method}`, "error")
    }
  }

  async stopCurrentMethod() {
    try {
      const method = this.settings.hardware_method
      switch (method) {
        case "barcode":
          await window.electronAPI.stopBarcodeScanner()
          break
        case "camera":
          await window.electronAPI.stopCamera()
          break
        case "nfc":
          await window.electronAPI.stopNFCReader()
          break
      }
      this.isScanning = false
    } catch (error) {
      console.error("Failed to stop current method:", error)
    }
  }

  handleManualInput() {
    const input = document.getElementById("manualIdInput")
    const employeeId = input.value.trim()

    if (employeeId) {
      this.handleScannedData(employeeId)
      input.value = ""
    }
  }

  async handleScannedData(data) {
    try {
      // Show scan indicator
      const scanIndicator = document.getElementById("scanIndicator")
      if (scanIndicator) {
        scanIndicator.classList.add("active")
        setTimeout(() => scanIndicator.classList.remove("active"), 2000)
      }

      // Find employee by scanned data
      const employees = await window.electronAPI.getEmployees()
      const employee = employees.find(
        (emp) => emp.id_barcode === data || emp.nfc_code === data || emp.id_number === data,
      )

      if (employee) {
        this.currentEmployee = employee
        this.updateEmployeeDisplay(employee)
        this.showNotification(`Employee found: ${employee.first_name} ${employee.last_name}`, "success")
      } else {
        this.showNotification("Employee not found", "error")
      }
    } catch (error) {
      console.error("Error handling scanned data:", error)
      this.showNotification("Error processing scan", "error")
    }
  }

  updateEmployeeDisplay(employee) {
    const nameElement = document.getElementById("employeeName")
    const detailsElement = document.getElementById("employeeDetails")
    const photoElement = document.getElementById("employeePhoto")
    const statusElement = document.getElementById("employeeStatus")

    nameElement.textContent = `${employee.first_name} ${employee.last_name}`
    detailsElement.textContent = `${employee.position} - ${employee.department}`

    // Update photo if available
    if (employee.profile_picture) {
      photoElement.src = `data:image/jpeg;base64,${employee.profile_picture}`
    } else {
      photoElement.src = "assets/default-avatar.png"
    }

    // Clear previous status
    statusElement.innerHTML = ""

    // Update current status display
    this.updateCurrentAttendanceStatus(employee)
  }

  async updateCurrentAttendanceStatus(employee) {
    try {
      const records = await window.electronAPI.getAttendanceRecords(50)
      const today = new Date().toISOString().split("T")[0]
      const todayRecord = records.find((r) => r.employee_id === employee.id_number && r.date === today)

      const statusElement = document.getElementById("attendanceStatus")
      const timeInDisplay = document.getElementById("timeInDisplay")
      const timeInValue = document.getElementById("timeInValue")

      if (todayRecord && todayRecord.time_in) {
        if (todayRecord.time_out) {
          statusElement.textContent = "Clocked Out"
          statusElement.className = "status-value clocked-out"
        } else {
          statusElement.textContent = "Clocked In"
          statusElement.className = "status-value clocked-in"
        }
        timeInDisplay.style.display = "flex"
        timeInValue.textContent = new Date(todayRecord.time_in).toLocaleTimeString()
      } else {
        statusElement.textContent = "Not Clocked In"
        statusElement.className = "status-value not-clocked"
        timeInDisplay.style.display = "none"
      }
    } catch (error) {
      console.error("Failed to update attendance status:", error)
    }
  }

  async handleTimeAction(action) {
    if (!this.currentEmployee) {
      this.showNotification("Please scan your ID first", "warning")
      return
    }

    try {
      const result = await window.electronAPI.recordAttendance({
        employeeId: this.currentEmployee.id_number,
        type: action,
      })

      if (result.success) {
        this.updateEmployeeStatus(result, action)
        this.loadRecentRecords()
        this.loadQuickStats()

        const actionText = action === "time_in" ? "Time In" : "Time Out"
        this.showNotification(`${actionText} recorded successfully!`, "success")

        // Add success animation
        const button = document.getElementById(action === "time_in" ? "timeInBtn" : "timeOutBtn")
        button.classList.add("success-pulse")
        setTimeout(() => button.classList.remove("success-pulse"), 600)

        // Update current status
        this.updateCurrentAttendanceStatus(this.currentEmployee)

        // Clear current employee after a delay
        setTimeout(() => {
          this.clearCurrentEmployee()
        }, 3000)
      }
    } catch (error) {
      console.error("Error recording attendance:", error)
      this.showNotification(error.message, "error")
    }
  }

  updateEmployeeStatus(result, action) {
    const statusElement = document.getElementById("employeeStatus")
    statusElement.innerHTML = ""

    if (action === "time_in") {
      if (result.isLate) {
        const lateBadge = document.createElement("span")
        lateBadge.className = "status-badge late"
        lateBadge.textContent = `Late by ${result.lateMinutes} minutes`
        statusElement.appendChild(lateBadge)
      } else {
        const onTimeBadge = document.createElement("span")
        onTimeBadge.className = "status-badge on-time"
        onTimeBadge.textContent = "On Time"
        statusElement.appendChild(onTimeBadge)
      }
    } else if (action === "time_out") {
      const hoursBadge = document.createElement("span")
      hoursBadge.className = "status-badge"
      hoursBadge.textContent = `${result.hoursWorked.toFixed(2)} hours worked`
      statusElement.appendChild(hoursBadge)

      if (result.overtimeHours > 0) {
        const overtimeBadge = document.createElement("span")
        overtimeBadge.className = "status-badge overtime"
        overtimeBadge.textContent = `${result.overtimeHours.toFixed(2)} hours overtime`
        statusElement.appendChild(overtimeBadge)
      }
    }
  }

  clearCurrentEmployee() {
    this.currentEmployee = null
    document.getElementById("employeeName").textContent = "Ready to Scan"
    document.getElementById("employeeDetails").textContent = "Please scan your ID to continue"
    document.getElementById("employeePhoto").src = "assets/default-avatar.png"
    document.getElementById("employeeStatus").innerHTML = ""
    document.getElementById("attendanceStatus").textContent = "Not Clocked In"
    document.getElementById("timeInDisplay").style.display = "none"
  }

  async loadRecentRecords() {
    try {
      const maxRecords = this.settings.max_records_display || 50
      const records = await window.electronAPI.getAttendanceRecords(Number.parseInt(maxRecords))
      this.updateRecordsTable(records)
    } catch (error) {
      console.error("Error loading records:", error)
    }
  }

  updateRecordsTable(records) {
    const tbody = document.getElementById("recordsTableBody")
    const emptyState = document.getElementById("emptyState")

    if (records.length === 0) {
      tbody.innerHTML = ""
      emptyState.style.display = "block"
      return
    }

    emptyState.style.display = "none"
    tbody.innerHTML = ""

    records.forEach((record) => {
      const row = document.createElement("tr")

      const timeIn = record.time_in ? new Date(record.time_in).toLocaleTimeString() : "-"
      const timeOut = record.time_out ? new Date(record.time_out).toLocaleTimeString() : "-"
      const hoursWorked = record.hours_worked ? record.hours_worked.toFixed(2) : "-"
      const overtime = record.overtime_hours ? record.overtime_hours.toFixed(2) : "0"

      let statusText = "Present"
      if (record.is_late) statusText = "Late"
      if (record.overtime_hours > 0) statusText += " + OT"

      const syncBadge = record.synced
        ? '<span class="sync-badge synced">Synced</span>'
        : '<span class="sync-badge pending">Pending</span>'

      row.innerHTML = `
                <td>${record.employee_name}</td>
                <td>${record.date}</td>
                <td>${timeIn}</td>
                <td>${timeOut}</td>
                <td>${hoursWorked}</td>
                <td>${overtime}</td>
                <td>${statusText}</td>
                <td>${syncBadge}</td>
            `

      tbody.appendChild(row)
    })
  }

  showSettings() {
    document.getElementById("settingsModal").classList.add("show")
    // Load current settings into all tabs
    this.updateSettingsForm()
  }

  hideSettings() {
    document.getElementById("settingsModal").classList.remove("show")
  }

  updateSettingsForm() {
    // General tab
    document.getElementById("serverUrl").value = this.settings.server_url || ""
    document.getElementById("lateThreshold").value = this.settings.late_threshold || "5"
    document.getElementById("maxRecordsDisplay").value = this.settings.max_records_display || "50"

    // Schedule tab
    document.getElementById("morningStart").value = this.settings.morning_start || "08:00"
    document.getElementById("morningEnd").value = this.settings.morning_end || "12:00"
    document.getElementById("afternoonStart").value = this.settings.afternoon_start || "13:00"
    document.getElementById("afternoonEnd").value = this.settings.afternoon_end || "17:00"

    // Sync tab
    document.getElementById("autoSyncInterval").value = this.settings.auto_sync_interval || "300"
    document.getElementById("websocketEnabled").checked = this.settings.websocket_enabled === "1"

    // Maintenance tab
    document.getElementById("cleanupDays").value = this.settings.cleanup_days || "90"
  }

  async saveSettings() {
    const newSettings = {
      // General settings
      server_url: document.getElementById("serverUrl").value,
      late_threshold: document.getElementById("lateThreshold").value,
      max_records_display: document.getElementById("maxRecordsDisplay").value,

      // Schedule settings
      morning_start: document.getElementById("morningStart").value,
      morning_end: document.getElementById("morningEnd").value,
      afternoon_start: document.getElementById("afternoonStart").value,
      afternoon_end: document.getElementById("afternoonEnd").value,

      // Sync settings
      auto_sync_interval: document.getElementById("autoSyncInterval").value,
      websocket_enabled: document.getElementById("websocketEnabled").checked ? "1" : "0",
    }

    // Validate settings
    if (!this.validateSettings(newSettings)) {
      return
    }

    try {
      await window.electronAPI.saveSettings(newSettings)
      this.settings = { ...this.settings, ...newSettings }
      this.showNotification("Settings saved successfully!", "success")
      this.hideSettings()

      // Reload components that depend on settings
      this.loadRecentRecords()
    } catch (error) {
      console.error("Error saving settings:", error)
      this.showNotification("Failed to save settings", "error")
    }
  }

  validateSettings(settings) {
    // Validate server URL
    if (settings.server_url && !this.isValidUrl(settings.server_url)) {
      this.showNotification("Please enter a valid server URL", "error")
      return false
    }

    // Validate numeric fields
    const numericFields = ["late_threshold", "max_records_display", "auto_sync_interval"]
    for (const field of numericFields) {
      const value = Number.parseInt(settings[field])
      if (isNaN(value) || value < 0) {
        this.showNotification(`Please enter a valid value for ${field.replace("_", " ")}`, "error")
        return false
      }
    }

    // Validate time fields
    const timeFields = ["morning_start", "morning_end", "afternoon_start", "afternoon_end"]
    for (const field of timeFields) {
      if (!this.isValidTime(settings[field])) {
        this.showNotification(`Please enter a valid time for ${field.replace("_", " ")}`, "error")
        return false
      }
    }

    return true
  }

  isValidUrl(string) {
    try {
      new URL(string)
      return true
    } catch (_) {
      return false
    }
  }

  isValidTime(time) {
    return /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(time)
  }

  async syncEmployees() {
    const serverUrl = document.getElementById("serverUrl").value
    if (!serverUrl) {
      this.showNotification("Please enter server URL first", "warning")
      return
    }

    const syncBtn = document.getElementById("syncEmployeesBtn")
    const originalText = syncBtn.textContent
    syncBtn.innerHTML = '<span class="loading"></span> Syncing...'
    syncBtn.disabled = true

    try {
      const result = await window.electronAPI.syncEmployees(serverUrl)
      this.showNotification(`Successfully synced ${result.count} employees`, "success")
      this.updateSyncStatusIndicator(true)
      this.loadQuickStats()
    } catch (error) {
      console.error("Sync failed:", error)
      this.showNotification(`Sync failed: ${error.message}`, "error")
      this.updateSyncStatusIndicator(false)
    } finally {
      syncBtn.textContent = originalText
      syncBtn.disabled = false
    }
  }

  showNotification(message, type = "success") {
    const notification = document.getElementById("notification")
    const messageElement = document.getElementById("notificationMessage")

    notification.className = `notification ${type}`
    messageElement.textContent = message
    notification.classList.add("show")

    // Auto hide after 5 seconds
    setTimeout(() => {
      this.hideNotification()
    }, 5000)
  }

  hideNotification() {
    document.getElementById("notification").classList.remove("show")
  }

  updateSyncStatus(progress) {
    // Update sync progress if needed
    console.log("Sync progress:", progress)
  }
}

// Initialize the application
document.addEventListener("DOMContentLoaded", () => {
  new AttendanceTracker()
})
