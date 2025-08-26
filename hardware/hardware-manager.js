const BarcodeScanner = require("./barcode-scanner")
const CameraScanner = require("./camera-scanner")
const NFCReader = require("./nfc-reader")

class HardwareManager {
  constructor() {
    this.barcodeScanner = new BarcodeScanner()
    this.cameraScanner = new CameraScanner()
    this.nfcReader = new NFCReader()
    this.currentMethod = "barcode"
    this.isActive = false
    this.onDataCallback = null
    this.onErrorCallback = null
    this.onStatusChangeCallback = null
  }

  async setMethod(method) {
    // Stop current method
    await this.stop()

    this.currentMethod = method

    // Start new method if was previously active
    if (this.isActive) {
      await this.start()
    }
  }

  async start() {
    try {
      this.isActive = true

      switch (this.currentMethod) {
        case "barcode":
          await this.startBarcodeScanner()
          break
        case "camera":
          await this.startCameraScanner()
          break
        case "nfc":
          await this.startNFCReader()
          break
        case "manual":
          // Manual input doesn't require hardware initialization
          break
        default:
          throw new Error(`Unknown hardware method: ${this.currentMethod}`)
      }

      this.notifyStatusChange("active", this.currentMethod)
      return { success: true, method: this.currentMethod }
    } catch (error) {
      this.isActive = false
      this.notifyStatusChange("error", this.currentMethod, error.message)
      throw error
    }
  }

  async stop() {
    this.isActive = false

    try {
      // Stop all hardware methods
      this.barcodeScanner.disconnect()
      this.cameraScanner.stopScanning()
      this.nfcReader.stopReading()

      this.notifyStatusChange("stopped", this.currentMethod)
      return { success: true }
    } catch (error) {
      console.error("Error stopping hardware:", error)
      throw error
    }
  }

  async startBarcodeScanner() {
    this.barcodeScanner.onData((data) => {
      this.handleData(data, "barcode")
    })

    this.barcodeScanner.onError((error) => {
      this.handleError(error, "barcode")
    })

    await this.barcodeScanner.connect()
  }

  async startCameraScanner() {
    this.cameraScanner.onData((data) => {
      this.handleData(data, "camera")
    })

    this.cameraScanner.onError((error) => {
      this.handleError(error, "camera")
    })

    await this.cameraScanner.startScanning()
  }

  async startNFCReader() {
    this.nfcReader.onData((data) => {
      this.handleData(data, "nfc")
    })

    this.nfcReader.onError((error) => {
      this.handleError(error, "nfc")
    })

    await this.nfcReader.startReading()
  }

  handleData(data, method) {
    console.log(`Data received from ${method}:`, data)

    if (this.onDataCallback) {
      this.onDataCallback({
        data,
        method,
        timestamp: new Date().toISOString(),
      })
    }
  }

  handleError(error, method) {
    console.error(`Error from ${method}:`, error)

    if (this.onErrorCallback) {
      this.onErrorCallback({
        error: error.message,
        method,
        timestamp: new Date().toISOString(),
      })
    }

    this.notifyStatusChange("error", method, error.message)
  }

  notifyStatusChange(status, method, message = null) {
    if (this.onStatusChangeCallback) {
      this.onStatusChangeCallback({
        status,
        method,
        message,
        timestamp: new Date().toISOString(),
      })
    }
  }

  getStatus() {
    const baseStatus = {
      active: this.isActive,
      currentMethod: this.currentMethod,
      timestamp: new Date().toISOString(),
    }

    switch (this.currentMethod) {
      case "barcode":
        return { ...baseStatus, ...this.barcodeScanner.getStatus() }
      case "camera":
        return { ...baseStatus, ...this.cameraScanner.getStatus() }
      case "nfc":
        return { ...baseStatus, ...this.nfcReader.getStatus() }
      default:
        return baseStatus
    }
  }

  onData(callback) {
    this.onDataCallback = callback
  }

  onError(callback) {
    this.onErrorCallback = callback
  }

  onStatusChange(callback) {
    this.onStatusChangeCallback = callback
  }

  // Manual trigger methods for testing
  triggerManualScan() {
    switch (this.currentMethod) {
      case "camera":
        this.cameraScanner.manualScan()
        break
      case "nfc":
        this.nfcReader.manualRead()
        break
    }
  }
}

module.exports = HardwareManager
