const { spawn } = require("child_process")
const path = require("path")
const fs = require("fs")
const NodeWebcam = require("node-webcam")
const Jimp = require("jimp")
const jsQR = require("jsqr")

class CameraScanner {
  constructor() {
    this.isScanning = false
    this.onDataCallback = null
    this.onErrorCallback = null
    this.scanProcess = null
    this.tempDir = path.join(__dirname, "..", "temp")
    this.webcam = null
    this.scanInterval = null
  }

  async initialize() {
    // Ensure temp directory exists
    if (!fs.existsSync(this.tempDir)) {
      fs.mkdirSync(this.tempDir, { recursive: true })
    }

    // Configure webcam
    this.webcam = NodeWebcam.create({
      width: 1280,
      height: 720,
      quality: 100,
      delay: 0,
      saveShots: true,
      output: "jpeg",
      device: false, // Use default camera
      callbackReturn: "location",
      verbose: false,
    })
  }

  async startScanning() {
    try {
      await this.initialize()
      this.isScanning = true
      console.log("Camera scanner started - real camera mode")

      // Start continuous scanning
      this.scanInterval = setInterval(() => {
        this.captureAndScan()
      }, 1500) // Scan every 1.5 seconds

      return true
    } catch (error) {
      console.error("Failed to start camera scanner:", error)
      if (this.onErrorCallback) {
        this.onErrorCallback(error)
      }
      throw error
    }
  }

  async captureAndScan() {
    if (!this.isScanning) return

    try {
      const imagePath = path.join(this.tempDir, `scan_${Date.now()}.jpg`)

      // Capture image from webcam
      this.webcam.capture(imagePath, (err, data) => {
        if (err) {
          console.error("Camera capture error:", err)
          if (this.onErrorCallback) {
            this.onErrorCallback(err)
          }
          return
        }

        // Process the captured image for barcodes/QR codes
        this.processImage(imagePath)
      })
    } catch (error) {
      console.error("Camera scan error:", error)
      if (this.onErrorCallback) {
        this.onErrorCallback(error)
      }
    }
  }

  async processImage(imagePath) {
    try {
      // Read and process image with Jimp
      const image = await Jimp.read(imagePath)
      const { data, width, height } = image.bitmap

      // Convert to format expected by jsQR
      const code = jsQR(data, width, height, {
        inversionAttempts: "dontInvert",
      })

      if (code) {
        console.log("Barcode/QR code detected:", code.data)
        if (this.onDataCallback) {
          this.onDataCallback(code.data)
        }
      }

      // Clean up temporary file
      fs.unlink(imagePath, (err) => {
        if (err) console.error("Error deleting temp file:", err)
      })
    } catch (error) {
      console.error("Image processing error:", error)
      if (this.onErrorCallback) {
        this.onErrorCallback(error)
      }
    }
  }

  stopScanning() {
    this.isScanning = false

    if (this.scanInterval) {
      clearInterval(this.scanInterval)
      this.scanInterval = null
    }

    if (this.scanProcess) {
      this.scanProcess.kill()
      this.scanProcess = null
    }

    console.log("Camera scanner stopped")
  }

  onData(callback) {
    this.onDataCallback = callback
  }

  onError(callback) {
    this.onErrorCallback = callback
  }

  getStatus() {
    return {
      scanning: this.isScanning,
      method: "camera",
      hasCamera: this.webcam !== null,
    }
  }

  // Method to manually trigger a scan
  manualScan() {
    if (this.isScanning) {
      this.captureAndScan()
    }
  }
}

module.exports = CameraScanner
