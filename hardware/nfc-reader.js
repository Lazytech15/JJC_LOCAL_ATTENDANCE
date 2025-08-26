const { NFC } = require("nfc-pcsc")
const EventEmitter = require("events")

class NFCReader extends EventEmitter {
  constructor() {
    super()
    this.isReading = false
    this.onDataCallback = null
    this.onErrorCallback = null
    this.nfc = null
    this.reader = null
  }

  async startReading() {
    try {
      this.isReading = true
      console.log("NFC reader started - real hardware mode")

      // Initialize NFC
      this.nfc = new NFC()

      this.nfc.on("reader", (reader) => {
        console.log(`NFC reader detected: ${reader.reader.name}`)
        this.reader = reader

        reader.on("card", (card) => {
          console.log("NFC card detected:", card)

          // Extract card UID or data
          let cardData = card.uid || card.data
          if (cardData) {
            // Convert buffer to hex string if needed
            if (Buffer.isBuffer(cardData)) {
              cardData = cardData.toString("hex").toUpperCase()
            }

            console.log("NFC card data:", cardData)
            if (this.onDataCallback) {
              this.onDataCallback(`NFC${cardData}`)
            }
          }
        })

        reader.on("card.off", (card) => {
          console.log("NFC card removed")
        })

        reader.on("error", (err) => {
          console.error("NFC reader error:", err)
          if (this.onErrorCallback) {
            this.onErrorCallback(err)
          }
        })
      })

      this.nfc.on("error", (err) => {
        console.error("NFC error:", err)
        if (this.onErrorCallback) {
          this.onErrorCallback(err)
        }
      })

      return true
    } catch (error) {
      console.error("Failed to start NFC reader:", error)
      this.isReading = false
      throw error
    }
  }

  stopReading() {
    this.isReading = false

    try {
      if (this.reader) {
        this.reader.close()
        this.reader = null
      }

      if (this.nfc) {
        this.nfc.close()
        this.nfc = null
      }
    } catch (error) {
      console.error("Error stopping NFC reader:", error)
    }

    console.log("NFC reader stopped")
  }

  onData(callback) {
    this.onDataCallback = callback
  }

  onError(callback) {
    this.onErrorCallback = callback
  }

  getStatus() {
    return {
      reading: this.isReading,
      method: "nfc",
      hasReader: this.reader !== null,
    }
  }

  // Method to manually trigger a read (for testing)
  manualRead() {
    if (this.isReading && this.reader) {
      console.log("Manual NFC read triggered - waiting for card...")
    }
  }
}

module.exports = NFCReader
