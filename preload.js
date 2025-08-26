const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("electronAPI", {
  // Employee management
  getEmployees: () => ipcRenderer.invoke("get-employees"),

  // Attendance recording
  recordAttendance: (data) => ipcRenderer.invoke("record-attendance", data),
  getAttendanceRecords: (limit) => ipcRenderer.invoke("get-attendance-records", limit),

  // Server synchronization
  syncEmployees: (serverUrl) => ipcRenderer.invoke("sync-employees", serverUrl),
  syncAttendance: () => ipcRenderer.invoke("sync-attendance"),
  fullSync: () => ipcRenderer.invoke("full-sync"),
  testConnection: () => ipcRenderer.invoke("test-connection"),
  getSyncStatus: () => ipcRenderer.invoke("get-sync-status"),
  getSyncLogs: (limit) => ipcRenderer.invoke("get-sync-logs", limit),
  toggleAutoSync: (enabled) => ipcRenderer.invoke("toggle-auto-sync", enabled),
  setSyncInterval: (intervalSeconds) => ipcRenderer.invoke("set-sync-interval", intervalSeconds),
  connectWebSocket: () => ipcRenderer.invoke("connect-websocket"),
  disconnectWebSocket: () => ipcRenderer.invoke("disconnect-websocket"),

  // Settings management
  getSettings: () => ipcRenderer.invoke("get-settings"),
  saveSettings: (settings) => ipcRenderer.invoke("save-settings", settings),

  // Hardware methods
  startBarcodeScanner: () => ipcRenderer.invoke("start-barcode-scanner"),
  stopBarcodeScanner: () => ipcRenderer.invoke("stop-barcode-scanner"),
  startCamera: () => ipcRenderer.invoke("start-camera"),
  stopCamera: () => ipcRenderer.invoke("stop-camera"),
  startNFCReader: () => ipcRenderer.invoke("start-nfc-reader"),
  stopNFCReader: () => ipcRenderer.invoke("stop-nfc-reader"),

  getHardwareStatus: () => ipcRenderer.invoke("get-hardware-status"),
  triggerManualScan: () => ipcRenderer.invoke("trigger-manual-scan"),
  setHardwareMethod: (method) => ipcRenderer.invoke("set-hardware-method", method),

  exportToCSV: (options) => ipcRenderer.invoke("export-to-csv", options),
  exportToExcel: (options) => ipcRenderer.invoke("export-to-excel", options),
  exportToPDF: (options) => ipcRenderer.invoke("export-to-pdf", options),
  getExportLogs: (limit) => ipcRenderer.invoke("get-export-logs", limit),
  generateSummaryReport: (options) => ipcRenderer.invoke("generate-summary-report", options),

  // Database utilities
  getDatabaseStats: () => ipcRenderer.invoke("get-database-stats"),
  cleanOldRecords: (daysToKeep) => ipcRenderer.invoke("clean-old-records", daysToKeep),
  vacuumDatabase: () => ipcRenderer.invoke("vacuum-database"),

  // Event listeners
  onBarcodeScanned: (callback) => ipcRenderer.on("barcode-scanned", callback),
  onNFCRead: (callback) => ipcRenderer.on("nfc-read", callback),
  onSyncProgress: (callback) => ipcRenderer.on("sync-progress", callback),
  onSyncStatusChange: (callback) => ipcRenderer.on("sync-status-change", callback),

  onHardwareError: (callback) => ipcRenderer.on("hardware-error", callback),
  onHardwareStatusChange: (callback) => ipcRenderer.on("hardware-status-change", callback),

  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel),
})
