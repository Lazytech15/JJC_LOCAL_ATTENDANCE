const fs = require("fs")
const path = require("path")
const { dialog } = require("electron")
const XLSX = require("xlsx")
const PDFDocument = require("pdfkit")

class ExportManager {
  constructor(dbUtils) {
    this.dbUtils = dbUtils
  }

  async exportToCSV(records, filePath) {
    try {
      // CSV headers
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

      // Convert records to CSV format
      const csvRows = [headers.join(",")]

      records.forEach((record) => {
        const row = [
          record.employee_id || "",
          `"${record.employee_name || ""}"`,
          record.date || "",
          record.time_in ? new Date(record.time_in).toLocaleTimeString() : "",
          record.time_out ? new Date(record.time_out).toLocaleTimeString() : "",
          record.hours_worked || "0",
          record.overtime_hours || "0",
          record.is_late ? "Yes" : "No",
          record.late_minutes || "0",
          record.time_out ? "Complete" : "Incomplete",
        ]
        csvRows.push(row.join(","))
      })

      const csvContent = csvRows.join("\n")
      fs.writeFileSync(filePath, csvContent, "utf8")

      return { success: true, filePath, recordCount: records.length }
    } catch (error) {
      throw new Error(`CSV export failed: ${error.message}`)
    }
  }

  async exportToExcel(records, filePath) {
    try {
      const workbook = XLSX.utils.book_new()

      // Prepare data for Excel
      const excelData = records.map((record) => ({
        "Employee ID": record.employee_id || "",
        "Employee Name": record.employee_name || "",
        Date: record.date || "",
        "Time In": record.time_in ? new Date(record.time_in).toLocaleTimeString() : "",
        "Time Out": record.time_out ? new Date(record.time_out).toLocaleTimeString() : "",
        "Hours Worked": record.hours_worked || "0",
        "Overtime Hours": record.overtime_hours || "0",
        Late: record.is_late ? "Yes" : "No",
        "Late Minutes": record.late_minutes || "0",
        Status: record.time_out ? "Complete" : "Incomplete",
      }))

      // Create worksheet from data
      const worksheet = XLSX.utils.json_to_sheet(excelData)

      // Set column widths
      const colWidths = [
        { wch: 12 }, // Employee ID
        { wch: 20 }, // Employee Name
        { wch: 12 }, // Date
        { wch: 10 }, // Time In
        { wch: 10 }, // Time Out
        { wch: 12 }, // Hours Worked
        { wch: 12 }, // Overtime Hours
        { wch: 8 }, // Late
        { wch: 12 }, // Late Minutes
        { wch: 10 }, // Status
      ]
      worksheet["!cols"] = colWidths

      // Add worksheet to workbook
      XLSX.utils.book_append_sheet(workbook, worksheet, "Attendance Records")

      // Generate summary sheet
      const summary = await this.generateSummaryReport(records)
      const summaryData = [
        { Metric: "Total Records", Value: summary.totalRecords },
        { Metric: "Complete Records", Value: summary.completeRecords },
        { Metric: "Incomplete Records", Value: summary.incompleteRecords },
        { Metric: "Late Records", Value: summary.lateRecords },
        { Metric: "Total Hours", Value: summary.totalHours.toFixed(2) },
        { Metric: "Total Overtime", Value: summary.totalOvertime.toFixed(2) },
        { Metric: "Average Hours", Value: summary.averageHours },
        { Metric: "Unique Employees", Value: summary.employees },
      ]

      const summarySheet = XLSX.utils.json_to_sheet(summaryData)
      summarySheet["!cols"] = [{ wch: 20 }, { wch: 15 }]
      XLSX.utils.book_append_sheet(workbook, summarySheet, "Summary")

      // Write file
      XLSX.writeFile(workbook, filePath)

      return { success: true, filePath, recordCount: records.length }
    } catch (error) {
      throw new Error(`Excel export failed: ${error.message}`)
    }
  }

  async exportToPDF(records, filePath) {
    try {
      const doc = new PDFDocument({ margin: 50 })
      const stream = fs.createWriteStream(filePath)
      doc.pipe(stream)

      // Header
      doc.fontSize(20).text("ATTENDANCE REPORT", { align: "center" })
      doc.moveDown()
      doc.fontSize(12).text(`Generated: ${new Date().toLocaleString()}`, { align: "center" })
      doc.text(`Total Records: ${records.length}`, { align: "center" })
      doc.moveDown(2)

      // Summary section
      const summary = await this.generateSummaryReport(records)
      doc.fontSize(14).text("SUMMARY", { underline: true })
      doc.moveDown(0.5)
      doc.fontSize(10)
      doc.text(`Complete Records: ${summary.completeRecords}`)
      doc.text(`Incomplete Records: ${summary.incompleteRecords}`)
      doc.text(`Late Records: ${summary.lateRecords}`)
      doc.text(`Total Hours: ${summary.totalHours.toFixed(2)}`)
      doc.text(`Total Overtime: ${summary.totalOvertime.toFixed(2)}`)
      doc.text(`Average Hours: ${summary.averageHours}`)
      doc.text(`Unique Employees: ${summary.employees}`)
      doc.moveDown(2)

      // Records section
      doc.fontSize(14).text("DETAILED RECORDS", { underline: true })
      doc.moveDown(0.5)

      records.forEach((record, index) => {
        // Check if we need a new page
        if (doc.y > 700) {
          doc.addPage()
        }

        doc.fontSize(10)
        doc.text(`${index + 1}. ${record.employee_name} (${record.employee_id})`, { continued: true })
        doc.text(` - ${record.date}`, { align: "right" })

        const timeIn = record.time_in ? new Date(record.time_in).toLocaleTimeString() : "N/A"
        const timeOut = record.time_out ? new Date(record.time_out).toLocaleTimeString() : "N/A"

        doc.text(`   Time In: ${timeIn} | Time Out: ${timeOut}`)
        doc.text(`   Hours: ${record.hours_worked || "0"} | Overtime: ${record.overtime_hours || "0"}`)

        if (record.is_late) {
          doc.text(`   Late: Yes (${record.late_minutes} minutes)`, { fillColor: "red" })
        } else {
          doc.text(`   Late: No`)
        }
        doc.moveDown(0.3)
      })

      // Footer
      doc.fontSize(8).text(`Report generated by Attendance Tracker v1.0`, 50, doc.page.height - 50, { align: "center" })

      doc.end()

      return new Promise((resolve, reject) => {
        stream.on("finish", () => {
          resolve({ success: true, filePath, recordCount: records.length })
        })
        stream.on("error", reject)
      })
    } catch (error) {
      throw new Error(`PDF export failed: ${error.message}`)
    }
  }

  async generateSummaryReport(records) {
    const summary = {
      totalRecords: records.length,
      completeRecords: records.filter((r) => r.time_out).length,
      incompleteRecords: records.filter((r) => !r.time_out).length,
      lateRecords: records.filter((r) => r.is_late).length,
      totalHours: records.reduce((sum, r) => sum + (Number.parseFloat(r.hours_worked) || 0), 0),
      totalOvertime: records.reduce((sum, r) => sum + (Number.parseFloat(r.overtime_hours) || 0), 0),
      averageHours: 0,
      employees: new Set(records.map((r) => r.employee_id)).size,
    }

    summary.averageHours = summary.completeRecords > 0 ? (summary.totalHours / summary.completeRecords).toFixed(2) : 0

    return summary
  }

  async showSaveDialog(mainWindow, defaultName, filters) {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: defaultName,
      filters: filters,
    })

    return result
  }
}

module.exports = ExportManager
