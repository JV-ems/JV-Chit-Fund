const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns');
const mongoose = require('mongoose');

// Configure custom DNS resolvers for Windows SRV record resolution
try {
  dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
  if (dns.setDefaultResultOrder) {
    dns.setDefaultResultOrder('ipv4first');
  }
} catch (e) {
  console.log('DNS config warning:', e.message);
}

const { CHIT_CONFIGS, CORE_REFERRALS, getSchemeMonthFromDate } = require('./chitConfig');

const MONGO_URI = process.env.MONGO_URI || 'mongodb+srv://jvchitfund_db_user:CWmlSuUW9pofTrrn@cluster0.ju4gflm.mongodb.net/jvchitfund?retryWrites=true&w=majority';
const DATA_DIR = path.join(__dirname, 'data');

const FILES = {
  users: path.join(DATA_DIR, 'master_users.json'),
  'JV_1.0': path.join(DATA_DIR, 'jv_1_customers.json'),
  'JV_2.0': path.join(DATA_DIR, 'jv_2_customers.json'),
  'JV_3.0': path.join(DATA_DIR, 'jv_3_customers.json'),
  accounts: path.join(DATA_DIR, 'jv_accounts.json')
};

// ==========================================
// MONGOOSE SCHEMAS & MODELS
// ==========================================
const UserSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  username: { type: String, required: true },
  mobile: { type: String, default: '' },
  name: { type: String, default: '' },
  role: { type: String, default: 'customer' },
  referral: { type: String, default: '' },
  version: { type: String, default: '' },
  schemeType: { type: String, default: '' },
  customerId: { type: String, default: null },
  passwordHash: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
}, { timestamps: true });

const CustomerSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  mainCustomerId: { type: String, default: null },
  shortCustomerId: { type: String, default: null },
  seqNo: { type: Number, default: 0 },
  password: { type: String, default: '1234' },
  sno: { type: Number, default: 0 },
  name: { type: String, required: true },
  mobile: { type: String, default: '' },
  referral: { type: String, required: true },
  version: { type: String, required: true },
  schemeType: { type: String, required: true },
  payments: { type: mongoose.Schema.Types.Mixed, default: [] },
  withdrawal: {
    isWithdrawn: { type: Boolean, default: false },
    withdrawDate: { type: String, default: null },
    disbursedBy: { type: String, default: null },
    amount: { type: Number, default: 0 }
  },
  createdAt: { type: String, default: () => new Date().toISOString() }
}, { timestamps: true });

const TransferSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  version: { type: String, required: true },
  monthIndex: { type: Number, required: true },
  entryType: { type: String, default: 'DR' },
  fromReferral: { type: String, default: '' },
  toReferral: { type: String, default: '' },
  isOutside: { type: Boolean, default: false },
  otherPartyName: { type: String, default: null },
  otherRecipientName: { type: String, default: null },
  otherSenderName: { type: String, default: null },
  amount: { type: Number, default: 0 },
  date: { type: String, default: '' },
  notes: { type: String, default: '' },
  createdAt: { type: String, default: () => new Date().toISOString() }
}, { timestamps: true });

const DisbursalSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  version: { type: String, required: true },
  monthIndex: { type: Number, required: true },
  customerId: { type: String, required: true },
  customerName: { type: String, default: '' },
  disbursedBy: { type: String, required: true },
  amount: { type: Number, default: 0 },
  date: { type: String, default: '' },
  notes: { type: String, default: '' },
  createdAt: { type: String, default: () => new Date().toISOString() }
}, { timestamps: true });

const BackupLogSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  monthKey: { type: String, required: true, unique: true },
  sentAt: { type: String, default: () => new Date().toISOString() },
  recipient: { type: String, default: '' },
  customerCount: { type: Number, default: 0 }
}, { timestamps: true });

// Add performance indexes
CustomerSchema.index({ version: 1, referral: 1 });
CustomerSchema.index({ mobile: 1 });
CustomerSchema.index({ id: 1, version: 1 });
CustomerSchema.index({ shortCustomerId: 1 });
CustomerSchema.index({ mainCustomerId: 1 });

UserSchema.index({ username: 1 });
UserSchema.index({ mobile: 1 });
UserSchema.index({ customerId: 1 });

TransferSchema.index({ version: 1, monthIndex: 1 });
DisbursalSchema.index({ version: 1, monthIndex: 1 });

const PersonalEntrySchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  user: { type: String, required: true, default: 'PLSSV' },
  type: { type: String, required: true, enum: ['AC', 'EXPENSE', 'OTHERSIDE_INWARD'] },
  version: { type: String, default: 'JV_1.0' },
  monthIndex: { type: Number, required: true },
  amount: { type: Number, required: true },
  reason: { type: String, default: '' },
  date: { type: String, default: () => new Date().toISOString().split('T')[0] },
  createdAt: { type: String, default: () => new Date().toISOString() }
}, { timestamps: true });

PersonalEntrySchema.index({ user: 1, monthIndex: 1, type: 1 });

const PartnerMonthlySummarySchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  version: { type: String, required: true },
  partnerName: { type: String, required: true },
  partnerLogin: { type: String, required: true },
  monthIndex: { type: Number, required: true },
  financialMonth: { type: String, required: true },
  monthShort: { type: String, default: '' },
  openingBalance: { type: Number, default: 0 },
  customerCollectionCR: { type: Number, default: 0 },
  insideCR: { type: Number, default: 0 },
  outsideCR: { type: Number, default: 0 },
  totalCR: { type: Number, default: 0 },
  customerWithdrawDR: { type: Number, default: 0 },
  insideDR: { type: Number, default: 0 },
  outsideDR: { type: Number, default: 0 },
  totalDR: { type: Number, default: 0 },
  netMovement: { type: Number, default: 0 },
  closingBalance: { type: Number, default: 0 },
  lastUpdated: { type: Date, default: Date.now }
}, { timestamps: true });

PartnerMonthlySummarySchema.index({ version: 1, partnerName: 1, monthIndex: 1 }, { unique: true });

const User = mongoose.model('User', UserSchema);
const Customer = mongoose.model('Customer', CustomerSchema);
const Transfer = mongoose.model('Transfer', TransferSchema);
const Disbursal = mongoose.model('Disbursal', DisbursalSchema);
const BackupLog = mongoose.model('BackupLog', BackupLogSchema);
const PersonalEntry = mongoose.model('PersonalEntry', PersonalEntrySchema);
const PartnerMonthlySummary = mongoose.model('PartnerMonthlySummary', PartnerMonthlySummarySchema);

// Temporary performance cache (MongoDB remains source of truth; invalidated on any mutation)
const _summaryCache = new Map();
const CACHE_TTL_MS = 30000;

function getCache(key) {
  const hit = _summaryCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL_MS) {
    _summaryCache.delete(key);
    return null;
  }
  return hit.val;
}

function setCache(key, val) {
  _summaryCache.set(key, { val, ts: Date.now() });
}

function invalidateSummaryCache(version = null) {
  if (!version) {
    _summaryCache.clear();
    return;
  }
  for (const k of _summaryCache.keys()) {
    if (k.includes(version) || k.includes('Overall') || k.includes('PLSSV')) {
      _summaryCache.delete(k);
    }
  }
}

// Simple secure hash
function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function readJSONFile(file, defaultData = []) {
  try {
    if (!fs.existsSync(file)) return defaultData;
    let content = fs.readFileSync(file, 'utf-8');
    if (content.charCodeAt(0) === 0xFEFF) {
      content = content.slice(1);
    }
    return JSON.parse(content.trim() || '[]');
  } catch (e) {
    console.error(`Error reading ${file}:`, e);
    return defaultData;
  }
}

function generateCustomerIDs(version, schemeType, seqNo, dateInput = null) {
  const verStr = String(version || 'JV_1.0');
  const parts = verStr.split('_');
  const verNum = parts[1] ? parts[1].split('.')[0] : '1';

  let schemeNum = 1;
  const cfg = CHIT_CONFIGS[verStr];
  if (cfg && cfg.schemes) {
    const keys = Object.keys(cfg.schemes);
    const idx = keys.indexOf(String(schemeType));
    if (idx !== -1) {
      schemeNum = idx + 1;
    }
  } else {
    if (String(schemeType) === '2500') schemeNum = 2;
    else if (String(schemeType) === '5000') schemeNum = 3;
  }

  const year = dateInput ? new Date(dateInput).getFullYear() : new Date().getFullYear();
  const seqPadded = String(seqNo || 1).padStart(3, '0');

  const mainCustomerId = `${verNum}JV${schemeNum}${year}${seqPadded}`;
  const shortCustomerId = `JV${seqPadded}`;
  return { mainCustomerId, shortCustomerId };
}

// Connect to MongoDB Atlas & Migrate JSON data if collections are empty (runs once per process)
let _dbInitialized = false;
let _dbInitPromise = null;

async function initDatabase() {
  if (_dbInitialized && mongoose.connection.readyState === 1) {
    return;
  }
  if (_dbInitPromise) {
    return _dbInitPromise;
  }

  _dbInitPromise = (async () => {
    try {
      if (mongoose.connection.readyState === 0) {
        console.log('Connecting to MongoDB Atlas...');
        await mongoose.connect(MONGO_URI, {
          serverSelectionTimeoutMS: 20000
        });
        console.log('Connected to MongoDB Atlas!');
      }

    // 1. Migrate / Seed Admin & Users
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      console.log('Seeding users into MongoDB...');
      let jsonUsers = readJSONFile(FILES.users, []);
      if (!jsonUsers || jsonUsers.length === 0) {
        jsonUsers = [
          { id: 'adm_1', username: 'PLSSV', name: 'PLSSV (Partner Admin)', role: 'admin', referral: 'PLSSV', mobile: '6384625665', passwordHash: hashPassword('1234') },
          { id: 'adm_2', username: 'Arun', name: 'Arun (Partner Admin)', role: 'admin', referral: 'Arun', mobile: '9488517403', passwordHash: hashPassword('1234') },
          { id: 'adm_3', username: 'Varatha', name: 'Varatha (Partner Admin)', role: 'admin', referral: 'Varatha', mobile: '7092202771', passwordHash: hashPassword('1234') },
          { id: 'adm_4', username: 'Ramana', name: 'Ramana (Partner Admin)', role: 'admin', referral: 'Ramana', mobile: '6369999091', passwordHash: hashPassword('1234') },
          { id: 'adm_5', username: 'Vicky', name: 'Vicky (Partner Admin)', role: 'admin', referral: 'Vicky', mobile: '9025445125', passwordHash: hashPassword('1234') },
          { id: 'adm_6', username: 'admin', name: 'Master Admin', role: 'admin', referral: 'All', mobile: '', passwordHash: hashPassword('admin123') }
        ];
      }
      for (const u of jsonUsers) {
        await User.updateOne({ id: u.id }, { $set: u }, { upsert: true });
      }
      console.log('Users seeded successfully!');
    }

    // Update partner admin mobile numbers in MongoDB
    const adminMobiles = {
      'PLSSV': '6384625665',
      'Arun': '9488517403',
      'Varatha': '7092202771',
      'Ramana': '6369999091',
      'Vicky': '9025445125'
    };
    for (const [username, mobile] of Object.entries(adminMobiles)) {
      await User.updateOne(
        { username, role: 'admin' },
        { $set: { mobile } }
      );
    }

    // 2. Migrate Customers
    const customerCount = await Customer.countDocuments();
    if (customerCount === 0) {
      console.log('Seeding customers into MongoDB...');
      for (const ver of ['JV_1.0', 'JV_2.0', 'JV_3.0']) {
        const jsonCusts = readJSONFile(FILES[ver], []);
        for (const c of jsonCusts) {
          if (!c.version) c.version = ver;
          await Customer.updateOne({ id: c.id }, { $set: c }, { upsert: true });
        }
      }
      console.log('Customers seeded successfully!');
    }

    // Safely backfill missing customer IDs / password / seqNo for existing records
    const existingCusts = await Customer.find({}).sort({ createdAt: 1, sno: 1 });
    let currentSeq = 1;
    for (const c of existingCusts) {
      let needsUpdate = false;
      const updates = {};

      if (!c.seqNo || c.seqNo === 0) {
        updates.seqNo = currentSeq;
        needsUpdate = true;
      } else {
        currentSeq = Math.max(currentSeq, c.seqNo);
      }

      if (!c.password) {
        updates.password = '1234';
        needsUpdate = true;
      }

      if (!c.mainCustomerId || !c.shortCustomerId || c.mainCustomerId.startsWith('10JV') || c.mainCustomerId.startsWith('20JV') || c.mainCustomerId.startsWith('30JV')) {
        const targetSeq = updates.seqNo || c.seqNo || currentSeq;
        const ids = generateCustomerIDs(c.version, c.schemeType, targetSeq, c.createdAt);
        updates.mainCustomerId = ids.mainCustomerId;
        updates.shortCustomerId = ids.shortCustomerId;
        needsUpdate = true;
      }

      if (needsUpdate) {
        await Customer.updateOne({ _id: c._id }, { $set: updates });
      }
      currentSeq++;
    }

    // 3. Migrate Accounts (Transfers & Disbursals)
    const transferCount = await Transfer.countDocuments();
    const disbursalCount = await Disbursal.countDocuments();
    if (transferCount === 0 && disbursalCount === 0) {
      console.log('Seeding accounts transfers and disbursals into MongoDB...');
      const accountsObj = readJSONFile(FILES.accounts, { transfers: [], disbursals: [] });
      if (accountsObj.transfers && accountsObj.transfers.length > 0) {
        for (const t of accountsObj.transfers) {
          await Transfer.updateOne({ id: t.id }, { $set: t }, { upsert: true });
        }
      }
      if (accountsObj.disbursals && accountsObj.disbursals.length > 0) {
        for (const d of accountsObj.disbursals) {
          await Disbursal.updateOne({ id: d.id }, { $set: d }, { upsert: true });
        }
      }
      console.log('Accounts data seeded successfully!');
    }

      // 4. Initialize Partner Monthly Summaries collection if empty
      const summaryCount = await PartnerMonthlySummary.countDocuments();
      if (summaryCount === 0) {
        console.log('Initializing PartnerMonthlySummary collection in MongoDB...');
        for (const ver of ['JV_1.0', 'JV_2.0', 'JV_3.0']) {
          await DB.syncPartnerMonthlySummaries(ver);
        }
        console.log('PartnerMonthlySummary initialized!');
      }
      _dbInitialized = true;
    } catch (err) {
      _dbInitPromise = null;
      console.error('Failed to initialize MongoDB connection or migration:', err);
      throw err;
    }
  })();

  return _dbInitPromise;
}

