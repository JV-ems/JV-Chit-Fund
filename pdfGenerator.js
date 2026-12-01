const PDFDocument = require('pdfkit');

/**
 * Generate a 2-page+ Partner / Customer Monthly Balance Sheet PDF as a Buffer using pdfkit.
 * Page 1: Monthly Summary (Month Name, 1250/2500/5000 Scheme Total CR, JV_1.0 CR, Other CR, Total CR, Total DR, Closing Balance)
 * Page 2+: Monthly CR Transaction Details (Date, Customer Name, Scheme, Description, Amount)
 *
 * @param {Object} personData Complete pre-fetched monthly summary & CR transaction records.
 * @returns {Promise<Buffer>} Complete non-empty PDF binary buffer.
 */
function generateCustomerBalanceSheetPDF(personData) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 40, size: 'A4', bufferPages: true });
      const buffers = [];

      doc.on('data', chunk => buffers.push(chunk));
      doc.on('end', () => {
        const finalBuf = Buffer.concat(buffers);
        if (!finalBuf || finalBuf.length === 0) {
          return reject(new Error('Generated PDF buffer is empty'));
        }
        resolve(finalBuf);
      });
      doc.on('error', err => reject(err));

      const {
        name,
        email,
        monthInfo,
        monthlySummary = {}
      } = personData;

      const monthName = monthlySummary.monthName || (monthInfo && monthInfo.monthName) || 'Current Month';
      const yearLabel = (monthInfo && monthInfo.year) || '';
      const fullMonthText = yearLabel ? `${monthName} ${yearLabel}` : monthName;

      const scheme1250CR = Number(monthlySummary.scheme1250CR || 0);
      const scheme2500CR = Number(monthlySummary.scheme2500CR || 0);
      const scheme5000CR = Number(monthlySummary.scheme5000CR || 0);
      const jv1CR = Number(monthlySummary.jv1CR || 0);
      const otherCR = Number(monthlySummary.otherCR || 0);
      const totalCR = Number(monthlySummary.totalCR || 0);
      const totalDR = Number(monthlySummary.totalDR || 0);
      const openingBalance = Number(monthlySummary.openingBalance || 0);
      const closingBalance = Number(monthlySummary.closingBalance || 0);
      const crTransactions = Array.isArray(monthlySummary.crTransactions) ? monthlySummary.crTransactions : [];

      const fmt = (n) => {
        const val = Number(n || 0);
        return val < 0 ? `-Rs. ${Math.abs(val).toLocaleString('en-IN')}` : `Rs. ${val.toLocaleString('en-IN')}`;
      };

      // Color Palette
      const PRIMARY_COLOR = '#0b1f3a';
      const ACCENT_BLUE = '#1e3a8a';
      const EMERALD = '#047857';
      const RED = '#b91c1c';
      const DARK_TEXT = '#1f2937';
      const MUTED_TEXT = '#64748b';
      const LIGHT_BG = '#f8fafc';
      const BORDER_COLOR = '#cbd5e1';

      // ==================================================
      // PAGE 1: MONTHLY FINANCIAL SUMMARY
      // ==================================================
      doc.rect(0, 0, doc.page.width, 96).fill(PRIMARY_COLOR);

      doc.fillColor('#ffffff')
        .fontSize(20)
        .font('Helvetica-Bold')
        .text('JAYANVIJAYAN CHIT FUND', 40, 22);

      doc.fontSize(11)
        .font('Helvetica')
        .text('Save Monthly, Grow Yearly | Automated Monthly Balance Sheet', 40, 48);

      doc.fontSize(10)
        .font('Helvetica-Bold')
        .fillColor('#fef08a')
        .text(`Period: ${fullMonthText}  |  Page 1: Monthly Summary`, 40, 68);

      let yPos = 114;

      // Partner / Customer Info Card
      doc.rect(40, yPos, doc.page.width - 80, 56).fillAndStroke(LIGHT_BG, BORDER_COLOR);
      doc.fillColor(DARK_TEXT)
        .fontSize(12)
        .font('Helvetica-Bold')
        .text(`Partner / Account: ${name}`, 54, yPos + 12);

      doc.fontSize(9.5)
        .font('Helvetica')
        .fillColor(MUTED_TEXT)
        .text(`Email: ${email || 'Not Configured'}`, 54, yPos + 32)
        .text(`Generated: ${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`, 340, yPos + 32, { align: 'right', width: 195 });

      yPos += 76;

      // Quick 3-KPI Highlight Row
      const kpiWidth = (doc.page.width - 80 - 20) / 3;
      doc.rect(40, yPos, kpiWidth, 52).fillAndStroke('#ecfdf5', '#a7f3d0');
      doc.fillColor(EMERALD).fontSize(8.5).font('Helvetica-Bold').text('TOTAL CR (INFLOW)', 50, yPos + 10);
      doc.fillColor(DARK_TEXT).fontSize(14).font('Helvetica-Bold').text(fmt(totalCR), 50, yPos + 26);

      doc.rect(40 + kpiWidth + 10, yPos, kpiWidth, 52).fillAndStroke('#fef2f2', '#fecaca');
      doc.fillColor(RED).fontSize(8.5).font('Helvetica-Bold').text('TOTAL DR (OUTFLOW)', 50 + kpiWidth + 10, yPos + 10);
      doc.fillColor(DARK_TEXT).fontSize(14).font('Helvetica-Bold').text(fmt(totalDR), 50 + kpiWidth + 10, yPos + 26);

      doc.rect(40 + (kpiWidth + 10) * 2, yPos, kpiWidth, 52).fillAndStroke('#eff6ff', '#bfdbfe');
      doc.fillColor(ACCENT_BLUE).fontSize(8.5).font('Helvetica-Bold').text('CLOSING BALANCE', 50 + (kpiWidth + 10) * 2, yPos + 10);
      doc.fillColor(closingBalance >= 0 ? DARK_TEXT : RED).fontSize(14).font('Helvetica-Bold').text(fmt(closingBalance), 50 + (kpiWidth + 10) * 2, yPos + 26);

      yPos += 74;

      // Monthly Summary Particulars Table
      doc.fillColor(PRIMARY_COLOR)
        .fontSize(13)
        .font('Helvetica-Bold')
        .text(`Monthly Financial Summary — ${fullMonthText}`, 40, yPos);

      yPos += 22;

      const summaryTableW = doc.page.width - 80;
      const labelColW = 340;
      const valColW = summaryTableW - labelColW;

      doc.rect(40, yPos, summaryTableW, 24).fill(ACCENT_BLUE);
      doc.fillColor('#ffffff').fontSize(9.5).font('Helvetica-Bold');
      doc.text('Summary Particular', 52, yPos + 7, { width: labelColW - 12 });
      doc.text('Amount / Value', 40 + labelColW, yPos + 7, { width: valColW - 12, align: 'right' });
      yPos += 24;

      const summaryRows = [
        { label: 'Month Name', value: fullMonthText, color: PRIMARY_COLOR, bold: true },
        { label: 'Previous Month Carry Forward (Opening Balance)', value: fmt(openingBalance), color: MUTED_TEXT, bold: false },
        { label: '1250 Scheme Total CR', value: fmt(scheme1250CR), color: EMERALD, bold: false },
        { label: '2500 Scheme Total CR', value: fmt(scheme2500CR), color: EMERALD, bold: false },
        { label: '5000 Scheme Total CR', value: fmt(scheme5000CR), color: EMERALD, bold: false },
        { label: 'JV_1.0 CR', value: fmt(jv1CR), color: ACCENT_BLUE, bold: true },
        { label: 'Other CR (Inside & Outside Transfers Received)', value: fmt(otherCR), color: '#7c3aed', bold: false },
        { label: 'Total CR', value: fmt(totalCR), color: EMERALD, bold: true, highlight: '#ecfdf5' },
        { label: 'Total DR (Withdrawals + Transfers Out)', value: fmt(totalDR), color: RED, bold: true, highlight: '#fef2f2' },
        { label: 'Closing Balance', value: fmt(closingBalance), color: closingBalance >= 0 ? PRIMARY_COLOR : RED, bold: true, highlight: '#e0f2fe' }
      ];

      summaryRows.forEach((row, idx) => {
        const bg = row.highlight || (idx % 2 === 0 ? '#ffffff' : LIGHT_BG);
        const rowH = 26;
        doc.rect(40, yPos, summaryTableW, rowH).fillAndStroke(bg, BORDER_COLOR);
        doc.fillColor(DARK_TEXT)
          .font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(10)
          .text(row.label, 52, yPos + 8, { width: labelColW - 14 });
        doc.fillColor(row.color)
          .font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(10.5)
          .text(row.value, 40 + labelColW, yPos + 8, { width: valColW - 12, align: 'right' });
        yPos += rowH;
      });

      // Page 1 Footer (positioned safely above bottom margin so pdfkit never spawns a blank page)
      doc.fillColor(MUTED_TEXT)
        .fontSize(8.5)
        .font('Helvetica')
        .text('Page 1 — Monthly Summary | See Page 2 for complete month-wise CR transaction details.', 40, doc.page.height - 74, { align: 'center', width: summaryTableW, lineBreak: false })
        .text('Confidential — JV Chit Fund Automated Monthly Balance Sheet Report', 40, doc.page.height - 60, { align: 'center', width: summaryTableW, lineBreak: false });

      // ==================================================
      // PAGE 2+: MONTHLY CR TRANSACTION DETAILS
      // ==================================================
      doc.addPage();

      doc.rect(0, 0, doc.page.width, 74).fill(PRIMARY_COLOR);
      doc.fillColor('#ffffff')
        .fontSize(16)
        .font('Helvetica-Bold')
        .text(`Monthly CR Transaction Details — ${name}`, 40, 20);
      doc.fontSize(10)
        .font('Helvetica')
        .fillColor('#cbd5e1')
        .text(`Period: ${fullMonthText}  |  Total CR Entries: ${crTransactions.length}  |  Total CR: ${fmt(totalCR)}`, 40, 45);

      yPos = 92;

      const colWidths = [72, 130, 68, 165, 80]; // Sum = 515 (doc.page.width 595 - 80 = 515)
      const headers = ['Date', 'Customer Name', 'Scheme', 'Description', 'Amount'];

      const drawTxHeader = (topY) => {
        doc.rect(40, topY, summaryTableW, 24).fill(ACCENT_BLUE);
        let xOff = 46;
        doc.fillColor('#ffffff').fontSize(9).font('Helvetica-Bold');
        headers.forEach((h, i) => {
          doc.text(h, xOff, topY + 7, { width: colWidths[i] - 6, align: i === 4 ? 'right' : 'left' });
          xOff += colWidths[i];
        });
        return topY + 24;
      };

      yPos = drawTxHeader(yPos);

      if (crTransactions.length === 0) {
        doc.rect(40, yPos, summaryTableW, 28).fillAndStroke('#ffffff', BORDER_COLOR);
        doc.fillColor(MUTED_TEXT).font('Helvetica').fontSize(9.5)
          .text(`No CR transactions recorded for ${fullMonthText}.`, 52, yPos + 9);
        yPos += 28;
      } else {
        crTransactions.forEach((tx, idx) => {
          if (yPos > doc.page.height - 76) {
            doc.addPage();
            yPos = 40;
            yPos = drawTxHeader(yPos);
          }

          const rowH = 22;
          const bg = idx % 2 === 0 ? '#ffffff' : LIGHT_BG;
          doc.rect(40, yPos, summaryTableW, rowH).fillAndStroke(bg, BORDER_COLOR);

          let rowX = 46;
          doc.font('Helvetica').fontSize(8.5).fillColor(DARK_TEXT);

          doc.text(String(tx.date || '-').slice(0, 12), rowX, yPos + 6, { width: colWidths[0] - 6, ellipsis: true });
          rowX += colWidths[0];

          doc.font('Helvetica-Bold').text(String(tx.customerName || '-'), rowX, yPos + 6, { width: colWidths[1] - 6, ellipsis: true });
          rowX += colWidths[1];

          doc.font('Helvetica').fillColor(ACCENT_BLUE).text(String(tx.scheme || '-'), rowX, yPos + 6, { width: colWidths[2] - 6, ellipsis: true });
          rowX += colWidths[2];

          doc.fillColor(MUTED_TEXT).text(String(tx.description || '-'), rowX, yPos + 6, { width: colWidths[3] - 6, ellipsis: true });
          rowX += colWidths[3];

          doc.font('Helvetica-Bold').fillColor(EMERALD).text(fmt(tx.amount || 0), rowX, yPos + 6, { width: colWidths[4] - 6, align: 'right' });

          yPos += rowH;
        });

        // Total CR Row
        if (yPos > doc.page.height - 70) {
          doc.addPage();
          yPos = 40;
        }
        doc.rect(40, yPos, summaryTableW, 24).fillAndStroke('#ecfdf5', '#a7f3d0');
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(EMERALD);
        doc.text(`TOTAL CR (${crTransactions.length} Transactions)`, 46, yPos + 7, { width: summaryTableW - colWidths[4] - 12 });
        doc.text(fmt(totalCR), 46 + colWidths[0] + colWidths[1] + colWidths[2] + colWidths[3], yPos + 7, { width: colWidths[4] - 6, align: 'right' });
        yPos += 24;
      }

      doc.fillColor(MUTED_TEXT)
        .fontSize(8.5)
        .font('Helvetica')
        .text('Building Trust, Creating Wealth | Thank you for being part of JV Chit Fund.', 40, doc.page.height - 64, { align: 'center', width: summaryTableW, lineBreak: false });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  generateCustomerBalanceSheetPDF
};
