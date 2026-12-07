const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const DB = require('./db');
const { CHIT_CONFIGS, CORE_REFERRALS, getSchemeMonthFromDate } = require('./chitConfig');
const { logLoginActivity } = require('./googleSheetLogger');

const PORT = process.env.PORT || 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json'
};

function sendJSON(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
      if (body.length > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        try {
          const params = new URLSearchParams(body);
          const obj = {};
          for (const [k, v] of params.entries()) obj[k] = v;
          resolve(obj);
        } catch (err) {
          resolve({});
        }
      }
    });
    req.on('error', reject);
  });
}

async function handleRequest(req, res) {
  // Ensure DB connection is initialized before processing request
  try {
    await DB.initDatabase();
  } catch (dbErr) {
    console.error('DB Connection error during request:', dbErr);
  }

  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;
  const method = req.method;

  // Handle CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-JV-User, X-JV-Role'
    });
    res.end();
    return;
  }

  const headerJvUser = String(req.headers['x-jv-user'] || '').trim();
  const isVarathaHeader = headerJvUser.toUpperCase() === 'VARATHA';
  const isMasterAdminHeader = headerJvUser.toLowerCase() === 'admin';

  // API Routes
  if (pathname.startsWith('/api/')) {
    try {
      // 1. Get Chit Configurations
      if (pathname === '/api/config' && method === 'GET') {
        return sendJSON(res, 200, {
          success: true,
          configs: CHIT_CONFIGS,
          coreReferrals: CORE_REFERRALS
        });
      }

      // 2. Authentication (Admin / Customer Login)
      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await parseBody(req);
        const { username, password } = body;
        if (!username || !password) {
          return sendJSON(res, 400, { success: false, message: 'Username/Mobile and Password required' });
        }

        const user = await DB.authenticate(username, password);
        if (!user) {
          return sendJSON(res, 401, { success: false, message: 'Invalid credentials. Please check your username/password.' });
        }

        let customerData = null;
        if (user.role === 'customer' && user.customerId && user.version) {
          customerData = await DB.getCustomerById(user.version, user.customerId);
        }

        // Record successful login activity to Google Sheet
        await logLoginActivity(req, user.username || username);

        return sendJSON(res, 200, {
          success: true,
          user,
          customer: customerData
        });
      }

      // Log Session Restore / Page Refresh activity to Google Sheet
      if (pathname === '/api/auth/log-session' && method === 'POST') {
        const body = await parseBody(req);
        const { username } = body;
        if (username) {
          await logLoginActivity(req, username);
        }
        return sendJSON(res, 200, { success: true });
      }

      // Change Password
      if (pathname === '/api/auth/change-password' && method === 'POST') {
        const body = await parseBody(req);
        const { username, oldPassword, newPassword } = body;
        const result = await DB.changePassword(username, oldPassword, newPassword);
        return sendJSON(res, result.success ? 200 : 400, result);
      }


      // 3. Get Customers (enforce Varatha partner isolation when acting as Varatha)
      if (pathname === '/api/customers' && method === 'GET') {
        const version = parsedUrl.query.version || 'JV_3.0';
        let referral = parsedUrl.query.referral || null;
        if (isVarathaHeader) {
          if (referral && referral !== 'Varatha') {
            return sendJSON(res, 403, { success: false, message: 'Forbidden: Varatha can only access Varatha customers.' });
          }
          referral = 'Varatha';
        }
        const customers = await DB.getCustomers(version, referral);
        return sendJSON(res, 200, { success: true, customers });
      }

      // 4. Add Customer
      if (pathname === '/api/customers' && method === 'POST') {
        const body = await parseBody(req);
        const { name, mobile, referral, version, schemeType, password } = body;

        if (!name || !referral || !version || !schemeType) {
          return sendJSON(res, 400, { success: false, message: 'Missing required fields (name, referral, version, schemeType)' });
        }

        const newCustomer = await DB.addCustomer({
          name,
          mobile,
          referral,
          version,
          schemeType,
          password: password || '1234'
        });

        return sendJSON(res, 201, {
          success: true,
          message: 'Customer added successfully',
          customer: newCustomer
        });
      }

      // 5. Delete Customer
      if (pathname === '/api/customers' && method === 'DELETE') {
        const body = await parseBody(req);
        const { version, customerId } = body;
        if (!version || !customerId) {
          return sendJSON(res, 400, { success: false, message: 'Version and customerId required' });
        }
        await DB.deleteCustomer(version, customerId);
        return sendJSON(res, 200, { success: true, message: 'Customer deleted successfully' });
      }

      // 6. Update Month Payment
      if (pathname === '/api/payments/update' && method === 'POST') {
        const body = await parseBody(req);
        const { version, customerId, monthIndex, isPaid, paidDate } = body;

        if (!version || !customerId || monthIndex === undefined) {
          return sendJSON(res, 400, { success: false, message: 'Missing required fields' });
        }

        const updated = await DB.updatePayment(version, customerId, parseInt(monthIndex), isPaid, paidDate);
        if (!updated) {
          return sendJSON(res, 404, { success: false, message: 'Customer not found' });
        }

        return sendJSON(res, 200, { success: true, message: 'Payment updated', customer: updated });
      }

      // Partner Available Balance = Previous Month Closing Balance + Current Month Net Collection
      if (pathname === '/api/partners/available-balance' && method === 'GET') {
        const version = parsedUrl.query.version || 'JV_1.0';
        const monthIndex = parseInt(parsedUrl.query.monthIndex || '0');
        const partner = parsedUrl.query.partner || parsedUrl.query.referral || 'PLSSV';
        const data = await DB.getPartnerAvailableBalance(version, monthIndex, partner);
        return sendJSON(res, 200, { success: true, ...data });
      }

      // Available Balance for Withdrawal Validation (Partner Available Balance Formula)
      if (pathname === '/api/customers/available-balance' && method === 'GET') {
        const version = parsedUrl.query.version || 'JV_1.0';
        const customerId = parsedUrl.query.customerId;
        const monthIndex = parsedUrl.query.monthIndex !== undefined ? parseInt(parsedUrl.query.monthIndex) : null;
        const partner = parsedUrl.query.partner || parsedUrl.query.referral || null;
        if (!customerId && !partner) {
          return sendJSON(res, 400, { success: false, message: 'CustomerId or partner required' });
        }
        const data = customerId
          ? await DB.getCustomerAvailableBalance(version, customerId, monthIndex, partner)
          : await DB.getPartnerAvailableBalance(version, monthIndex || 0, partner);
        return sendJSON(res, 200, { success: true, ...data });
      }

      // Persistent Monthly Partner Summaries from MongoDB
      if (pathname === '/api/partner-monthly-summaries' && method === 'GET') {
        const version = parsedUrl.query.version || 'JV_1.0';
        const partner = parsedUrl.query.partner || null;
        const monthIndex = parsedUrl.query.monthIndex !== undefined ? parseInt(parsedUrl.query.monthIndex) : null;
        const forceFresh = parsedUrl.query.fresh === 'true';
        const summaries = await DB.getPartnerMonthlySummaries(version, partner, monthIndex, forceFresh);
        return sendJSON(res, 200, { success: true, summaries });
      }

      // 7. Update Auction Withdrawal
      if (pathname === '/api/withdrawals/update' && method === 'POST') {
        const body = await parseBody(req);
        const { version, monthIndex, customerId, isWithdrawn, withdrawDate, disbursedBy, amount, partnerReferral, isMasterAdmin, confirmNegativeBalance } = body;

        if (!version || !customerId) {
          return sendJSON(res, 400, { success: false, message: 'Missing required fields' });
        }

        const actingActor = String(partnerReferral || headerJvUser || '').trim();
        const isMasterAction = !isVarathaHeader && (isMasterAdmin === true || actingActor.toLowerCase() === 'admin' || isMasterAdminHeader);

        // Enforce Varatha Auction Payout restriction on backend
        if (isVarathaHeader || actingActor.toUpperCase() === 'VARATHA') {
          return sendJSON(res, 403, {
            success: false,
            message: 'Forbidden: Varatha partner is not authorized to record Auction Payout / Withdrawals. Only JV Admin can record payouts.'
          });
        }

        const customer = await DB.getCustomerById(version, customerId);
        if (!customer) {
          return sendJSON(res, 404, { success: false, message: 'Customer not found' });
        }

        // If customer belongs to Varatha or disbursedBy is Varatha, only JV Admin may modify withdrawal
        if ((customer.referral === 'Varatha' || String(disbursedBy || '').toUpperCase() === 'VARATHA') && !isMasterAction) {
          return sendJSON(res, 403, {
            success: false,
            message: 'Forbidden: Only JV Admin can manage Auction Payouts for Varatha customers.'
          });
        }

        // Partner authorization check: logged-in partner may ONLY withdraw for their own customer
        const actingPartner = partnerReferral || (disbursedBy && disbursedBy !== 'admin' ? disbursedBy : null);
        if (!isMasterAction && actingPartner && actingPartner !== 'All' && actingPartner !== 'admin') {
          if (customer.referral !== actingPartner) {
            return sendJSON(res, 403, {
              success: false,
              message: `Unauthorized: Partner ${actingPartner} cannot withdraw for ${customer.name} (belongs to ${customer.referral})`
            });
          }
        }

        // Prevent duplicate withdrawal & validate partner available balance
        if (isWithdrawn) {
          const alreadyWithdrawn = await DB.hasCustomerWithdrawn(version, customerId);
          if (alreadyWithdrawn) {
            return sendJSON(res, 400, {
              success: false,
              duplicateWithdrawal: true,
              message: `Duplicate withdrawal prevented: ${customer.name} already has a recorded withdrawal.`
            });
          }

          const { getSchemeMonthFromDate } = require('./chitConfig');
          const inferredMonthIdx = (monthIndex !== undefined && monthIndex !== null && !isNaN(parseInt(monthIndex)))
            ? parseInt(monthIndex)
            : (getSchemeMonthFromDate(withdrawDate, version) ?? ((new Date().getMonth() + 1 - 10 + 12) % 12));
          const partnerToCheck = (actingPartner && actingPartner !== 'All' && actingPartner !== 'admin')
            ? actingPartner
            : (disbursedBy || customer.referral);

          const balInfo = await DB.getPartnerAvailableBalance(version, inferredMonthIdx, partnerToCheck);
          const withdrawAmt = parseFloat(amount) || 0;
          const balanceAfter = balInfo.availableBalance - withdrawAmt;

          if (balanceAfter < 0 && !confirmNegativeBalance) {
            return sendJSON(res, 400, {
              success: false,
              requiresConfirmation: true,
              partner: partnerToCheck,
              previousMonthClosingBalance: balInfo.previousMonthClosingBalance,
              currentMonthNetCollection: balInfo.currentMonthNetCollection,
              availableBalance: balInfo.availableBalance,
              availableAmount: balInfo.availableBalance,
              breakdown: balInfo.breakdown,
              requestedAmount: withdrawAmt,
              balanceAfter,
              negativeBalance: Math.abs(balanceAfter),
              message: `Withdrawal amount of Rs. ${withdrawAmt} exceeds ${partnerToCheck}'s available balance of Rs. ${balInfo.availableBalance}. Confirmation required.`
            });
          }
        }

        const updated = await DB.updateWithdrawal(version, customerId, isWithdrawn, withdrawDate, disbursedBy, amount);
        if (!updated) {
          return sendJSON(res, 404, { success: false, message: 'Customer not found' });
        }

        return sendJSON(res, 200, { success: true, message: 'Withdrawal updated', customer: updated });
      }

      // 8. Financial Reports Analytics
      if (pathname === '/api/reports' && method === 'GET') {
        const version = parsedUrl.query.version || 'JV_1.0';
        const partner = parsedUrl.query.partner || null;
        const report = await DB.getSchemeFinancialReport(version);

        return sendJSON(res, 200, {
          success: true,
          requestedPartner: partner,
          ...report
        });
      }

      // 8B. Complete Fresh 2-Page Balance Sheet PDF Data Endpoint (Admin & Individual Partner)
      if (pathname === '/api/reports/balance-sheet-pdf-data' && method === 'GET') {
        const version = parsedUrl.query.version || 'Overall';
        const monthIndex = parseInt(parsedUrl.query.monthIndex || '0');
        let partner = parsedUrl.query.partner || null;
        if (isVarathaHeader) {
          if (partner && partner !== 'Varatha') {
            return sendJSON(res, 403, { success: false, message: 'Forbidden: Varatha can only export Varatha Balance Sheet PDF.' });
          }
          partner = 'Varatha';
        }
        const pdfData = await DB.getBalanceSheetPDFData(version, monthIndex, partner);
        return sendJSON(res, 200, { success: true, pdfData });
      }

      // 9. Accounts & Balance Sheet API (with Carry Forward)
      if (pathname === '/api/accounts/summary' && method === 'GET') {
        const version = parsedUrl.query.version || 'JV_3.0';
        const monthIndex = parseInt(parsedUrl.query.monthIndex || '0');
        const forceFresh = parsedUrl.query.fresh === 'true';
        const summary = await DB.getAccountsSummary(version, monthIndex, null, null, forceFresh);
        return sendJSON(res, 200, { success: true, summary });
      }

      if (pathname === '/api/accounts/transfers' && method === 'POST') {
        const body = await parseBody(req);
        const { version, monthIndex, entryType, fromReferral, toReferral, otherRecipientName, otherSenderName, otherPartyName, amount, date, notes } = body;

        if (!version || monthIndex === undefined || !fromReferral || !toReferral || !amount) {
          return sendJSON(res, 400, { success: false, message: 'Missing required transfer fields' });
        }

        const transfer = await DB.recordTransfer({
          version,
          monthIndex,
          entryType,
          fromReferral,
          toReferral,
          otherRecipientName,
          otherSenderName,
          otherPartyName,
          amount,
          date,
          notes
        });

        return sendJSON(res, 201, { success: true, message: 'Fund entry recorded successfully', transfer });
      }

      if (pathname === '/api/accounts/partner-breakdown' && method === 'GET') {
        let partner = parsedUrl.query.partner || 'PLSSV';
        if (isVarathaHeader && partner !== 'Varatha') {
          return sendJSON(res, 403, { success: false, message: 'Forbidden: Varatha can only view Varatha partner breakdown.' });
        }
        const version = parsedUrl.query.version || 'JV_1.0';
        const breakdown = await DB.getPartnerMonthlyBreakdown(partner, version);
        return sendJSON(res, 200, { success: true, breakdown });
      }

      if (pathname === '/api/accounts/master-balance-sheet' && method === 'GET') {
        if (isVarathaHeader) {
          return sendJSON(res, 403, { success: false, message: 'Forbidden: Master balance sheet is restricted to JV Admin.' });
        }
        const version = parsedUrl.query.version || 'Overall';
        const monthIndex = parseInt(parsedUrl.query.monthIndex || '0');
        const forceFresh = parsedUrl.query.fresh === 'true';
        const summary = await DB.getMasterAccountsSummary(version, monthIndex, forceFresh);
        return sendJSON(res, 200, { success: true, summary });
      }

      if (pathname === '/api/accounts/transfers' && method === 'DELETE') {
        const body = await parseBody(req);
        const { transferId } = body;
        if (!transferId) {
          return sendJSON(res, 400, { success: false, message: 'TransferId required' });
        }
        await DB.deleteTransfer(transferId);
        return sendJSON(res, 200, { success: true, message: 'Transfer deleted' });
      }

      // Dedicated JV Admin Auction Payout Control Endpoint (Master Admin ONLY)
      if (pathname === '/api/admin/auction-payout' && method === 'POST') {
        const body = await parseBody(req);
        const { version, monthIndex, customerId, customerName, disbursedBy, amount, date, notes, partnerReferral, isMasterAdmin, confirmNegativeBalance } = body;

        const actingActor = String(partnerReferral || headerJvUser || '').trim();
        const isMasterAction = !isVarathaHeader && (isMasterAdmin === true || actingActor.toLowerCase() === 'admin' || isMasterAdminHeader);

        if (isVarathaHeader || actingActor.toUpperCase() === 'VARATHA' || !isMasterAction) {
          return sendJSON(res, 403, {
            success: false,
            message: 'Forbidden: Auction Payout Control is strictly restricted to JV Admin only.'
          });
        }

        if (!version || monthIndex === undefined || !customerId || !amount) {
          return sendJSON(res, 400, { success: false, message: 'Missing required auction payout fields' });
        }

        const customer = await DB.getCustomerById(version, customerId);
        if (!customer) {
          return sendJSON(res, 404, { success: false, message: 'Customer not found' });
        }

        if (String(customer.referral || '').trim() !== 'Varatha' || (disbursedBy && disbursedBy !== 'admin' && String(disbursedBy).trim() !== 'Varatha')) {
          return sendJSON(res, 403, {
            success: false,
            message: 'Forbidden: Admin Auction Payout Control is restricted to Varatha partner customers only.'
          });
        }

        const alreadyWithdrawn = await DB.hasCustomerWithdrawn(version, customerId);
        if (alreadyWithdrawn) {
          return sendJSON(res, 400, {
            success: false,
            duplicateWithdrawal: true,
            message: `Duplicate payout prevented: ${customer.name} (${customer.shortCustomerId || customer.id}) already has a recorded Auction Payout.`
          });
        }

        const targetPartner = 'Varatha';
        const balInfo = await DB.getPartnerAvailableBalance(version, parseInt(monthIndex), targetPartner);
        const withdrawAmt = parseFloat(amount) || 0;
        const balanceAfter = balInfo.availableBalance - withdrawAmt;

        if (balanceAfter < 0 && !confirmNegativeBalance) {
          return sendJSON(res, 400, {
            success: false,
            requiresConfirmation: true,
            partner: targetPartner,
            previousMonthClosingBalance: balInfo.previousMonthClosingBalance,
            currentMonthNetCollection: balInfo.currentMonthNetCollection,
            availableBalance: balInfo.availableBalance,
            availableAmount: balInfo.availableBalance,
            breakdown: balInfo.breakdown,
            requestedAmount: withdrawAmt,
            balanceAfter,
            negativeBalance: Math.abs(balanceAfter),
            message: `Payout amount of Rs. ${withdrawAmt} exceeds ${targetPartner}'s available balance of Rs. ${balInfo.availableBalance}. Confirmation required.`
          });
        }

        const disbursal = await DB.recordDisbursal({
          version,
          monthIndex,
          customerId,
          customerName: customerName || customer.name,
          disbursedBy: targetPartner,
          amount: withdrawAmt,
          date,
          notes: notes || `Auction payout for Month ${parseInt(monthIndex) + 1}`
        });

        return sendJSON(res, 201, { success: true, message: 'Auction payout recorded successfully', disbursal });
      }

      if (pathname === '/api/accounts/disbursals' && method === 'POST') {
        const body = await parseBody(req);
        const { version, monthIndex, customerId, customerName, disbursedBy, amount, date, notes, partnerReferral, isMasterAdmin, confirmNegativeBalance } = body;

        const actingActor = String(partnerReferral || headerJvUser || '').trim();
        const isMasterAction = !isVarathaHeader && (isMasterAdmin === true || actingActor.toLowerCase() === 'admin' || isMasterAdminHeader);

        // Enforce Varatha restriction on backend
        if (isVarathaHeader || actingActor.toUpperCase() === 'VARATHA') {
          return sendJSON(res, 403, {
            success: false,
            message: 'Forbidden: Varatha partner is not authorized to record Auction Payouts. Only JV Admin can record payouts.'
          });
        }

        if (!version || monthIndex === undefined || !customerId || !disbursedBy || !amount) {
          return sendJSON(res, 400, { success: false, message: 'Missing required disbursal fields' });
        }

        const customer = await DB.getCustomerById(version, customerId);
        if (!customer) {
          return sendJSON(res, 404, { success: false, message: 'Customer not found' });
        }

        if ((customer.referral === 'Varatha' || String(disbursedBy || '').toUpperCase() === 'VARATHA') && !isMasterAction) {
          return sendJSON(res, 403, {
            success: false,
            message: 'Forbidden: Only JV Admin can record Auction Payouts for Varatha customers.'
          });
        }

        // Partner authorization check: logged-in partner can ONLY disburse for their own customer
        const actingPartner = partnerReferral || (disbursedBy && disbursedBy !== 'admin' ? disbursedBy : null);
        if (!isMasterAction && actingPartner && actingPartner !== 'All' && actingPartner !== 'admin') {
          if (customer.referral !== actingPartner) {
            return sendJSON(res, 403, {
              success: false,
              message: `Unauthorized: Partner ${actingPartner} cannot disburse payout for ${customer.name} (belongs to ${customer.referral})`
            });
          }
        }

        // Duplicate withdrawal prevention
        const alreadyWithdrawn = await DB.hasCustomerWithdrawn(version, customerId);
        if (alreadyWithdrawn) {
          return sendJSON(res, 400, {
            success: false,
            duplicateWithdrawal: true,
            message: `Duplicate withdrawal prevented: ${customer.name} already has a recorded withdrawal.`
          });
        }

        // Partner Available balance validation (Previous Month Closing + Current Month Net Collection)
        const partnerToCheck = (!isMasterAction && actingPartner && actingPartner !== 'All' && actingPartner !== 'admin')
          ? actingPartner
          : (disbursedBy === 'admin' ? customer.referral : disbursedBy);
        const balInfo = await DB.getPartnerAvailableBalance(version, parseInt(monthIndex), partnerToCheck);
        const withdrawAmt = parseFloat(amount) || 0;
        const balanceAfter = balInfo.availableBalance - withdrawAmt;

        if (balanceAfter < 0 && !confirmNegativeBalance) {
          return sendJSON(res, 400, {
            success: false,
            requiresConfirmation: true,
            partner: partnerToCheck,
            previousMonthClosingBalance: balInfo.previousMonthClosingBalance,
            currentMonthNetCollection: balInfo.currentMonthNetCollection,
            availableBalance: balInfo.availableBalance,
            availableAmount: balInfo.availableBalance,
            breakdown: balInfo.breakdown,
            requestedAmount: withdrawAmt,
            balanceAfter,
            negativeBalance: Math.abs(balanceAfter),
            message: `Withdrawal amount of Rs. ${withdrawAmt} exceeds ${partnerToCheck}'s available balance of Rs. ${balInfo.availableBalance}. Confirmation required.`
          });
        }

        const disbursal = await DB.recordDisbursal({
          version,
          monthIndex,
          customerId,
          customerName: customerName || customer.name,
          disbursedBy: disbursedBy === 'admin' ? customer.referral : disbursedBy,
          amount: withdrawAmt,
          date,
          notes
        });

        return sendJSON(res, 201, { success: true, message: 'Auction payout recorded', disbursal });
      }

      if (pathname === '/api/accounts/disbursals' && method === 'DELETE') {
        if (isVarathaHeader) {
          return sendJSON(res, 403, { success: false, message: 'Forbidden: Varatha cannot delete auction payouts.' });
        }
        const body = await parseBody(req);
        const { disbursalId } = body;
        if (!disbursalId) {
          return sendJSON(res, 400, { success: false, message: 'DisbursalId required' });
        }
        await DB.deleteDisbursal(disbursalId);
        return sendJSON(res, 200, { success: true, message: 'Disbursal deleted' });
      }

      // 10. Master Admin Supervisory Analytics Endpoints (blocked for Varatha)
      if (pathname === '/api/master/partner-analytics' && method === 'GET') {
        if (isVarathaHeader) {
          return sendJSON(res, 403, { success: false, message: 'Forbidden: Master analytics restricted to JV Admin.' });
        }
        const referral = parsedUrl.query.referral || 'PLSSV';
        const targetVersion = parsedUrl.query.version || null;
        const monthIndex = parsedUrl.query.monthIndex !== undefined ? parseInt(parsedUrl.query.monthIndex) : null;
        const analytics = await DB.getMasterPartnerAnalytics(referral, targetVersion, monthIndex);
        return sendJSON(res, 200, { success: true, analytics });
      }

      if (pathname === '/api/master/consolidated-summary' && method === 'GET') {
        if (isVarathaHeader) {
          return sendJSON(res, 403, { success: false, message: 'Forbidden: Master summary restricted to JV Admin.' });
        }
        const targetVersion = parsedUrl.query.version || null;
        const monthIndex = parsedUrl.query.monthIndex !== undefined ? parseInt(parsedUrl.query.monthIndex) : null;
        const summary = await DB.getMasterConsolidatedSummary(targetVersion, monthIndex);
        return sendJSON(res, 200, { success: true, summary });
      }

      // 11. Vercel Cron / Scheduled Monthly Backup Endpoint
      if ((pathname === '/api/cron/monthly-backup' || pathname === '/api/admin/trigger-backup') && (method === 'GET' || method === 'POST')) {
        const { processMonthlyBackupEmail } = require('./monthlyBackup');
        const force = parsedUrl.query.force === 'true';
        const monthIndex = parsedUrl.query.monthIndex !== undefined ? parseInt(parsedUrl.query.monthIndex) : null;
        const result = await processMonthlyBackupEmail(force, monthIndex);
        return sendJSON(res, 200, { success: true, result });
      }

      // 12. PLSSV Personal Collection & Expense Tracker + Copyable Monthly Statement (PLSSV ONLY)
      if (pathname === '/api/plssv/monthly-statement' && method === 'GET') {
        const reqUser = (parsedUrl.query.user || '').trim().toUpperCase();
        if (reqUser !== 'PLSSV') {
          return sendJSON(res, 403, { success: false, message: 'Forbidden: This statement is strictly restricted to PLSSV login only.' });
        }
        const monthIndex = parseInt(parsedUrl.query.monthIndex || '0');
        const statement = await DB.getPLSSVMonthlyStatementData(monthIndex);
        return sendJSON(res, 200, { success: true, statement });
      }

      if (pathname === '/api/personal-tracker' && method === 'GET') {
        const user = (parsedUrl.query.user || '').trim();
        if (user && user.toUpperCase() !== 'PLSSV') {
          return sendJSON(res, 403, { success: false, message: 'Forbidden: Personal tracker is restricted to PLSSV only.' });
        }
        const monthIndex = parsedUrl.query.monthIndex !== undefined ? parseInt(parsedUrl.query.monthIndex) : null;
        const entries = await DB.getPersonalEntries('PLSSV', monthIndex);
        return sendJSON(res, 200, { success: true, entries });
      }

      if (pathname === '/api/personal-tracker' && method === 'POST') {
        const body = await parseBody(req);
        const { user, type, monthIndex, amount, reason, date } = body;
        if (user && String(user).trim().toUpperCase() !== 'PLSSV') {
          return sendJSON(res, 403, { success: false, message: 'Forbidden: Personal tracker is restricted to PLSSV only.' });
        }
        if (monthIndex === undefined || amount === undefined || !type) {
          return sendJSON(res, 400, { success: false, message: 'type, monthIndex and amount are required' });
        }
        const entry = await DB.addPersonalEntry({
          user: 'PLSSV',
          type,
          monthIndex,
          amount,
          reason,
          date
        });
        return sendJSON(res, 201, { success: true, message: 'Entry saved', entry });
      }

      if (pathname === '/api/personal-tracker' && method === 'DELETE') {
        const body = await parseBody(req);
        const id = (body && body.id) || parsedUrl.query.id;
        if (!id) {
          return sendJSON(res, 400, { success: false, message: 'id is required' });
        }
        await DB.deletePersonalEntry(id);
        return sendJSON(res, 200, { success: true, message: 'Entry deleted' });
      }


      return sendJSON(res, 404, { success: false, message: 'API endpoint not found' });
    } catch (err) {
      console.error('API Error:', err);
      return sendJSON(res, 500, { success: false, message: 'Internal server error', error: err.message });
    }
  }

  // Static File Serving (fallback for Vercel / local development)
  let safePath = pathname || '/';
  if (safePath === '/' || safePath === '') safePath = '/index.html';

  if (safePath.startsWith('/assets/')) {
    safePath = safePath.replace('/assets/', '/assests/');
  }

  let decodedPath = safePath;
  try {
    decodedPath = decodeURIComponent(safePath);
  } catch (e) {
    decodedPath = safePath;
  }

  const filePath = path.join(__dirname, decodedPath);

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Server Error: ${err.code}`);
      }
    } else {
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    }
  });
}

const server = http.createServer(handleRequest);

if (require.main === module) {
  async function startServer() {
    try {
      console.log('Initializing database connection...');
      await DB.initDatabase();
      server.listen(PORT, () => {
        console.log(`====================================================`);
        console.log(`🚀 JayanVijayan Chit Fund System is running!`);
        console.log(`🍃 Connected to MongoDB Atlas Cluster`);
        console.log(`🌐 Local Web URL: http://localhost:${PORT}`);
        console.log(`====================================================`);
      });
    } catch (err) {
      console.error('Failed to start server:', err);
      process.exit(1);
    }
  }
  startServer();
}

module.exports = handleRequest;