const DB = {
  initDatabase,

  // Authentication
  async authenticate(username, password) {
    const inputHash = hashPassword(password);
    const trimmedUsername = (username || '').trim();
    const user = await User.findOne({
      $or: [
        { username: { $regex: new RegExp(`^${trimmedUsername}$`, 'i') } },
        { mobile: trimmedUsername }
      ],
      passwordHash: inputHash
    }).lean();

    if (!user) return null;
    const { passwordHash, ...safeUser } = user;
    return safeUser;
  },

  async getAllUsers() {
    const users = await User.find({}).lean();
    return users.map(({ passwordHash, ...u }) => u);
  },

  async changePassword(usernameOrMobile, oldPassword, newPassword) {
    const trimmed = (usernameOrMobile || '').trim();
    if (!trimmed || !oldPassword || !newPassword) {
      return { success: false, message: 'Current password and new password are required' };
    }
    const oldHash = hashPassword(oldPassword);
    const user = await User.findOne({
      $or: [
        { username: { $regex: new RegExp(`^${trimmed}$`, 'i') } },
        { mobile: trimmed },
        { id: trimmed },
        { referral: trimmed }
      ],
      passwordHash: oldHash
    });
    if (!user) {
      return { success: false, message: 'Current password is incorrect' };
    }
    const newHash = hashPassword(newPassword);
    user.passwordHash = newHash;
    await user.save();
    return { success: true, message: 'Password changed successfully!' };
  },

  async resetPassword(usernameOrMobile, newPassword) {
    const trimmed = (usernameOrMobile || '').trim();
    if (!trimmed || !newPassword) {
      return { success: false, message: 'Username/Mobile and New Password are required' };
    }
    const user = await User.findOne({
      $or: [
        { username: { $regex: new RegExp(`^${trimmed}$`, 'i') } },
        { mobile: trimmed },
        { id: trimmed },
        { referral: trimmed }
      ]
    });
    if (!user) {
      return { success: false, message: 'User or Mobile number not found' };
    }
    const newHash = hashPassword(newPassword);
    user.passwordHash = newHash;
    await user.save();
    return { success: true, message: 'Password reset successfully!' };
  },


  // Customer Management
  async getCustomers(version = 'JV_3.0', referral = null) {
    const query = { version };
    if (referral && referral !== 'All') {
      query.referral = referral;
    }
    const list = await Customer.find(query).lean();
    return list;
  },

  async getCustomerById(version, customerId) {
    const customer = await Customer.findOne({ id: customerId, version }).lean();
    return customer || await Customer.findOne({ id: customerId }).lean();
  },

  async addCustomer({ name, mobile, referral, version = 'JV_3.0', schemeType = '1000', password = '1234' }) {
    const allCustsInVer = await Customer.find({ version }).lean();
    const maxSno = allCustsInVer.length > 0 ? Math.max(...allCustsInVer.map(c => c.sno || 0)) : 0;
    
    const allCustsAllVer = await Customer.find({}).lean();
    const maxSeqNo = allCustsAllVer.length > 0 ? Math.max(...allCustsAllVer.map(c => c.seqNo || 0)) : 0;
    const nextSeq = maxSeqNo + 1;

    const ids = generateCustomerIDs(version, schemeType, nextSeq);
    const customerId = `CUST_${version.replace('.', '_')}_${Date.now()}`;

    // Initialize 12 months payment array
    const payments = Array(12).fill(null).map((_, idx) => ({
      monthIndex: idx,
      isPaid: false,
      paidDate: null,
      amount: 0
    }));

    const newCustomer = {
      id: customerId,
      mainCustomerId: ids.mainCustomerId,
      shortCustomerId: ids.shortCustomerId,
      seqNo: nextSeq,
      password: password || '1234',
      sno: maxSno + 1,
      name: name.trim(),
      mobile: mobile ? mobile.trim() : '',
      referral: referral.trim(),
      version,
      schemeType: schemeType.toString(),
      payments,
      withdrawal: {
        isWithdrawn: false,
        withdrawDate: null,
        disbursedBy: null,
        amount: 0
      },
      createdAt: new Date().toISOString()
    };

    await Customer.create(newCustomer);

    // Create user login account for customer
    if (mobile && mobile.trim()) {
      const mob = mobile.trim();
      await User.deleteMany({ mobile: mob, version });
      await User.create({
        id: `user_${customerId}`,
        username: mob,
        mobile: mob,
        name: name.trim(),
        role: 'customer',
        referral: referral.trim(),
        version,
        schemeType: schemeType.toString(),
        customerId: customerId,
        passwordHash: hashPassword(password || '1234')
      });
    }

    await this.syncPartnerMonthlySummaries(version);
    return newCustomer;
  },

  async updatePayment(version, customerId, monthIndex, isPaid, paidDate) {
    const customer = await Customer.findOne({ id: customerId, version });
    if (!customer) return null;

    if (!customer.payments || customer.payments.length === 0) {
      customer.payments = Array(12).fill(null).map((_, idx) => ({
        monthIndex: idx,
        isPaid: false,
        paidDate: null
      }));
    }

    customer.payments[monthIndex] = {
      monthIndex,
      isPaid: !!isPaid,
      paidDate: isPaid ? (paidDate || new Date().toISOString().split('T')[0]) : null
    };

    customer.markModified('payments');
    await customer.save();
    await this.syncPartnerMonthlySummaries(version);
    return customer.toObject();
  },

  async hasCustomerWithdrawn(version, customerId) {
    const customer = await Customer.findOne({ id: customerId, version }).lean();
    const existingDisbursal = await Disbursal.findOne({ id: { $exists: true }, version, customerId }).lean();
    return Boolean((customer && customer.withdrawal && customer.withdrawal.isWithdrawn) || existingDisbursal);
  },

  async updateWithdrawal(version, customerId, isWithdrawn, withdrawDate, disbursedBy = null, amount = 0) {
    const customer = await Customer.findOne({ id: customerId, version });
    if (!customer) return null;

    const cleanDate = isWithdrawn ? (withdrawDate || new Date().toISOString().split('T')[0]) : null;
    const cleanDisbursedBy = isWithdrawn ? (disbursedBy || customer.referral) : null;
    const cleanAmount = isWithdrawn ? (parseFloat(amount) || 0) : 0;

    customer.withdrawal = {
      isWithdrawn: !!isWithdrawn,
      withdrawDate: cleanDate,
      disbursedBy: cleanDisbursedBy,
      amount: cleanAmount
    };

    customer.markModified('withdrawal');
    await customer.save();

    if (isWithdrawn) {
      const existingDisb = await Disbursal.findOne({ version, customerId }).lean();
      if (!existingDisb) {
        const mIdx = getSchemeMonthFromDate(cleanDate, version);
        await Disbursal.create({
          id: `DISB_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          version,
          monthIndex: (mIdx !== null && mIdx !== undefined) ? mIdx : 0,
          customerId,
          customerName: customer.name || '',
          disbursedBy: cleanDisbursedBy,
          amount: cleanAmount,
          date: cleanDate,
          notes: `Auction payout`,
          createdAt: new Date().toISOString()
        });
      }
    } else {
      await Disbursal.deleteMany({ version, customerId });
    }

    await this.syncPartnerMonthlySummaries(version);
    return customer.toObject();
  },

  async getPartnerAvailableBalance(version = 'JV_1.0', monthIndex = 0, partnerReferral) {
    const targetVer = (!version || version === 'Overall') ? 'JV_1.0' : version;
    const targetMIdx = Math.max(0, Math.min(11, parseInt(monthIndex || 0)));
    const partner = (partnerReferral || 'PLSSV').trim();

    // Always compute fresh from authoritative MongoDB records for validation accuracy
    const summary = await this.getAccountsSummary(targetVer, targetMIdx, null, null, true);
    const partnerBal = (summary.partnerBalances || []).find(p => p.referral === partner) || {
      referral: partner,
      openingBalance: 0,
      collectionsCR: 0,
      transfersIn: 0,
      transfersOut: 0,
      outsideCR: 0,
      outsideDR: 0,
      disbursalsDR: 0,
      netCurrent: 0,
      closingBalance: 0
    };

    const previousMonthClosingBalance = partnerBal.openingBalance || 0;
    const customerCollectionCR = partnerBal.collectionsCR || 0;
    const outsideCR = partnerBal.outsideCR || 0;
    const outsideDR = partnerBal.outsideDR || 0;
    const insideCR = (partnerBal.transfersIn || 0) - outsideCR;
    const insideDR = (partnerBal.transfersOut || 0) - outsideDR;
    const existingDisbursalsDR = partnerBal.disbursalsDR || 0;

    // Net current month movement across collections, inside CR/DR, outside CR/DR, and already disbursed payouts
    const currentMonthNetCollection = (customerCollectionCR + insideCR + outsideCR) - (insideDR + outsideDR + existingDisbursalsDR);
    const availableBalance = previousMonthClosingBalance + currentMonthNetCollection;

    const cfg = CHIT_CONFIGS[targetVer] || CHIT_CONFIGS['JV_1.0'] || {};
    const monthName = (cfg.months && cfg.months[targetMIdx] && cfg.months[targetMIdx].name) || `Month ${targetMIdx + 1}`;

    return {
      version: targetVer,
      monthIndex: targetMIdx,
      monthName,
      partner,
      previousMonthClosingBalance,
      currentMonthNetCollection,
      availableBalance,
      breakdown: {
        customerCollectionCR,
        insideCR,
        insideDR,
        outsideCR,
        outsideDR,
        existingDisbursalsDR
      }
    };
  },

  async getCustomerAvailableBalance(version, customerId, monthIndex = null, partnerReferral = null) {
    const customer = await Customer.findOne({ id: customerId, version }).lean() || await Customer.findOne({ id: customerId }).lean();
    if (!customer) {
      return { eligibleCollection: 0, outsideInward: 0, availableAmount: 0, availableBalance: 0 };
    }

    const ver = customer.version || version || 'JV_1.0';
    const targetPartner = (partnerReferral && partnerReferral !== 'All' && partnerReferral !== 'admin')
      ? partnerReferral
      : customer.referral;
    const today = new Date();
    const fallbackIdx = (today.getMonth() + 1 - 10 + 12) % 12;
    const targetMIdx = (monthIndex !== null && monthIndex !== undefined && !isNaN(parseInt(monthIndex)))
      ? parseInt(monthIndex)
      : fallbackIdx;

    const partnerAvail = await this.getPartnerAvailableBalance(ver, targetMIdx, targetPartner);
    return {
      customer,
      ...partnerAvail,
      availableAmount: partnerAvail.availableBalance
    };
  },

  async deleteCustomer(version, customerId) {
    await Customer.deleteOne({ id: customerId, version });
    await User.deleteMany({ customerId });
    await Disbursal.deleteMany({ version, customerId });
    await this.syncPartnerMonthlySummaries(version);
    return true;
  },

  // ==========================================
  // ACCOUNTS & BALANCE SHEET METHODS
  // ==========================================
  async getAccountsData() {
    const transfers = await Transfer.find({}).lean();
    const disbursals = await Disbursal.find({}).lean();
    return { transfers, disbursals };
  },

  async recordTransfer({ version, monthIndex, entryType = 'DR', fromReferral, toReferral, otherRecipientName, otherSenderName, otherPartyName, amount, date, notes }) {
    const fromRef = (fromReferral || '').trim();
    const toRef = (toReferral || '').trim();
    const isOutside = fromRef === 'Others' || toRef === 'Others';
    const outsideName = (otherPartyName || (toRef === 'Others' ? otherRecipientName : otherSenderName) || '').trim();

    const newTransfer = {
      id: `TRF_${Date.now()}_${Math.floor(Math.random()*1000)}`,
      version,
      monthIndex: parseInt(monthIndex),
      entryType: (entryType || (fromRef === 'Others' ? 'CR' : 'DR')).toUpperCase(),
      fromReferral: fromRef,
      toReferral: toRef,
      isOutside,
      otherPartyName: isOutside ? outsideName : null,
      otherRecipientName: (toRef === 'Others' && outsideName) ? outsideName : null,
      otherSenderName: (fromRef === 'Others' && outsideName) ? outsideName : null,
      amount: parseFloat(amount) || 0,
      date: date || new Date().toISOString().split('T')[0],
      notes: notes ? notes.trim() : '',
      createdAt: new Date().toISOString()
    };

    await Transfer.create(newTransfer);
    await this.syncPartnerMonthlySummaries(version);
    return newTransfer;
  },

  async deleteTransfer(transferId) {
    const existing = await Transfer.findOne({ id: transferId }).lean();
    await Transfer.deleteOne({ id: transferId });
    await this.syncPartnerMonthlySummaries(existing ? existing.version : 'JV_1.0');
    return true;
  },

  async recordDisbursal({ version, monthIndex, customerId, customerName, disbursedBy, amount, date, notes }) {
    const newDisbursal = {
      id: `DISB_${Date.now()}_${Math.floor(Math.random()*1000)}`,
      version,
      monthIndex: parseInt(monthIndex),
      customerId,
      customerName: customerName || '',
      disbursedBy: disbursedBy.trim(),
      amount: parseFloat(amount) || 0,
      date: date || new Date().toISOString().split('T')[0],
      notes: notes ? notes.trim() : '',
      createdAt: new Date().toISOString()
    };

    await Disbursal.create(newDisbursal);
    const customer = await Customer.findOne({ id: customerId, version });
    if (customer) {
      customer.withdrawal = {
        isWithdrawn: true,
        withdrawDate: newDisbursal.date,
        disbursedBy: newDisbursal.disbursedBy,
        amount: newDisbursal.amount
      };
      customer.markModified('withdrawal');
      await customer.save();
    }
    await this.syncPartnerMonthlySummaries(version);
    return newDisbursal;
  },

  async deleteDisbursal(disbursalId) {
    const disb = await Disbursal.findOne({ id: disbursalId }).lean();
    if (disb) {
      await Disbursal.deleteOne({ id: disbursalId });
      await this.updateWithdrawal(disb.version, disb.customerId, false, null, null, 0);
    }
    return true;
  },

  // ==========================================
  // PLSSV PERSONAL TRACKER (A/C & EXPENSES)
  // ==========================================
  async getPersonalEntries(user = 'PLSSV', monthIndex = null) {
    const filter = { user: (user || 'PLSSV').trim() };
    if (monthIndex !== null && monthIndex !== undefined && !isNaN(parseInt(monthIndex))) {
      filter.monthIndex = parseInt(monthIndex);
    }
    const entries = await PersonalEntry.find(filter).sort({ createdAt: -1 }).lean();
    return entries.map(e => ({
      id: e.id,
      user: e.user,
      type: e.type,
      monthIndex: e.monthIndex,
      amount: e.amount,
      reason: e.reason || '',
      date: e.date || '',
      createdAt: e.createdAt
    }));
  },

  async addPersonalEntry({ user = 'PLSSV', type, monthIndex, amount, reason = '', date }) {
    const cleanAmount = parseFloat(amount) || 0;
    if (cleanAmount <= 0) throw new Error('Amount must be greater than zero');
    const newEntry = {
      id: `PERS_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      user: (user || 'PLSSV').trim(),
      type: (type || 'EXPENSE').toUpperCase(),
      monthIndex: parseInt(monthIndex),
      amount: cleanAmount,
      reason: (reason || '').trim(),
      date: date || new Date().toISOString().split('T')[0],
      createdAt: new Date().toISOString()
    };
    await PersonalEntry.create(newEntry);
    invalidateSummaryCache();
    return newEntry;
  },

  async deletePersonalEntry(id) {
    await PersonalEntry.deleteOne({ id });
    invalidateSummaryCache();
    return true;
  },

  // ==========================================
  // PERSISTENT PARTNER MONTHLY SUMMARIES IN MONGODB
  // ==========================================
  async syncPartnerMonthlySummaries(version = 'JV_1.0', preloadedCustomers = null, preloadedAcc = null) {
    const targetVer = (!version || version === 'Overall') ? 'JV_1.0' : version;
    const config = CHIT_CONFIGS[targetVer] || CHIT_CONFIGS['JV_1.0'] || {};
    const customers = preloadedCustomers || await this.getCustomers(targetVer);
    const acc = preloadedAcc || await this.getAccountsData();
    const transfers = (acc.transfers || []).filter(t => t.version === targetVer);
    const disbursals = (acc.disbursals || []).filter(d => d.version === targetVer);

    const CAL_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const startCal = config.startCalendarMonth || 10;
    const numMonths = (config.months || []).length || 12;

    const bulkOps = [];
    const now = new Date();

    CORE_REFERRALS.forEach(partner => {
      let runningBalance = 0;

      for (let m = 0; m < numMonths; m++) {
        const openingBalance = runningBalance;

        let customerCollectionCR = 0;
        customers.forEach(c => {
          if (c.referral !== partner) return;
          const scheme = (config.schemes && config.schemes[c.schemeType]) || (config.schemes && Object.values(config.schemes)[0]) || { basePayable: 1000 };
          (c.payments || []).forEach((payItem, payIdx) => {
            if (payItem && payItem.isPaid) {
              const colMonthIdx = payItem.paidDate ? getSchemeMonthFromDate(payItem.paidDate, targetVer) : payIdx;
              const targetColIdx = (colMonthIdx !== null && colMonthIdx !== undefined) ? colMonthIdx : payIdx;
              if (targetColIdx === m) {
                const payable = (scheme.monthlyPayable && scheme.monthlyPayable[payIdx]) || scheme.basePayable || 1000;
                customerCollectionCR += payable;
              }
            }
          });
        });

        const customerWithdrawDR = disbursals
          .filter(d => d.monthIndex === m && d.disbursedBy === partner)
          .reduce((sum, d) => sum + (d.amount || 0), 0);

        const insideCR = transfers
          .filter(t => t.monthIndex === m && t.toReferral === partner && t.fromReferral !== 'Others' && !t.isOutside && CORE_REFERRALS.includes(t.fromReferral))
          .reduce((sum, t) => sum + (t.amount || 0), 0);

        const insideDR = transfers
          .filter(t => t.monthIndex === m && t.fromReferral === partner && t.toReferral !== 'Others' && !t.isOutside && CORE_REFERRALS.includes(t.toReferral))
          .reduce((sum, t) => sum + (t.amount || 0), 0);

        const outsideCR = transfers
          .filter(t => t.monthIndex === m && t.toReferral === partner && (t.fromReferral === 'Others' || t.isOutside))
          .reduce((sum, t) => sum + (t.amount || 0), 0);

        const outsideDR = transfers
          .filter(t => t.monthIndex === m && t.fromReferral === partner && (t.toReferral === 'Others' || t.isOutside))
          .reduce((sum, t) => sum + (t.amount || 0), 0);

        const totalCR = customerCollectionCR + insideCR + outsideCR;
        const totalDR = customerWithdrawDR + insideDR + outsideDR;
        const netMovement = totalCR - totalDR;
        const closingBalance = openingBalance + netMovement;
        runningBalance = closingBalance;

        const calIdx = (startCal - 1 + m) % 12;
        const monthShort = CAL_MONTHS_SHORT[calIdx];
        const financialMonth = (config.months && config.months[m] && config.months[m].name) || monthShort;
        const docId = `${targetVer}_${partner}_M${m}`;

        bulkOps.push({
          updateOne: {
            filter: { version: targetVer, partnerName: partner, monthIndex: m },
            update: {
              $set: {
                id: docId,
                version: targetVer,
                partnerName: partner,
                partnerLogin: partner,
                monthIndex: m,
                financialMonth,
                monthShort,
                openingBalance,
                customerCollectionCR,
                insideCR,
                outsideCR,
                totalCR,
                customerWithdrawDR,
                insideDR,
                outsideDR,
                totalDR,
                netMovement,
                closingBalance,
                lastUpdated: now
              }
            },
            upsert: true
          }
        });
      }
    });

    if (bulkOps.length > 0) {
      await PartnerMonthlySummary.bulkWrite(bulkOps);
    }
    invalidateSummaryCache(targetVer);
    return true;
  },

  async getPartnerMonthlySummaries(version = 'JV_1.0', partnerName = null, monthIndex = null, forceFresh = false) {
    const targetVer = (!version || version === 'Overall') ? 'JV_1.0' : version;
    const cacheKey = `PMS_${targetVer}_${partnerName || 'ALL'}_${monthIndex !== null && monthIndex !== undefined ? monthIndex : 'ALL'}`;

    if (!forceFresh) {
      const cached = getCache(cacheKey);
      if (cached) return cached;
    } else {
      await this.syncPartnerMonthlySummaries(targetVer);
    }

    const query = { version: targetVer };
    if (partnerName && partnerName !== 'All') query.partnerName = partnerName;
    if (monthIndex !== null && monthIndex !== undefined && !isNaN(parseInt(monthIndex))) {
      query.monthIndex = parseInt(monthIndex);
    }

    let docs = await PartnerMonthlySummary.find(query).sort({ partnerName: 1, monthIndex: 1 }).lean();
    if (docs.length === 0) {
      await this.syncPartnerMonthlySummaries(targetVer);
      docs = await PartnerMonthlySummary.find(query).sort({ partnerName: 1, monthIndex: 1 }).lean();
    }

    setCache(cacheKey, docs);
    return docs;
  },

  // Compute sequential carry-forward balances across months 0 to targetMonthIndex
  async getAccountsSummary(version = 'JV_1.0', targetMonthIndex = 0, preloadedCustomers = null, preloadedAcc = null, forceFresh = false) {
    const targetMIdx = parseInt(targetMonthIndex);
    const cacheKey = `ACC_SUM_${version}_${targetMIdx}`;
    if (!forceFresh && !preloadedCustomers && !preloadedAcc) {
      const cached = getCache(cacheKey);
      if (cached) return cached;
    }

    const config = CHIT_CONFIGS[version] || CHIT_CONFIGS['JV_1.0'] || CHIT_CONFIGS['JV_3.0'] || {};
    const customers = preloadedCustomers || await this.getCustomers(version);
    const acc = preloadedAcc || await this.getAccountsData();

    // Track running balances across months
    let runningBalances = {};
    CORE_REFERRALS.forEach(r => {
      runningBalances[r] = 0; // Starts at 0 for Month 0
    });

    let monthlyComputedStats = [];
    const maxMonths = (config.months || []).length || 12;
    const safeTargetMIdx = Math.min(targetMIdx, maxMonths - 1);

    // Calculate month by month up to targetMonthIndex
    for (let m = 0; m <= safeTargetMIdx; m++) {
      let partnerStats = {};
      CORE_REFERRALS.forEach(r => {
        partnerStats[r] = {
          referral: r,
          openingBalance: runningBalances[r], // Carried forward from previous month
          collectionsCR: 0,
          transfersIn: 0,
          transfersOut: 0,
          outsideCR: 0,
          outsideDR: 0,
          disbursalsDR: 0,
          netCurrent: 0,
          closingBalance: 0
        };
      });

      let mCollectionsCR = 0;
      customers.forEach(c => {
        const scheme = (config.schemes && config.schemes[c.schemeType]) || (config.schemes && Object.values(config.schemes)[0]) || { basePayable: 1000 };
        (c.payments || []).forEach((payItem, payIdx) => {
          if (payItem && payItem.isPaid) {
            const colMonthIdx = payItem.paidDate ? getSchemeMonthFromDate(payItem.paidDate, version) : payIdx;
            const targetColIdx = (colMonthIdx !== null && colMonthIdx !== undefined) ? colMonthIdx : payIdx;

            if (targetColIdx === m) {
              const payable = (scheme.monthlyPayable && scheme.monthlyPayable[payIdx]) || scheme.basePayable || 1000;
              mCollectionsCR += payable;
              if (partnerStats[c.referral]) {
                partnerStats[c.referral].collectionsCR += payable;
              }
            }
          }
        });
      });

      const rawTransfers = (acc.transfers || []).filter(t => t.version === version && t.monthIndex === m);
      let mOutsideCR = 0;
      let mOutsideDR = 0;

      const mTransfers = rawTransfers.map(t => {
        const isFromOutside = t.fromReferral === 'Others';
        const isToOutside = t.toReferral === 'Others';
        const isOutside = isFromOutside || isToOutside;
        const outsidePersonName = t.otherPartyName || (isToOutside ? t.otherRecipientName : t.otherSenderName) || (isOutside ? 'External Party' : null);

        if (isFromOutside) {
          mOutsideCR += t.amount;
          if (partnerStats[t.toReferral]) {
            partnerStats[t.toReferral].transfersIn += t.amount;
            partnerStats[t.toReferral].outsideCR += t.amount;
          }
        } else if (isToOutside) {
          mOutsideDR += t.amount;
          if (partnerStats[t.fromReferral]) {
            partnerStats[t.fromReferral].transfersOut += t.amount;
            partnerStats[t.fromReferral].outsideDR += t.amount;
          }
        } else {
          if (partnerStats[t.fromReferral]) {
            partnerStats[t.fromReferral].transfersOut += t.amount;
          }
          if (partnerStats[t.toReferral]) {
            partnerStats[t.toReferral].transfersIn += t.amount;
          }
        }

        return {
          ...t,
          isOutside,
          outsidePersonName
        };
      });

      const mDisbursals = (acc.disbursals || []).filter(d => d.version === version && d.monthIndex === m);
      let mDisbursalsDR = 0;
      mDisbursals.forEach(d => {
        mDisbursalsDR += d.amount;
        if (partnerStats[d.disbursedBy]) {
          partnerStats[d.disbursedBy].disbursalsDR += d.amount;
        }
      });

      CORE_REFERRALS.forEach(r => {
        const p = partnerStats[r];
        p.netCurrent = (p.collectionsCR + p.transfersIn) - (p.disbursalsDR + p.transfersOut);
        p.closingBalance = p.openingBalance + p.netCurrent;
        runningBalances[r] = p.closingBalance;
      });

      const totalMonthCR = mCollectionsCR + mOutsideCR;
      const totalMonthDR = mDisbursalsDR + mOutsideDR;

      monthlyComputedStats.push({
        monthIndex: m,
        collectionsCR: mCollectionsCR,
        outsideCR: mOutsideCR,
        totalMonthCR,
        disbursalsDR: mDisbursalsDR,
        outsideDR: mOutsideDR,
        totalMonthDR,
        masterNetDifference: totalMonthCR - totalMonthDR,
        partnerStats,
        transfers: mTransfers,
        disbursals: mDisbursals
      });
    }

    const currentStats = monthlyComputedStats[safeTargetMIdx] || {
      collectionsCR: 0,
      outsideCR: 0,
      totalMonthCR: 0,
      disbursalsDR: 0,
      outsideDR: 0,
      totalMonthDR: 0,
      masterNetDifference: 0,
      partnerStats: {},
      transfers: [],
      disbursals: []
    };

    const currentPartners = Object.values(currentStats.partnerStats);
    const monthObj = (config.months && config.months[safeTargetMIdx]) || { name: `Month ${safeTargetMIdx+1}` };
    const outsideTransactions = (currentStats.transfers || []).filter(t => t.isOutside);
    const totalPartnerClosing = currentPartners.reduce((sum, p) => sum + (p.closingBalance || 0), 0);
    const isReconciled = Math.abs(totalPartnerClosing - currentStats.masterNetDifference) < 1;

    const result = {
      version,
      monthIndex: safeTargetMIdx,
      monthInfo: monthObj,
      collectionsCR: currentStats.collectionsCR,
      outsideCR: currentStats.outsideCR,
      totalMonthCR: currentStats.totalMonthCR,
      disbursalsDR: currentStats.disbursalsDR,
      outsideDR: currentStats.outsideDR,
      totalMonthDR: currentStats.totalMonthDR,
      masterNetDifference: currentStats.masterNetDifference,
      isMasterTallied: isReconciled,
      isZeroNet: currentStats.masterNetDifference === 0,
      partnerClosingSum: totalPartnerClosing,
      partnerBalances: currentPartners,
      transfers: currentStats.transfers,
      disbursals: currentStats.disbursals,
      outsideTransactions,
      outsideSummary: {
        totalOutsideCR: currentStats.outsideCR,
        totalOutsideDR: currentStats.outsideDR,
        count: outsideTransactions.length
      },
      monthlyComputedStats
    };

    if (!preloadedCustomers && !preloadedAcc) {
      setCache(cacheKey, result);
    }
    return result;
  },

  // Per-partner detailed breakdown across months and versions
  async getPartnerMonthlyBreakdown(partnerName = 'PLSSV', targetVersion = 'JV_1.0') {
    const config = CHIT_CONFIGS[targetVersion] || CHIT_CONFIGS['JV_1.0'] || {};
    const months = config.months || [];
    const lastIdx = Math.max(0, months.length - 1);
    const fullSummary = await this.getAccountsSummary(targetVersion, lastIdx);
    const monthlyStats = fullSummary.monthlyComputedStats || [];

    const monthlyList = months.map((mObj, idx) => {
      const mStat = monthlyStats[idx] || {};
      const pBal = (mStat.partnerStats && mStat.partnerStats[partnerName]) || {
        openingBalance: 0,
        collectionsCR: 0,
        transfersIn: 0,
        transfersOut: 0,
        outsideCR: 0,
        outsideDR: 0,
        disbursalsDR: 0,
        netCurrent: 0,
        closingBalance: 0
      };

      return {
        monthIndex: idx,
        monthName: mObj.name || `Month ${idx + 1}`,
        tamilName: mObj.tamilName || '',
        openingBalance: pBal.openingBalance,
        collectionsCR: pBal.collectionsCR,
        transfersIn: pBal.transfersIn,
        outsideCR: pBal.outsideCR,
        totalInflow: pBal.collectionsCR + pBal.transfersIn,
        disbursalsDR: pBal.disbursalsDR,
        transfersOut: pBal.transfersOut,
        outsideDR: pBal.outsideDR,
        totalOutflow: pBal.disbursalsDR + pBal.transfersOut,
        netCurrent: pBal.netCurrent,
        closingBalance: pBal.closingBalance
      };
    });

    const versionTotals = (await Promise.all(['JV_1.0', 'JV_2.0', 'JV_3.0'].map(async (v) => {
      const vConfig = CHIT_CONFIGS[v] || {};
      const lastMonthIdx = Math.max(0, (vConfig.months || []).length - 1);
      const vSummary = await this.getAccountsSummary(v, lastMonthIdx);
      const p = (vSummary.partnerBalances || []).find(x => x.referral === partnerName);
      if (p) {
        return {
          version: v,
          collectionsCR: p.collectionsCR,
          transfersIn: p.transfersIn,
          outsideCR: p.outsideCR,
          disbursalsDR: p.disbursalsDR,
          transfersOut: p.transfersOut,
          outsideDR: p.outsideDR,
          closingBalance: p.closingBalance
        };
      }
      return null;
    }))).filter(Boolean);

    return {
      partner: partnerName,
      version: targetVersion,
      monthlyBreakdown: monthlyList,
      versionBreakdown: versionTotals
    };
  },

  // Comprehensive Scheme Financial Report for Individual Partners & Master Overview
  async getSchemeFinancialReport(version = 'JV_1.0') {
    const config = CHIT_CONFIGS[version] || CHIT_CONFIGS['JV_1.0'] || {};
    const customers = await this.getCustomers(version);
    const acc = await this.getAccountsData();
    const transfers = (acc.transfers || []).filter(t => t.version === version);
    const disbursals = (acc.disbursals || []).filter(d => d.version === version);

    const CAL_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const startCal = config.startCalendarMonth || 10;
    const numMonths = (config.months || []).length || 12;

    // 1. Precalculate monthly customer collections per partner and overall
    const monthlyCollections = [];
    for (let m = 0; m < numMonths; m++) {
      let mTotal = 0;
      const byPartner = {};
      CORE_REFERRALS.forEach(r => byPartner[r] = 0);

      customers.forEach(c => {
        const scheme = (config.schemes && config.schemes[c.schemeType]) || (config.schemes && Object.values(config.schemes)[0]) || { basePayable: 1000 };
        (c.payments || []).forEach((payItem, payIdx) => {
          if (payItem && payItem.isPaid) {
            const colMonthIdx = payItem.paidDate ? getSchemeMonthFromDate(payItem.paidDate, version) : payIdx;
            const targetColIdx = (colMonthIdx !== null && colMonthIdx !== undefined) ? colMonthIdx : payIdx;
            if (targetColIdx === m) {
              const payable = (scheme.monthlyPayable && scheme.monthlyPayable[payIdx]) || scheme.basePayable || 1000;
              mTotal += payable;
              if (byPartner[c.referral] !== undefined) {
                byPartner[c.referral] += payable;
              }
            }
          }
        });
      });

      const calIdx = (startCal - 1 + m) % 12;
      const monthName = CAL_MONTHS_SHORT[calIdx];

      monthlyCollections.push({
        monthIndex: m,
        monthName,
        monthEn: (config.months && config.months[m] && config.months[m].name) || monthName,
        monthTa: (config.months && config.months[m] && config.months[m].tamilName) || '',
        totalCollection: mTotal,
        byPartner
      });
    }

    // 2. Partner-wise month-by-month financial ledger (with running balances)
    const partnerReports = {};
    CORE_REFERRALS.forEach(partner => {
      let runningBalance = 0;
      const partnerMonths = [];

      for (let m = 0; m < numMonths; m++) {
        const monthMeta = monthlyCollections[m];
        const openingBalance = runningBalance;

        // Customer collections for this partner
        const customerCollectionCR = monthMeta.byPartner[partner] || 0;

        // Customer withdrawals / auction disbursals paid out by this partner
        const customerWithdrawDR = disbursals
          .filter(d => d.monthIndex === m && d.disbursedBy === partner)
          .reduce((sum, d) => sum + (d.amount || 0), 0);

        // Inside CR: Received from other JV partners (not Others, not outside)
        const insideCR = transfers
          .filter(t => t.monthIndex === m && t.toReferral === partner && t.fromReferral !== 'Others' && !t.isOutside && CORE_REFERRALS.includes(t.fromReferral))
          .reduce((sum, t) => sum + (t.amount || 0), 0);

        // Inside DR: Sent to other JV partners (not Others, not outside)
        const insideDR = transfers
          .filter(t => t.monthIndex === m && t.fromReferral === partner && t.toReferral !== 'Others' && !t.isOutside && CORE_REFERRALS.includes(t.toReferral))
          .reduce((sum, t) => sum + (t.amount || 0), 0);

        // Outside CR: Received from sources outside JV partners (external receipts)
        const outsideCR = transfers
          .filter(t => t.monthIndex === m && t.toReferral === partner && (t.fromReferral === 'Others' || t.isOutside))
          .reduce((sum, t) => sum + (t.amount || 0), 0);

        // Outside DR: Sent to sources outside JV partners (external payouts)
        const outsideDR = transfers
          .filter(t => t.monthIndex === m && t.fromReferral === partner && (t.toReferral === 'Others' || t.isOutside))
          .reduce((sum, t) => sum + (t.amount || 0), 0);

        // Total CR & Total DR
        const totalCR = customerCollectionCR + insideCR + outsideCR;
        const totalDR = customerWithdrawDR + insideDR + outsideDR;
        const netMovement = totalCR - totalDR;

        // Closing Balance
        const closingBalance = openingBalance + netMovement;
        runningBalance = closingBalance;

        partnerMonths.push({
          monthIndex: m,
          monthName: monthMeta.monthName,
          openingBalance,
          customerCollectionCR,
          customerWithdrawDR,
          insideCR,
          insideDR,
          outsideCR,
          outsideDR,
          totalCR,
          totalDR,
          netMovement,
          closingBalance
        });
      }

      // Totals for this partner
      const totals = {
        openingBalance: partnerMonths.length > 0 ? partnerMonths[0].openingBalance : 0,
        customerCollectionCR: partnerMonths.reduce((s, x) => s + x.customerCollectionCR, 0),
        customerWithdrawDR: partnerMonths.reduce((s, x) => s + x.customerWithdrawDR, 0),
        insideCR: partnerMonths.reduce((s, x) => s + x.insideCR, 0),
        insideDR: partnerMonths.reduce((s, x) => s + x.insideDR, 0),
        outsideCR: partnerMonths.reduce((s, x) => s + x.outsideCR, 0),
        outsideDR: partnerMonths.reduce((s, x) => s + x.outsideDR, 0),
        totalCR: partnerMonths.reduce((s, x) => s + x.totalCR, 0),
        totalDR: partnerMonths.reduce((s, x) => s + x.totalDR, 0),
        netMovement: partnerMonths.reduce((s, x) => s + x.netMovement, 0),
        closingBalance: partnerMonths.length > 0 ? partnerMonths[partnerMonths.length - 1].closingBalance : 0
      };

      partnerReports[partner] = {
        partner,
        months: partnerMonths,
        totals
      };
    });

    // 3. Referral Breakdown (strictly chit customer collections)
    const referralBreakdown = monthlyCollections.map(m => ({
      monthIndex: m.monthIndex,
      monthName: m.monthName,
      totalCollection: m.totalCollection,
      byPartner: m.byPartner
    }));

    const referralTotals = {
      totalCollection: referralBreakdown.reduce((s, m) => s + m.totalCollection, 0),
      byPartner: {}
    };
    CORE_REFERRALS.forEach(r => {
      referralTotals.byPartner[r] = referralBreakdown.reduce((s, m) => s + (m.byPartner[r] || 0), 0);
    });

    // 4. Overall Scheme Consolidated Summary
    let overallRunningBalance = 0;
    const overallMonths = [];
    for (let m = 0; m < numMonths; m++) {
      const monthMeta = monthlyCollections[m];
      const openingBalance = overallRunningBalance;

      const customerCollectionCR = monthMeta.totalCollection;
      const customerWithdrawDR = disbursals
        .filter(d => d.monthIndex === m)
        .reduce((s, d) => s + (d.amount || 0), 0);

      const insideCR = transfers
        .filter(t => t.monthIndex === m && t.fromReferral !== 'Others' && t.toReferral !== 'Others' && !t.isOutside && CORE_REFERRALS.includes(t.fromReferral) && CORE_REFERRALS.includes(t.toReferral))
        .reduce((s, t) => s + (t.amount || 0), 0);
      const insideDR = insideCR;

      const outsideCR = transfers
        .filter(t => t.monthIndex === m && (t.fromReferral === 'Others' || t.isOutside) && CORE_REFERRALS.includes(t.toReferral))
        .reduce((s, t) => s + (t.amount || 0), 0);

      const outsideDR = transfers
        .filter(t => t.monthIndex === m && (t.toReferral === 'Others' || t.isOutside) && CORE_REFERRALS.includes(t.fromReferral))
        .reduce((s, t) => s + (t.amount || 0), 0);

      const totalCR = customerCollectionCR + outsideCR;
      const totalDR = customerWithdrawDR + outsideDR;
      const netMovement = totalCR - totalDR;
      const closingBalance = openingBalance + netMovement;
      overallRunningBalance = closingBalance;

      overallMonths.push({
        monthIndex: m,
        monthName: monthMeta.monthName,
        openingBalance,
        customerCollectionCR,
        customerWithdrawDR,
        insideCR,
        insideDR,
        outsideCR,
        outsideDR,
        totalCR,
        totalDR,
        netMovement,
        closingBalance
      });
    }

    const overallTotals = {
      openingBalance: 0,
      customerCollectionCR: overallMonths.reduce((s, x) => s + x.customerCollectionCR, 0),
      customerWithdrawDR: overallMonths.reduce((s, x) => s + x.customerWithdrawDR, 0),
      insideCR: overallMonths.reduce((s, x) => s + x.insideCR, 0),
      insideDR: overallMonths.reduce((s, x) => s + x.insideDR, 0),
      outsideCR: overallMonths.reduce((s, x) => s + x.outsideCR, 0),
      outsideDR: overallMonths.reduce((s, x) => s + x.outsideDR, 0),
      totalCR: overallMonths.reduce((s, x) => s + x.totalCR, 0),
      totalDR: overallMonths.reduce((s, x) => s + x.totalDR, 0),
      netMovement: overallMonths.reduce((s, x) => s + x.netMovement, 0),
      closingBalance: overallMonths.length > 0 ? overallMonths[overallMonths.length - 1].closingBalance : 0
    };

    let totalWithdrawals = 0;
    let referralWithdrawals = {};
    CORE_REFERRALS.forEach(r => referralWithdrawals[r] = 0);
    customers.forEach(c => {
      if (c.withdrawal && c.withdrawal.isWithdrawn) {
        totalWithdrawals += 1;
        if (referralWithdrawals[c.referral] !== undefined) {
          referralWithdrawals[c.referral] += 1;
        }
      }
    });

    return {
      version,
      totalCustomers: customers.length,
      totalWithdrawals,
      referralWithdrawals,
      partnerReports,
      referralBreakdown,
      referralTotals,
      overallReport: {
        months: overallMonths,
        totals: overallTotals
      }
    };
  },

  // Backup Log Deduplication Helpers
  async isBackupSent(monthKey) {
    try {
      const log = await BackupLog.findOne({ monthKey }).lean();
      return !!log;
    } catch (e) {
      return false;
    }
  },

  async recordBackupSent(monthKey, recipient = '', customerCount = 0) {
    try {
      const id = `BACKUP_${Date.now()}_${Math.floor(Math.random()*1000)}`;
      await BackupLog.updateOne(
        { monthKey },
        { $set: { id, monthKey, recipient, customerCount, sentAt: new Date().toISOString() } },
        { upsert: true }
      );
      return true;
    } catch (e) {
      console.error('Error recording backup sent log:', e);
      return false;
    }
  },

  // Master Accounts Summary: Consolidated across all partners & versions
  async getMasterAccountsSummary(version = 'Overall', targetMonthIndex = 0, forceFresh = false) {
    if (version && version !== 'Overall') {
      return await this.getAccountsSummary(version, targetMonthIndex, null, null, forceFresh);
    }

    const cacheKey = `MASTER_ACC_SUM_${targetMonthIndex}`;
    if (!forceFresh) {
      const cached = getCache(cacheKey);
      if (cached) return cached;
    }

    const versions = ['JV_1.0', 'JV_2.0', 'JV_3.0'];
    let combinedPartners = {};
    CORE_REFERRALS.forEach(r => {
      combinedPartners[r] = {
        referral: r,
        openingBalance: 0,
        collectionsCR: 0,
        transfersIn: 0,
        transfersOut: 0,
        outsideCR: 0,
        outsideDR: 0,
        disbursalsDR: 0,
        netCurrent: 0,
        closingBalance: 0
      };
    });

    let totalCollectionsCR = 0;
    let totalOutsideCR = 0;
    let totalDisbursalsDR = 0;
    let totalOutsideDR = 0;
    let allTransfers = [];
    let allDisbursals = [];

    const acc = await this.getAccountsData();
    const [cust1, cust2, cust3] = await Promise.all([
      this.getCustomers('JV_1.0', 'All'),
      this.getCustomers('JV_2.0', 'All'),
      this.getCustomers('JV_3.0', 'All')
    ]);
    const customersByVersion = { 'JV_1.0': cust1, 'JV_2.0': cust2, 'JV_3.0': cust3 };
    const summaries = await Promise.all(versions.map(v => this.getAccountsSummary(v, targetMonthIndex, customersByVersion[v], acc)));

    for (const summary of summaries) {
      totalCollectionsCR += summary.collectionsCR || 0;
      totalOutsideCR += summary.outsideCR || 0;
      totalDisbursalsDR += summary.disbursalsDR || 0;
      totalOutsideDR += summary.outsideDR || 0;
      allTransfers.push(...(summary.transfers || []));
      allDisbursals.push(...(summary.disbursals || []));

      (summary.partnerBalances || []).forEach(p => {
        if (combinedPartners[p.referral]) {
          combinedPartners[p.referral].openingBalance += p.openingBalance;
          combinedPartners[p.referral].collectionsCR += p.collectionsCR;
          combinedPartners[p.referral].transfersIn += p.transfersIn;
          combinedPartners[p.referral].transfersOut += p.transfersOut;
          combinedPartners[p.referral].outsideCR += p.outsideCR;
          combinedPartners[p.referral].outsideDR += p.outsideDR;
          combinedPartners[p.referral].disbursalsDR += p.disbursalsDR;
          combinedPartners[p.referral].netCurrent += p.netCurrent;
          combinedPartners[p.referral].closingBalance += p.closingBalance;
        }
      });
    }

    const totalMonthCR = totalCollectionsCR + totalOutsideCR;
    const totalMonthDR = totalDisbursalsDR + totalOutsideDR;
    const masterNetDifference = totalMonthCR - totalMonthDR;
    const partnerBalancesList = Object.values(combinedPartners);
    const totalPartnerClosing = partnerBalancesList.reduce((sum, p) => sum + (p.closingBalance || 0), 0);
    const isReconciled = Math.abs(totalPartnerClosing - masterNetDifference) < 1;
    const outsideTransactions = allTransfers.filter(t => t.isOutside);

    const masterResult = {
      version: 'Overall',
      monthIndex: parseInt(targetMonthIndex),
      monthInfo: { name: `Month ${parseInt(targetMonthIndex) + 1}` },
      collectionsCR: totalCollectionsCR,
      outsideCR: totalOutsideCR,
      totalMonthCR,
      disbursalsDR: totalDisbursalsDR,
      outsideDR: totalOutsideDR,
      totalMonthDR,
      masterNetDifference,
      isMasterTallied: isReconciled,
      isZeroNet: masterNetDifference === 0,
      partnerClosingSum: totalPartnerClosing,
      partnerBalances: partnerBalancesList,
      transfers: allTransfers,
      disbursals: allDisbursals,
      outsideTransactions,
      outsideSummary: {
        totalOutsideCR,
        totalOutsideDR,
        count: outsideTransactions.length
      }
    };
    setCache(cacheKey, masterResult);
    return masterResult;
  },

  // ==========================================
  // MASTER ADMIN SUPERVISORY ANALYTICS
  // ==========================================
  async getMasterPartnerAnalytics(referralName = 'PLSSV', targetVersion = null, targetMonthIndex = null, preloadedData = null) {
    const acc = (preloadedData && preloadedData.acc) || await this.getAccountsData();
    const isOverallPartner = referralName === 'Overall' || referralName === 'All';
    const versions = (targetVersion && targetVersion !== 'Overall') ? [targetVersion] : ['JV_1.0', 'JV_2.0', 'JV_3.0'];

    if (targetMonthIndex === null || targetMonthIndex === undefined || isNaN(parseInt(targetMonthIndex))) {
      const today = new Date();
      const calMonth = today.getMonth() + 1;
      targetMonthIndex = (calMonth - 10 + 12) % 12;
    } else {
      targetMonthIndex = parseInt(targetMonthIndex);
    }

    let overallCR = 0;
    let overallDR = 0;
    let currentMonthCR = 0;
    let currentMonthDR = 0;
    let previousMonthCarryForward = 0;
    let currentTransfersReceived = 0;
    let currentTransfersSent = 0;
    let currentSentTransfersList = [];
    let currentReceivedTransfersList = [];

    let versionBreakdown = {};
    let allPartnerCustomers = [];
    let pendingCustomers = [];
    let withdrawnCustomers = [];

    // Parallel fetch & calculate across versions
    const versionResults = await Promise.all(versions.map(async (ver) => {
      const config = CHIT_CONFIGS[ver] || {};
      const allCustomers = (preloadedData && preloadedData[ver] && preloadedData[ver].allCustomers)
        ? preloadedData[ver].allCustomers
        : await this.getCustomers(ver, 'All');
      const customers = isOverallPartner ? allCustomers : allCustomers.filter(c => c.referral === referralName);
      const accSummary = await this.getAccountsSummary(ver, targetMonthIndex, allCustomers, acc);

      let verSentTransfers = [];
      let verReceivedTransfers = [];
      let verMonthCR = 0;
      let verMonthDR = 0;
      let verCarryForward = 0;
      let verTransfersRecv = 0;
      let verTransfersSent = 0;

      if (isOverallPartner) {
        verMonthCR = accSummary.collectionsCR || 0;
        verMonthDR = accSummary.disbursalsDR || 0;
        verCarryForward = (accSummary.partnerBalances || []).reduce((sum, p) => sum + (p.openingBalance || 0), 0);
        (accSummary.transfers || []).forEach(t => {
          verSentTransfers.push(t);
          verReceivedTransfers.push(t);
        });
      } else {
        const pStat = (accSummary.partnerBalances || []).find(p => p.referral === referralName);
        if (pStat) {
          verMonthCR = pStat.collectionsCR || 0;
          verMonthDR = pStat.disbursalsDR || 0;
          verCarryForward = pStat.openingBalance || 0;
          verTransfersRecv = pStat.transfersIn || 0;
          verTransfersSent = pStat.transfersOut || 0;
        }
        (accSummary.transfers || []).forEach(t => {
          if (t.fromReferral === referralName) verSentTransfers.push(t);
          if (t.toReferral === referralName) verReceivedTransfers.push(t);
        });
      }

      let verCR = 0;
      let verDR = 0;
      let verPartnerCustomers = [];
      let verPendingCustomers = [];
      let verWithdrawnCustomers = [];

      customers.forEach(c => {
        const scheme = (config.schemes && config.schemes[c.schemeType]) || (config.schemes && Object.values(config.schemes)[0]) || { basePayable: parseInt(c.schemeType) || 1000 };
        let paidMonthsCount = 0;
        let unpaidMonthsList = [];

        (config.months || []).forEach((mObj, idx) => {
          const pay = c.payments && c.payments[idx];
          const payable = (scheme.monthlyPayable && scheme.monthlyPayable[idx]) || scheme.basePayable;
          if (pay && pay.isPaid) {
            verCR += payable;
            paidMonthsCount++;
          } else {
            unpaidMonthsList.push({ monthIndex: idx, monthName: mObj.name || `Month ${idx+1}`, payable });
          }
        });

        const custEntry = {
          ...c,
          version: ver,
          paidMonthsCount,
          totalMonths: (config.months || []).length,
          unpaidMonthsList
        };

        verPartnerCustomers.push(custEntry);

        if (unpaidMonthsList.length > 0) {
          const totalDue = unpaidMonthsList.reduce((sum, item) => sum + item.payable, 0);
          verPendingCustomers.push({
            ...custEntry,
            totalDue,
            unpaidCount: unpaidMonthsList.length
          });
        }

        if (c.withdrawal && c.withdrawal.isWithdrawn) {
          const wAmt = c.withdrawal.amount || (scheme.received ? scheme.received[0] : 0);
          verDR += wAmt;
          verWithdrawnCustomers.push({
            ...custEntry,
            withdrawnAmount: wAmt,
            withdrawnDate: c.withdrawal.withdrawDate,
            disbursedBy: c.withdrawal.disbursedBy
          });
        }
      });

      return {
        ver,
        customerCount: customers.length,
        verCR,
        verDR,
        verMonthCR,
        verMonthDR,
        verCarryForward,
        verTransfersRecv,
        verTransfersSent,
        verSentTransfers,
        verReceivedTransfers,
        verPartnerCustomers,
        verPendingCustomers,
        verWithdrawnCustomers
      };
    }));

    versionResults.forEach(vr => {
      overallCR += vr.verCR;
      overallDR += vr.verDR;
      currentMonthCR += vr.verMonthCR;
      currentMonthDR += vr.verMonthDR;
      previousMonthCarryForward += vr.verCarryForward;
      currentTransfersReceived += vr.verTransfersRecv;
      currentTransfersSent += vr.verTransfersSent;
      currentSentTransfersList.push(...vr.verSentTransfers);
      currentReceivedTransfersList.push(...vr.verReceivedTransfers);

      allPartnerCustomers.push(...vr.verPartnerCustomers);
      pendingCustomers.push(...vr.verPendingCustomers);
      withdrawnCustomers.push(...vr.verWithdrawnCustomers);

      versionBreakdown[vr.ver] = {
        version: vr.ver,
        customerCount: vr.customerCount,
        collectionsCR: vr.verCR,
        payoutsDR: vr.verDR,
        net: vr.verCR - vr.verDR
      };
    });

    const sentTransfers = isOverallPartner
      ? (acc.transfers || [])
      : (acc.transfers || []).filter(t => t.fromReferral === referralName);
    const receivedTransfers = isOverallPartner
      ? (acc.transfers || [])
      : (acc.transfers || []).filter(t => t.toReferral === referralName);
    const totalSent = isOverallPartner ? 0 : sentTransfers.reduce((sum, t) => sum + t.amount, 0);
    const totalReceived = isOverallPartner ? 0 : receivedTransfers.reduce((sum, t) => sum + t.amount, 0);

    return {
      partner: isOverallPartner ? 'Overall (All Partners)' : referralName,
      targetVersion: targetVersion || 'Overall',
      targetMonthIndex,
      currentMonthCR,
      currentMonthDR,
      previousMonthCarryForward,
      currentMonthTransfers: {
        sent: currentSentTransfersList,
        received: currentReceivedTransfersList,
        totalSent: isOverallPartner ? 0 : currentTransfersSent,
        totalReceived: isOverallPartner ? 0 : currentTransfersReceived
      },
      overallCR,
      overallDR,
      netCash: isOverallPartner ? (overallCR - overallDR) : (overallCR + totalReceived - overallDR - totalSent),
      versionBreakdown: Object.values(versionBreakdown),
      totalCustomers: allPartnerCustomers.length,
      customers: allPartnerCustomers,
      pendingCustomers,
      withdrawnCustomers,
      transfers: {
        sent: sentTransfers,
        received: receivedTransfers,
        totalSent,
        totalReceived
      }
    };
  },

  async getMasterConsolidatedSummary(targetVersion = null, targetMonthIndex = null) {
    if (targetMonthIndex === null || targetMonthIndex === undefined || isNaN(parseInt(targetMonthIndex))) {
      const today = new Date();
      const calMonth = today.getMonth() + 1;
      targetMonthIndex = (calMonth - 10 + 12) % 12;
    } else {
      targetMonthIndex = parseInt(targetMonthIndex);
    }

    const versions = (targetVersion && targetVersion !== 'Overall') ? [targetVersion] : ['JV_1.0', 'JV_2.0', 'JV_3.0'];

    // Preload acc and all customers in ONE parallel batch
    const [acc, ...customersByVersion] = await Promise.all([
      this.getAccountsData(),
      ...versions.map(ver => this.getCustomers(ver, 'All'))
    ]);

    const preloadedData = { acc };
    versions.forEach((ver, idx) => {
      preloadedData[ver] = {
        allCustomers: customersByVersion[idx]
      };
    });

    let partnerOverview = {};
    CORE_REFERRALS.forEach(r => {
      partnerOverview[r] = {
        referral: r,
        totalCustomers: 0,
        totalCR: 0,
        totalDR: 0,
        currentMonthCR: 0,
        currentMonthDR: 0,
        previousMonthCarryForward: 0,
        transfersIn: 0,
        transfersOut: 0,
        pendingCount: 0,
        withdrawnCount: 0
      };
    });

    let overallAllJVCR = 0;
    let overallAllJVDR = 0;
    let currentMonthAllJVCR = 0;
    let currentMonthAllJVDR = 0;
    let currentMonthCarryForward = 0;
    let totalAllCustomers = 0;
    let totalAllWithdrawn = 0;

    // Run all partner analytics in parallel using preloaded data
    const analyticsList = await Promise.all(
      CORE_REFERRALS.map(r => this.getMasterPartnerAnalytics(r, targetVersion, targetMonthIndex, preloadedData))
    );

    analyticsList.forEach((analytics, idx) => {
      const r = CORE_REFERRALS[idx];
      partnerOverview[r].totalCustomers = analytics.totalCustomers;
      partnerOverview[r].totalCR = analytics.overallCR;
      partnerOverview[r].totalDR = analytics.overallDR;
      partnerOverview[r].currentMonthCR = analytics.currentMonthCR || 0;
      partnerOverview[r].currentMonthDR = analytics.currentMonthDR || 0;
      partnerOverview[r].previousMonthCarryForward = analytics.previousMonthCarryForward || 0;
      partnerOverview[r].transfersIn = analytics.currentMonthTransfers?.totalReceived || 0;
      partnerOverview[r].transfersOut = analytics.currentMonthTransfers?.totalSent || 0;
      partnerOverview[r].pendingCount = analytics.pendingCustomers.length;
      partnerOverview[r].withdrawnCount = analytics.withdrawnCustomers.length;

      overallAllJVCR += analytics.overallCR;
      overallAllJVDR += analytics.overallDR;
      currentMonthAllJVCR += (analytics.currentMonthCR || 0);
      currentMonthAllJVDR += (analytics.currentMonthDR || 0);
      currentMonthCarryForward += (analytics.previousMonthCarryForward || 0);
      totalAllCustomers += analytics.totalCustomers;
      totalAllWithdrawn += analytics.withdrawnCustomers.length;
    });

    return {
      targetVersion: targetVersion || 'Overall',
      targetMonthIndex,
      currentMonthAllJVCR,
      currentMonthAllJVDR,
      currentMonthCarryForward,
      overallAllJVCR,
      overallAllJVDR,
      netAllJVBalance: overallAllJVCR - overallAllJVDR,
      totalAllCustomers,
      totalAllWithdrawn,
      partnerOverview: Object.values(partnerOverview)
    };
  },

  // ==========================================
  // PLSSV-ONLY PERSONAL MONTHLY BALANCE SHEET STATEMENT
  // ==========================================
  async getPLSSVMonthlyStatementData(monthIndex = 0) {
    const mIdx = Math.max(0, Math.min(11, parseInt(monthIndex || 0)));
    const cfg1 = CHIT_CONFIGS['JV_1.0'] || {};
    const cfg3 = CHIT_CONFIGS['JV_3.0'] || cfg1;
    const rawMonthName = (cfg1.months && cfg1.months[mIdx] && cfg1.months[mIdx].name) || `Month ${mIdx + 1}`;
    const cleanMonthName = rawMonthName.split('(')[0].trim();

    const [custs1, custs3, acc, personalEntries] = await Promise.all([
      this.getCustomers('JV_1.0', 'All'),
      this.getCustomers('JV_3.0', 'All'),
      this.getAccountsData(),
      this.getPersonalEntries('PLSSV', mIdx)
    ]);

    const plssvCusts1 = custs1.filter(c => c.referral === 'PLSSV');
    const plssvCusts3 = custs3.filter(c => c.referral === 'PLSSV');
    const hasSeparateJV3 = plssvCusts3.length > 0;

    const computeSchemesForList = (list, cfg, ver) => {
      const schemeKeys = ['1250', '2500', '5000'];
      const breakdown = {};
      schemeKeys.forEach(k => {
        const schCfg = (cfg.schemes && cfg.schemes[k]) || { basePayable: parseInt(k, 10) };
        const defaultRate = (schCfg.monthlyPayable && schCfg.monthlyPayable[mIdx]) || schCfg.basePayable || parseInt(k, 10);
        breakdown[k] = {
          scheme: k,
          customerCount: 0,
          monthlyPayable: defaultRate,
          amount: 0
        };
      });

      let total = 0;
      list.forEach(c => {
        const schKey = String(c.schemeType || '');
        const schCfg = (cfg.schemes && cfg.schemes[schKey]) || (cfg.schemes && Object.values(cfg.schemes)[0]) || { basePayable: parseInt(schKey, 10) || 1000 };
        (c.payments || []).forEach((payItem, payIdx) => {
          if (payItem && payItem.isPaid) {
            const colMonthIdx = payItem.paidDate ? getSchemeMonthFromDate(payItem.paidDate, ver) : payIdx;
            const targetColIdx = (colMonthIdx !== null && colMonthIdx !== undefined) ? colMonthIdx : payIdx;
            if (targetColIdx === mIdx) {
              const amt = (schCfg.monthlyPayable && schCfg.monthlyPayable[payIdx]) || schCfg.basePayable || parseInt(schKey, 10) || 1000;
              total += amt;
              if (breakdown[schKey]) {
                breakdown[schKey].customerCount += 1;
                breakdown[schKey].amount += amt;
                breakdown[schKey].monthlyPayable = amt;
              } else {
                breakdown[schKey] = {
                  scheme: schKey,
                  customerCount: 1,
                  monthlyPayable: amt,
                  amount: amt
                };
              }
            }
          }
        });
      });

      // Normalize effective monthly payable when customerCount > 0 so count * rate = amount cleanly
      Object.values(breakdown).forEach(b => {
        if (b.customerCount > 0 && b.customerCount * b.monthlyPayable !== b.amount) {
          b.monthlyPayable = Math.round((b.amount / b.customerCount) * 100) / 100;
        }
      });

      return { breakdown, total };
    };

    const jv1Stats = computeSchemesForList(plssvCusts1, cfg1, 'JV_1.0');
    const jv3Stats = computeSchemesForList(plssvCusts3, cfg3, 'JV_3.0');

    // Use JV_3.0 if JV_3.0 has customers; otherwise display active 1250/2500/5000 scheme breakdown from JV_1.0 without double-counting
    const schemeSectionStats = hasSeparateJV3 ? jv3Stats : jv1Stats;
    const totalJV3Collection = hasSeparateJV3 ? jv3Stats.total : jv1Stats.total;
    const jv1Collection = jv1Stats.total;

    const allTransfers = (acc.transfers || []).filter(t => t.monthIndex === mIdx);
    const allDisbursals = (acc.disbursals || []).filter(d => d.monthIndex === mIdx);

    // Other CR Entries: Inside CR + Outside CR + Personal Otherside Inward
    const otherCREntries = [];
    allTransfers.forEach(t => {
      if (t.toReferral === 'PLSSV') {
        const isOut = t.fromReferral === 'Others' || t.isOutside;
        const desc = isOut
          ? `Outside CR (${t.otherPartyName || t.otherSenderName || 'External'}${t.notes ? ' - ' + t.notes : ''})`
          : `Received from ${t.fromReferral}${t.notes ? ' (' + t.notes + ')' : ''}`;
        otherCREntries.push({
          description: desc,
          amount: t.amount || 0,
          source: isOut ? 'OUTSIDE_CR' : 'INSIDE_CR',
          date: t.date || ''
        });
      }
    });

    personalEntries.filter(e => e.type === 'OTHERSIDE_INWARD').forEach(e => {
      otherCREntries.push({
        description: e.reason || 'Otherside Inward',
        amount: e.amount || 0,
        source: 'PERSONAL_OTHERSIDE_INWARD',
        date: e.date || ''
      });
    });

    const otherCRTotal = otherCREntries.reduce((s, x) => s + (x.amount || 0), 0);
    // Prevent double-counting when active 1250/2500/5000 customers live in JV_1.0
    const totalCR = hasSeparateJV3
      ? (jv3Stats.total + jv1Collection + otherCRTotal)
      : (jv1Collection + otherCRTotal);

    // Withdrawals (Disbursals disbursed by PLSSV)
    const allCustMap = {};
    [...custs1, ...custs3].forEach(c => { allCustMap[c.id] = c; });

    const withdrawalEntries = [];
    allDisbursals.forEach(d => {
      if (d.disbursedBy === 'PLSSV') {
        const c = allCustMap[d.customerId];
        const schemeLabel = c ? `${c.schemeType} Scheme` : 'Chit Payout';
        const partnerTag = c ? c.referral : 'PLSSV';
        withdrawalEntries.push({
          description: `${partnerTag} / ${d.customerName || (c && c.name) || d.customerId} (${schemeLabel})`,
          amount: d.amount || 0,
          date: d.date || ''
        });
      }
    });
    const withdrawalsTotal = withdrawalEntries.reduce((s, x) => s + (x.amount || 0), 0);

    // Other DR Entries: Inside DR + Outside DR + Personal Expenses
    const otherDREntries = [];
    allTransfers.forEach(t => {
      if (t.fromReferral === 'PLSSV') {
        const isOut = t.toReferral === 'Others' || t.isOutside;
        const desc = isOut
          ? `Outside DR (${t.otherPartyName || t.otherRecipientName || 'External'}${t.notes ? ' - ' + t.notes : ''})`
          : `Sent to ${t.toReferral}${t.notes ? ' (' + t.notes + ')' : ''}`;
        otherDREntries.push({
          description: desc,
          amount: t.amount || 0,
          source: isOut ? 'OUTSIDE_DR' : 'INSIDE_DR',
          date: t.date || ''
        });
      }
    });

    personalEntries.filter(e => e.type === 'EXPENSE').forEach(e => {
      otherDREntries.push({
        description: e.reason || 'Personal Expense',
        amount: e.amount || 0,
        source: 'PERSONAL_EXPENSE',
        date: e.date || ''
      });
    });

    const otherDRTotal = otherDREntries.reduce((s, x) => s + (x.amount || 0), 0);
    const totalDR = withdrawalsTotal + otherDRTotal;

    // Opening balance / previous month carry-forward from PartnerMonthlySummary
    const summaries = await this.getPartnerMonthlySummaries('JV_1.0', 'PLSSV', mIdx, true);
    const prevSummary = summaries[0] || { openingBalance: 0 };
    const previousClosingBalance = prevSummary.openingBalance || 0;
    const personalOthersidePrev = 0; // Keep chit carry forward authoritative; track month net cleanly
    const currentMonthNet = totalCR - totalDR;
    const carriedClosingBalance = previousClosingBalance + currentMonthNet;

    const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
    const lines = [];
    lines.push(`${cleanMonthName} Month - PLSSV`);
    lines.push('');
    lines.push('CREDIT');
    lines.push('');
    lines.push(hasSeparateJV3 ? 'JV_3.0' : 'JV_3.0 (Active Schemes)');
    ['1250', '2500', '5000'].forEach(k => {
      const s = schemeSectionStats.breakdown[k] || { customerCount: 0, monthlyPayable: parseInt(k, 10), amount: 0 };
      lines.push(`${k} Scheme: ${s.customerCount} × ${fmt(s.monthlyPayable)} = ${fmt(s.amount)}`);
    });
    lines.push('');
    lines.push(`Total JV_3.0 Collection: ${fmt(totalJV3Collection)}`);
    lines.push('');
    lines.push('Overall CR');
    lines.push(`JV_1.0: ${fmt(jv1Collection)}`);
    lines.push('Other CR Entries:');
    if (otherCREntries.length === 0) {
      lines.push('None: 0');
    } else {
      otherCREntries.forEach(item => {
        lines.push(`${item.description}: ${fmt(item.amount)}`);
      });
    }
    lines.push('');
    lines.push(`Total CR: ${fmt(totalCR)}`);
    lines.push('');
    lines.push('DEBIT');
    lines.push('');
    lines.push('Withdrawals:');
    if (withdrawalEntries.length === 0) {
      lines.push('None: 0');
    } else {
      withdrawalEntries.forEach(w => {
        lines.push(`${w.description}: ${fmt(w.amount)}`);
      });
    }
    lines.push('');
    lines.push('Other DR Entries:');
    if (otherDREntries.length === 0) {
      lines.push('None: 0');
    } else {
      otherDREntries.forEach(d => {
        lines.push(`${d.description}: ${fmt(d.amount)}`);
      });
    }
    lines.push('');
    lines.push(`Total DR: ${fmt(totalDR)}`);
    lines.push('');
    lines.push('FINAL BALANCE');
    lines.push('');
    lines.push(`CR: ${fmt(totalCR)}`);
    lines.push(`DR: ${fmt(totalDR)}`);
    lines.push(`Closing Balance: ${fmt(currentMonthNet)}`);
    if (previousClosingBalance !== 0) {
      lines.push('');
      lines.push(`Previous Month Carry Forward: ${fmt(previousClosingBalance)}`);
      lines.push(`${cleanMonthName} Closing Balance: ${fmt(carriedClosingBalance)}`);
    } else {
      lines.push('');
      lines.push(`${cleanMonthName} Closing Balance: ${fmt(carriedClosingBalance)}`);
    }
    lines.push('');
    lines.push('Thank You 🙏');

    return {
      monthIndex: mIdx,
      monthName: cleanMonthName,
      fullMonthLabel: rawMonthName,
      hasSeparateJV3,
      schemes: ['1250', '2500', '5000'].map(k => schemeSectionStats.breakdown[k]),
      totalJV3Collection,
      jv1Collection,
      otherCREntries,
      otherCRTotal,
      totalCR,
      withdrawalEntries,
      withdrawalsTotal,
      otherDREntries,
      otherDRTotal,
      totalDR,
      previousClosingBalance,
      currentMonthNet,
      closingBalance: carriedClosingBalance,
      statementText: lines.join('\n')
    };
  },

  // ==========================================
  // MONTHLY EMAIL PDF DATA BUILDER (PAGE 1 & PAGE 2)
  // ==========================================
  async getPartnerEmailMonthlyData(personKey, monthIndex = 0) {
    const mIdx = Math.max(0, Math.min(11, parseInt(monthIndex || 0)));
    const isCorePartner = CORE_REFERRALS.includes(personKey);
    const cfg1 = CHIT_CONFIGS['JV_1.0'] || {};
    const cfg3 = CHIT_CONFIGS['JV_3.0'] || cfg1;
    const rawMonthName = (cfg1.months && cfg1.months[mIdx] && cfg1.months[mIdx].name) || `Month ${mIdx + 1}`;
    const cleanMonthName = rawMonthName.split('(')[0].trim();

    const [custs1, custs2, custs3, acc] = await Promise.all([
      this.getCustomers('JV_1.0', 'All'),
      this.getCustomers('JV_2.0', 'All'),
      this.getCustomers('JV_3.0', 'All'),
      this.getAccountsData()
    ]);

    const filterFn = (c) => isCorePartner
      ? c.referral === personKey
      : (c.name === personKey || (c.name && c.name.toLowerCase().includes(personKey.toLowerCase())) || c.shortCustomerId === personKey || c.mainCustomerId === personKey);

    const pCusts1 = custs1.filter(filterFn);
    const pCusts2 = custs2.filter(filterFn);
    const pCusts3 = custs3.filter(filterFn);
    const hasSeparateJV3 = pCusts3.length > 0;

    let scheme1250CR = 0;
    let scheme2500CR = 0;
    let scheme5000CR = 0;
    let jv1CR = 0;
    let jv2CR = 0;
    let jv3CR = 0;
    const crTransactions = [];

    const processCustomerList = (list, ver, cfg) => {
      list.forEach(c => {
        const schKey = String(c.schemeType || '');
        const schCfg = (cfg.schemes && cfg.schemes[schKey]) || (cfg.schemes && Object.values(cfg.schemes)[0]) || { basePayable: parseInt(schKey, 10) || 1000 };
        (c.payments || []).forEach((payItem, payIdx) => {
          if (payItem && payItem.isPaid) {
            const colMonthIdx = payItem.paidDate ? getSchemeMonthFromDate(payItem.paidDate, ver) : payIdx;
            const targetColIdx = (colMonthIdx !== null && colMonthIdx !== undefined) ? colMonthIdx : payIdx;
            if (targetColIdx === mIdx) {
              const amt = (schCfg.monthlyPayable && schCfg.monthlyPayable[payIdx]) || schCfg.basePayable || parseInt(schKey, 10) || 1000;
              if (ver === 'JV_1.0') jv1CR += amt;
              else if (ver === 'JV_2.0') jv2CR += amt;
              else if (ver === 'JV_3.0') jv3CR += amt;

              // Populate 1250/2500/5000 scheme totals without double-counting
              if (ver === 'JV_3.0' || !hasSeparateJV3) {
                if (schKey === '1250') scheme1250CR += amt;
                else if (schKey === '2500') scheme2500CR += amt;
                else if (schKey === '5000') scheme5000CR += amt;
              }

              crTransactions.push({
                date: payItem.paidDate || '-',
                customerName: c.name || '-',
                scheme: `Rs. ${schKey}`,
                description: `${ver.replace('_', ' ')} Installment (M${payIdx + 1})`,
                amount: amt
              });
            }
          }
        });
      });
    };

    processCustomerList(pCusts1, 'JV_1.0', cfg1);
    processCustomerList(pCusts2, 'JV_2.0', CHIT_CONFIGS['JV_2.0'] || cfg1);
    processCustomerList(pCusts3, 'JV_3.0', cfg3);

    let otherCR = 0;
    let totalDR = 0;
    let openingBalance = 0;
    let closingBalance = 0;

    if (isCorePartner) {
      const transfers = (acc.transfers || []).filter(t => t.monthIndex === mIdx);
      transfers.forEach(t => {
        if (t.toReferral === personKey) {
          const isOut = t.fromReferral === 'Others' || t.isOutside;
          const amt = t.amount || 0;
          otherCR += amt;
          crTransactions.push({
            date: t.date || '-',
            customerName: isOut ? (t.otherPartyName || t.otherSenderName || 'Outside Party') : t.fromReferral,
            scheme: isOut ? 'Outside CR' : 'Inside CR',
            description: t.notes || (isOut ? 'Outside Inward Receipt' : `Inter-partner transfer from ${t.fromReferral}`),
            amount: amt
          });
        }
      });

      const summaries = await this.getPartnerMonthlySummaries('JV_1.0', personKey, mIdx, true);
      const s = summaries[0];
      if (s) {
        openingBalance = s.openingBalance || 0;
        totalDR = s.totalDR || 0;
        closingBalance = s.closingBalance || 0;
      }
    } else {
      // Customer-scoped DR
      [...pCusts1, ...pCusts2, ...pCusts3].forEach(c => {
        if (c.withdrawal && c.withdrawal.isWithdrawn) {
          const wMIdx = c.withdrawal.withdrawDate ? getSchemeMonthFromDate(c.withdrawal.withdrawDate, c.version || 'JV_1.0') : 0;
          if (wMIdx === mIdx) {
            totalDR += (c.withdrawal.amount || 0);
          }
        }
      });
      closingBalance = jv1CR + jv2CR + jv3CR + otherCR - totalDR;
    }

    const totalCR = jv1CR + jv2CR + jv3CR + otherCR;
    if (isCorePartner && openingBalance === 0 && closingBalance === 0 && (totalCR !== 0 || totalDR !== 0)) {
      closingBalance = totalCR - totalDR;
    }

    crTransactions.sort((a, b) => String(a.date).localeCompare(String(b.date)));

    return {
      personKey,
      monthIndex: mIdx,
      monthName: cleanMonthName,
      fullMonthLabel: rawMonthName,
      scheme1250CR,
      scheme2500CR,
      scheme5000CR,
      jv1CR,
      otherCR,
      totalCR,
      totalDR,
      openingBalance,
      closingBalance,
      accountCount: pCusts1.length + pCusts2.length + pCusts3.length,
      crTransactions
    };
  },

  // ==========================================
  // COMPLETE FRESH DATA FOR REDESIGNED 2-PAGE BALANCE SHEET PDFs
  // (Admin Overall & Individual Partner)
  // ==========================================
  async getBalanceSheetPDFData(version = 'Overall', monthIndex = 0, partnerName = null) {
    const mIdx = Math.max(0, Math.min(11, parseInt(monthIndex || 0)));
    const isPartnerScoped = Boolean(partnerName && partnerName !== 'All' && partnerName !== 'Overall');
    const targetVersions = (!version || version === 'Overall') ? ['JV_1.0', 'JV_2.0', 'JV_3.0'] : [version];

    // Month & Year label based on October 2026 - September 2027 cycle (or version config)
    const cfg1 = CHIT_CONFIGS['JV_1.0'] || {};
    const mObj = (cfg1.months && cfg1.months[mIdx]) || { name: `Month ${mIdx + 1}` };
    const cleanMonthName = String(mObj.name || `Month ${mIdx + 1}`).split('(')[0].trim();
    const calMonth = ((10 - 1 + mIdx) % 12) + 1; // M0=10 (Oct), M2=12 (Dec), M3=1 (Jan)
    const calYear = calMonth >= 10 ? 2026 : 2027;
    const monthYear = `${cleanMonthName} ${calYear}`;

    // Fetch fresh authoritative records directly from MongoDB
    const [acc, ...custLists] = await Promise.all([
      this.getAccountsData(),
      ...targetVersions.map(v => this.getCustomers(v, 'All'))
    ]);

    const customersByVer = {};
    targetVersions.forEach((v, idx) => {
      customersByVer[v] = custLists[idx] || [];
    });

    // Compute fresh month-by-month ledger up to mIdx for accuracy
    const partnerAgg = {};
    CORE_REFERRALS.forEach(r => {
      partnerAgg[r] = {
        referral: r,
        openingBalance: 0,
        customerCollectionCR: 0,
        customerWithdrawDR: 0,
        insideCR: 0,
        insideDR: 0,
        outsideCR: 0,
        outsideDR: 0,
        totalCR: 0,
        totalDR: 0,
        pendingCollection: 0,
        paidCount: 0,
        pendingCount: 0,
        totalCustomers: 0,
        closingBalance: 0
      };
    });

    for (const ver of targetVersions) {
      const vCustomers = customersByVer[ver] || [];
      const vSummary = await this.getAccountsSummary(ver, mIdx, vCustomers, acc, true);
      (vSummary.partnerBalances || []).forEach(pb => {
        const p = partnerAgg[pb.referral];
        if (!p) return;
        const outCR = pb.outsideCR || 0;
        const outDR = pb.outsideDR || 0;
        const inCR = (pb.transfersIn || 0) - outCR;
        const inDR = (pb.transfersOut || 0) - outDR;

        p.openingBalance += (pb.openingBalance || 0);
        p.customerCollectionCR += (pb.collectionsCR || 0);
        p.customerWithdrawDR += (pb.disbursalsDR || 0);
        p.insideCR += inCR;
        p.insideDR += inDR;
        p.outsideCR += outCR;
        p.outsideDR += outDR;
        p.totalCR += (pb.collectionsCR || 0) + inCR + outCR;
        p.totalDR += (pb.disbursalsDR || 0) + inDR + outDR;
        p.closingBalance += (pb.closingBalance || 0);
      });
    }

    // Build complete Page 2 Transactions + Pending Collection figures
    const transactions = [];
    const customerMap = {};
    targetVersions.forEach(ver => {
      (customersByVer[ver] || []).forEach(c => {
        customerMap[c.id] = c;
      });
    });

    targetVersions.forEach(ver => {
      const cfg = CHIT_CONFIGS[ver] || cfg1;
      const list = customersByVer[ver] || [];
      list.forEach(c => {
        if (isPartnerScoped && c.referral !== partnerName) return;

        const scheme = (cfg.schemes && cfg.schemes[c.schemeType]) || (cfg.schemes && Object.values(cfg.schemes)[0]) || { basePayable: parseInt(c.schemeType, 10) || 1000 };
        const monthPayable = (scheme.monthlyPayable && scheme.monthlyPayable[mIdx]) || scheme.basePayable || parseInt(c.schemeType, 10) || 1000;

        let paidForMonth = 0;
        (c.payments || []).forEach((payItem, payIdx) => {
          if (payItem && payItem.isPaid) {
            const colMonthIdx = payItem.paidDate ? getSchemeMonthFromDate(payItem.paidDate, ver) : payIdx;
            const targetColIdx = (colMonthIdx !== null && colMonthIdx !== undefined) ? colMonthIdx : payIdx;
            if (targetColIdx === mIdx) {
              const itemPayable = (scheme.monthlyPayable && scheme.monthlyPayable[payIdx]) || scheme.basePayable || monthPayable;
              paidForMonth += itemPayable;

              transactions.push({
                date: payItem.paidDate || '-',
                customerName: c.name || '-',
                customerId: c.shortCustomerId || c.mainCustomerId || c.id || '-',
                partner: c.referral || '-',
                scheme: `₹${c.schemeType || '-'}`,
                description: `Installment Payment (Month ${payIdx + 1})`,
                crAmount: itemPayable,
                drAmount: 0,
                txType: 'COLLECTION'
              });
            }
          }
        });

        const pendingAmt = Math.max(0, monthPayable - paidForMonth);
        const pAgg = partnerAgg[c.referral];
        if (pAgg) {
          pAgg.totalCustomers += 1;
          pAgg.pendingCollection += pendingAmt;
          if (pendingAmt === 0) pAgg.paidCount += 1;
          else pAgg.pendingCount += 1;
        }
      });
    });

    // Auction Payouts / Withdrawals (Disbursals DR)
    (acc.disbursals || []).forEach(d => {
      if (!targetVersions.includes(d.version) || d.monthIndex !== mIdx) return;
      if (isPartnerScoped && d.disbursedBy !== partnerName) return;
      const c = customerMap[d.customerId];
      transactions.push({
        date: d.date || '-',
        customerName: d.customerName || (c && c.name) || '-',
        customerId: (c && (c.shortCustomerId || c.mainCustomerId)) || d.customerId || '-',
        partner: d.disbursedBy || (c && c.referral) || '-',
        scheme: c ? `₹${c.schemeType}` : '-',
        description: `Auction Payout Disbursed${d.disbursedBy ? ' by ' + d.disbursedBy : ''}${d.notes ? ' (' + d.notes + ')' : ''}`,
        crAmount: 0,
        drAmount: d.amount || 0,
        txType: 'DISBURSAL'
      });
    });

    // Transfers (Inside CR/DR & Outside CR/DR)
    (acc.transfers || []).forEach(t => {
      if (!targetVersions.includes(t.version) || t.monthIndex !== mIdx) return;
      const isFromOutside = t.fromReferral === 'Others' || (t.isOutside && t.entryType === 'CR');
      const isToOutside = t.toReferral === 'Others' || (t.isOutside && t.entryType === 'DR');
      const amt = t.amount || 0;

      if (isPartnerScoped) {
        if (t.toReferral === partnerName) {
          const isOut = isFromOutside;
          transactions.push({
            date: t.date || '-',
            customerName: isOut ? (t.otherPartyName || t.otherSenderName || 'Outside Party') : `${t.fromReferral} (Partner)`,
            customerId: t.id || '-',
            partner: partnerName,
            scheme: isOut ? 'Outside CR' : 'Inside CR',
            description: isOut
              ? `Outside Cash Received${t.notes ? ' — ' + t.notes : ''}`
              : `Received from ${t.fromReferral}${t.notes ? ' — ' + t.notes : ''}`,
            crAmount: amt,
            drAmount: 0,
            txType: isOut ? 'OUTSIDE_CR' : 'INSIDE_CR'
          });
        }
        if (t.fromReferral === partnerName) {
          const isOut = isToOutside;
          transactions.push({
            date: t.date || '-',
            customerName: isOut ? (t.otherPartyName || t.otherRecipientName || 'Outside Party') : `${t.toReferral} (Partner)`,
            customerId: t.id || '-',
            partner: partnerName,
            scheme: isOut ? 'Outside DR' : 'Inside DR',
            description: isOut
              ? `Outside Cash Paid${t.notes ? ' — ' + t.notes : ''}`
              : `Sent to ${t.toReferral}${t.notes ? ' — ' + t.notes : ''}`,
            crAmount: 0,
            drAmount: amt,
            txType: isOut ? 'OUTSIDE_DR' : 'INSIDE_DR'
          });
        }
      } else {
        // Consolidated Master Admin PDF
        if (isFromOutside) {
          transactions.push({
            date: t.date || '-',
            customerName: t.otherPartyName || t.otherSenderName || 'Outside Party',
            customerId: t.id || '-',
            partner: t.toReferral,
            scheme: 'Outside CR',
            description: `Outside Cash Received by ${t.toReferral}${t.notes ? ' — ' + t.notes : ''}`,
            crAmount: amt,
            drAmount: 0,
            txType: 'OUTSIDE_CR'
          });
        } else if (isToOutside) {
          transactions.push({
            date: t.date || '-',
            customerName: t.otherPartyName || t.otherRecipientName || 'Outside Party',
            customerId: t.id || '-',
            partner: t.fromReferral,
            scheme: 'Outside DR',
            description: `Outside Cash Paid by ${t.fromReferral}${t.notes ? ' — ' + t.notes : ''}`,
            crAmount: 0,
            drAmount: amt,
            txType: 'OUTSIDE_DR'
          });
        } else {
          // Inter-partner transfer: Inside DR for sender & Inside CR for recipient (net 0 across overall scheme)
          transactions.push({
            date: t.date || '-',
            customerName: `${t.fromReferral} → ${t.toReferral}`,
            customerId: t.id || '-',
            partner: `${t.fromReferral}/${t.toReferral}`,
            scheme: 'Inside Transfer',
            description: `Partner Transfer (${t.fromReferral} to ${t.toReferral})${t.notes ? ' — ' + t.notes : ''}`,
            crAmount: amt,
            drAmount: amt,
            txType: 'INSIDE_TRANSFER'
          });
        }
      }
    });

    transactions.sort((a, b) => String(a.date).localeCompare(String(b.date)));

    const partnerSummaries = Object.values(partnerAgg);
    let summaryObj;
    if (isPartnerScoped) {
      const p = partnerAgg[partnerName] || {
        openingBalance: 0,
        customerCollectionCR: 0,
        customerWithdrawDR: 0,
        insideCR: 0,
        insideDR: 0,
        outsideCR: 0,
        outsideDR: 0,
        totalCR: 0,
        totalDR: 0,
        pendingCollection: 0,
        paidCount: 0,
        pendingCount: 0,
        totalCustomers: 0,
        closingBalance: 0
      };
      summaryObj = {
        openingBalance: p.openingBalance,
        totalCollectionCR: p.customerCollectionCR,
        totalWithdrawDR: p.customerWithdrawDR,
        insideCR: p.insideCR,
        insideDR: p.insideDR,
        outsideCR: p.outsideCR,
        outsideDR: p.outsideDR,
        totalCR: p.totalCR,
        totalDR: p.totalDR,
        closingBalance: p.closingBalance,
        pendingCollection: p.pendingCollection,
        paidCount: p.paidCount,
        pendingCount: p.pendingCount,
        totalCustomers: p.totalCustomers
      };
    } else {
      const openingBalance = partnerSummaries.reduce((s, p) => s + p.openingBalance, 0);
      const totalCollectionCR = partnerSummaries.reduce((s, p) => s + p.customerCollectionCR, 0);
      const totalWithdrawDR = partnerSummaries.reduce((s, p) => s + p.customerWithdrawDR, 0);
      const insideCR = partnerSummaries.reduce((s, p) => s + p.insideCR, 0);
      const insideDR = partnerSummaries.reduce((s, p) => s + p.insideDR, 0);
      const outsideCR = partnerSummaries.reduce((s, p) => s + p.outsideCR, 0);
      const outsideDR = partnerSummaries.reduce((s, p) => s + p.outsideDR, 0);
      const pendingCollection = partnerSummaries.reduce((s, p) => s + p.pendingCollection, 0);
      const paidCount = partnerSummaries.reduce((s, p) => s + p.paidCount, 0);
      const pendingCount = partnerSummaries.reduce((s, p) => s + p.pendingCount, 0);
      const totalCustomers = partnerSummaries.reduce((s, p) => s + p.totalCustomers, 0);
      const totalCR = totalCollectionCR + outsideCR;
      const totalDR = totalWithdrawDR + outsideDR;
      const closingBalance = openingBalance + totalCR - totalDR;

      summaryObj = {
        openingBalance,
        totalCollectionCR,
        totalWithdrawDR,
        insideCR,
        insideDR,
        outsideCR,
        outsideDR,
        totalCR,
        totalDR,
        closingBalance,
        pendingCollection,
        paidCount,
        pendingCount,
        totalCustomers
      };
    }

    const totalTxCR = transactions.reduce((s, t) => s + (t.crAmount || 0), 0);
    const totalTxDR = transactions.reduce((s, t) => s + (t.drAmount || 0), 0);

    return {
      version: version || 'Overall',
      monthIndex: mIdx,
      monthName: cleanMonthName,
      monthYear,
      partnerName: isPartnerScoped ? partnerName : 'All Partners (Overall Master)',
      isPartnerScoped,
      summary: summaryObj,
      partnerSummaries,
      transactions,
      totals: {
        totalTxCR,
        totalTxDR,
        openingBalance: summaryObj.openingBalance,
        closingBalance: summaryObj.closingBalance
      }
    };
  }
};

module.exports = DB;
