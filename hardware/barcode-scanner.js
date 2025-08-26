const { SerialPort } = require("serialport")
const { ReadlineParser } = require("@serialport/parser-readline")

class BarcodeScanner {
  constructor() {
    this.port = null
    this.parser = null
    this.isConnected = false
    this.onDataCallback = null
    this.onErrorCallback = null
  }

  async findScanner() {
    try {
      const ports = await SerialPort.list()

      // Look for common barcode scanner vendors
      const scannerVendors = ["0403", "067b", "05e0", "1a86", "10c4"]
      const scannerPort = ports.find((port) =>
        scannerVendors.some((vendor) => port.vendorId && port.vendorId.toLowerCase().includes(vendor)),
      )

      if (scannerPort) {
        return scannerPort.path
      }

      // Fallback to first available COM port on Windows or USB port on Linux/Mac
      const fallbackPort = ports.find(
        (port) => port.path.includes("COM") || port.path.includes("ttyUSB") || port.path.includes("ttyACM"),
      )

      return fallbackPort ? fallbackPort.path : null
    } catch (error) {
      console.error("Error finding barcode scanner:", error)
      return null
    }
  }

  async connect() {
    try {
      const portPath = await this.findScanner()

      if (!portPath) {
        throw new Error("No barcode scanner found. Please check connection.")
      }

      this.port = new SerialPort({
        path: portPath,
        baudRate: 9600,
        dataBits: 8,
        parity: "none",
        stopBits: 1,
        flowControl: false,
      })

      this.parser = this.port.pipe(new ReadlineParser({ delimiter: "\r\n" }))

      this.port.on("open", () => {
        this.isConnected = true
        console.log("Barcode scanner connected on", portPath)
      })

      this.port.on("error", (error) => {
        this.isConnected = false
        console.error("Barcode scanner error:", error)
        if (this.onErrorCallback) {
          this.onErrorCallback(error)
        }
      })

      this.port.on("close", () => {
        this.isConnected = false
        console.log("Barcode scanner disconnected")
      })

      this.parser.on("data", (data) => {
        const barcode = data.trim()
        if (barcode && this.onDataCallback) {
          console.log("Barcode scanned:", barcode)
          this.onDataCallback(barcode)
        }
      })

      return true
    } catch (error) {
      console.error("Failed to connect to barcode scanner:", error)
      throw error
    }
  }

  disconnect() {
    if (this.port && this.port.isOpen) {
      this.port.close()
    }
    this.isConnected = false
  }

  onData(callback) {
    this.onDataCallback = callback
  }

  onError(callback) {
    this.onErrorCallback = callback
  }

  getStatus() {
    return {
      connected: this.isConnected,
      port: this.port ? this.port.path : null,
    }
  }
}

module.exports = BarcodeScanner
