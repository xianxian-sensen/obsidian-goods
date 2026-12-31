'use strict';

const STATUS_IN_USE = '使用中';
const STATUS_IDLE = '闲置';
const STATUS_SOLD = '已转卖';
const STATUS_DISCARDED = '已丢弃';

const STATUSES = Object.freeze([STATUS_IN_USE, STATUS_IDLE, STATUS_SOLD, STATUS_DISCARDED]);
const IN_STOCK_STATUSES = Object.freeze([STATUS_IN_USE, STATUS_IDLE]);
const EXITED_STATUSES = Object.freeze([STATUS_SOLD, STATUS_DISCARDED]);
const FILTERS = Object.freeze(['全部', '资产', ...STATUSES]);
const SORTS = Object.freeze(['recent', 'price', 'daily']);
const SORT_LABELS = Object.freeze({
  recent: '最近购入',
  price: '投入最高',
  daily: '日均最高',
});
const DEFAULT_STATUS = STATUS_IN_USE;
const DEFAULT_CATEGORY = '未分类';
const MAX_PRICE = 1000000000000;
const DAY_MS = 86400000;

const IN_STOCK_SET = new Set(IN_STOCK_STATUSES);
const EXITED_SET = new Set(EXITED_STATUSES);

function isInStock(status) {
  return IN_STOCK_SET.has(status);
}

function isExited(status) {
  return EXITED_SET.has(status);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDate(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatDateTime(date = new Date()) {
  return `${formatDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

// 解析 YYYY-MM-DD 为 UTC 零点，保证跨时区也不会把日历日算偏。
// 同一天的日期在排序/汇总/卡片里会被反复解析，这里做有界缓存避免重复跑正则和 Date。
const DATE_MS_CACHE = new Map();
function parseDateMs(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim();
  if (DATE_MS_CACHE.has(key)) return DATE_MS_CACHE.get(key);
  let result = null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      const ms = Date.UTC(y, mo - 1, d);
      const dt = new Date(ms);
      if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) result = ms;
    }
  }
  if (DATE_MS_CACHE.size > 4000) DATE_MS_CACHE.clear();
  DATE_MS_CACHE.set(key, result);
  return result;
}

function isValidDate(value) {
  return parseDateMs(value) !== null;
}

function validDateOrNull(value) {
  return isValidDate(value) ? String(value).trim() : null;
}

function toFiniteNumber(value, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.replace(/[,，¥￥$\s]/g, ''));
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function resolveToday(today) {
  if (today instanceof Date) return formatDate(today);
  if (typeof today === 'string' && isValidDate(today)) return today.trim();
  return formatDate(new Date());
}

function resolveNow(now) {
  if (now instanceof Date) return new Date(now.getTime());
  if (typeof now === 'number' || typeof now === 'string') {
    const d = new Date(now);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function calendarDaysBetween(fromDate, toDate) {
  const from = parseDateMs(fromDate);
  const to = parseDateMs(toDate);
  if (from === null || to === null) return 0;
  return Math.round((to - from) / DAY_MS);
}

function categoryLabel(item) {
  const c = item && typeof item.category === 'string' ? item.category.trim() : '';
  return c || DEFAULT_CATEGORY;
}

// 陪伴天数：购入日 →（出离日 | 今天），按日历日，最小 0。
function companionDays(item, today = formatDate()) {
  if (!item || !isValidDate(item.purchase_date)) return 0;
  const end = isExited(item.current_status)
    ? (validDateOrNull(item.exit_date) || resolveToday(today))
    : resolveToday(today);
  return Math.max(0, calendarDaysBetween(item.purchase_date, end));
}

// 单卡日均：原价（已转卖：原价 − 售价）/ 陪伴天数；天数 <= 0 时返回 0。
function dailyCost(item, today = formatDate()) {
  if (!item) return 0;
  const days = companionDays(item, today);
  if (days <= 0) return 0;
  let cost = Math.max(0, toFiniteNumber(item.purchase_price, 0));
  if (item.current_status === STATUS_SOLD) {
    const sold = Math.max(0, toFiniteNumber(item.sold_price, 0));
    if (sold > 0) cost = Math.max(0, cost - sold);
  }
  return cost / days;
}

function normalizeItem(raw = {}) {
  const status = STATUSES.includes(raw.current_status) ? raw.current_status : DEFAULT_STATUS;
  const exited = isExited(status);
  const price = clamp(toFiniteNumber(raw.purchase_price, 0), 0, MAX_PRICE);
  let soldPrice = null;
  if (status === STATUS_SOLD && raw.sold_price !== null && raw.sold_price !== undefined && raw.sold_price !== '') {
    soldPrice = clamp(toFiniteNumber(raw.sold_price, 0), 0, MAX_PRICE);
  }
  return {
    id: typeof raw.id === 'string' ? raw.id.trim() : '',
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    category: typeof raw.category === 'string' ? raw.category.trim() : '',
    icon: typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : null,
    purchase_price: price,
    purchase_date: validDateOrNull(raw.purchase_date) || '',
    current_status: status,
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    created_date: validDateOrNull(raw.created_date) || '',
    last_updated: typeof raw.last_updated === 'string' ? raw.last_updated.trim() : '',
    exit_date: exited ? validDateOrNull(raw.exit_date) : null,
    sold_price: soldPrice,
    status_at: typeof raw.status_at === 'string' ? raw.status_at.trim() : '',
  };
}

function makeId(now = Date.now(), random = Math.random) {
  const ms = now instanceof Date ? now.getTime() : Number(now);
  const ts = (Number.isFinite(ms) ? Math.floor(ms) : Date.now()) >>> 0;
  const r = clamp(toFiniteNumber(random(), 0), 0, 0.999999999);
  const tail = Math.floor(r * 46656).toString(36).padStart(3, '0');
  return `b-${ts.toString(36)}${tail}`;
}

function createItem(input = {}, options = {}) {
  const now = resolveNow(options.now);
  const today = options.today ? resolveToday(options.today) : formatDate(now);
  const nowText = formatDateTime(now);

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw new Error('名称不能为空');

  const price = toFiniteNumber(input.purchase_price, NaN);
  if (!Number.isFinite(price) || price < 0 || price > MAX_PRICE) {
    throw new Error('原价需为 0 到 1 万亿之间的数字');
  }

  const status = input.current_status || DEFAULT_STATUS;
  if (!STATUSES.includes(status)) throw new Error(`未知状态：${status}`);

  const purchaseDate = input.purchase_date ? String(input.purchase_date).trim() : today;
  if (!isValidDate(purchaseDate)) throw new Error('购入日期格式应为 YYYY-MM-DD');
  if (input.purchase_date && purchaseDate > today) throw new Error('购入日期不能晚于今天');

  const exited = isExited(status);
  let exitDate = null;
  if (exited) {
    exitDate = input.exit_date ? String(input.exit_date).trim() : today;
    if (!isValidDate(exitDate)) throw new Error('出离日期格式应为 YYYY-MM-DD');
    if (exitDate < purchaseDate) throw new Error('出离日期不能早于购入日期');
    if (exitDate > today) throw new Error('出离日期不能晚于今天');
  }

  let soldPrice = null;
  if (status === STATUS_SOLD && input.sold_price !== null && input.sold_price !== undefined && input.sold_price !== '') {
    soldPrice = toFiniteNumber(input.sold_price, NaN);
    if (!Number.isFinite(soldPrice) || soldPrice < 0 || soldPrice > MAX_PRICE) {
      throw new Error('转卖售价需为 0 到 1 万亿之间的数字');
    }
  }

  return {
    id: input.id ? String(input.id).trim() : makeId(now.getTime(), options.random || Math.random),
    name,
    category: typeof input.category === 'string' ? input.category.trim() : '',
    icon: typeof input.icon === 'string' && input.icon.trim() ? input.icon.trim() : null,
    purchase_price: price,
    purchase_date: purchaseDate,
    current_status: status,
    description: typeof input.description === 'string' ? input.description.trim() : '',
    created_date: today,
    last_updated: nowText,
    exit_date: exitDate,
    sold_price: soldPrice,
    status_at: nowText,
  };
}

// 四态流转：回到在库态清掉出离/售价；离场态记出离日（已离场再转态保留原出离日）；回到同态不变。
function transitionItem(item, targetStatus, options = {}) {
  if (!STATUSES.includes(targetStatus)) throw new Error(`未知状态：${targetStatus}`);
  const now = resolveNow(options.now);
  const today = options.today ? resolveToday(options.today) : formatDate(now);
  const nowText = formatDateTime(now);
  const next = normalizeItem(item);
  if (next.current_status === targetStatus) return next;

  next.current_status = targetStatus;
  next.status_at = nowText;
  next.last_updated = nowText;

  if (isExited(targetStatus)) {
    if (!next.exit_date) next.exit_date = today;
    if (targetStatus !== STATUS_SOLD) next.sold_price = null;
  } else {
    next.exit_date = null;
    next.sold_price = null;
  }
  return next;
}

function filterByStatus(items, filter = '全部') {
  const list = Array.isArray(items) ? items : [];
  if (!filter || filter === '全部') return list.slice();
  if (filter === '资产') return list.filter((it) => isInStock(it.current_status));
  if (!STATUSES.includes(filter)) return [];
  return list.filter((it) => it.current_status === filter);
}

function filterBySearch(items, query = '') {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list.slice();
  return list.filter((it) => {
    if (it.name && String(it.name).toLowerCase().includes(q)) return true;
    if (it.category && String(it.category).toLowerCase().includes(q)) return true;
    if (it.description && String(it.description).toLowerCase().includes(q)) return true;
    return false;
  });
}

function filterByYear(items, year) {
  const list = Array.isArray(items) ? items : [];
  if (year === null || year === undefined || year === '' || year === '全部年份' || year === '全部') {
    return list.slice();
  }
  const prefix = String(year).trim();
  return list.filter((it) => typeof it.purchase_date === 'string' && it.purchase_date.startsWith(prefix + '-'));
}

function availableYears(items) {
  const list = Array.isArray(items) ? items : [];
  const years = new Set();
  for (const it of list) {
    if (typeof it.purchase_date === 'string' && /^\d{4}-/.test(it.purchase_date)) {
      years.add(it.purchase_date.slice(0, 4));
    }
  }
  return Array.from(years).sort((a, b) => b.localeCompare(a));
}

function dateKey(value) {
  return isValidDate(value) ? value : '0000-00-00';
}

function compareText(a, b) {
  return String(a || '').localeCompare(String(b || ''));
}

function sortItems(items, sort = 'recent', today = formatDate()) {
  const list = Array.isArray(items) ? items.slice() : [];
  const tieByRecent = (a, b) => {
    const byPurchase = dateKey(b.purchase_date).localeCompare(dateKey(a.purchase_date));
    if (byPurchase !== 0) return byPurchase;
    const byCreated = dateKey(b.created_date).localeCompare(dateKey(a.created_date));
    if (byCreated !== 0) return byCreated;
    return compareText(a.id, b.id);
  };

  if (sort === 'price') {
    return list.sort((a, b) => {
      const d = toFiniteNumber(b.purchase_price, 0) - toFiniteNumber(a.purchase_price, 0);
      return d !== 0 ? d : tieByRecent(a, b);
    });
  }
  if (sort === 'daily') {
    return list.sort((a, b) => {
      const d = dailyCost(b, today) - dailyCost(a, today);
      if (d !== 0) return d;
      const byPrice = toFiniteNumber(b.purchase_price, 0) - toFiniteNumber(a.purchase_price, 0);
      return byPrice !== 0 ? byPrice : tieByRecent(a, b);
    });
  }
  return list.sort(tieByRecent);
}

function queryItems(items, options = {}) {
  const {
    filter = '全部',
    query = '',
    year = '全部年份',
    sort = 'recent',
    today = formatDate(),
  } = options;
  let out = filterByStatus(items, filter);
  out = filterBySearch(out, query);
  out = filterByYear(out, year);
  return sortItems(out, sort, today);
}

function computeSummary(items, today = formatDate()) {
  const list = Array.isArray(items) ? items : [];
  const inStock = list.filter((it) => isInStock(it.current_status));
  const exited = list.filter((it) => isExited(it.current_status));
  const sold = list.filter((it) => it.current_status === STATUS_SOLD);
  const discarded = list.filter((it) => it.current_status === STATUS_DISCARDED);

  const totalPurchase = list.reduce((sum, it) => sum + Math.max(0, toFiniteNumber(it.purchase_price, 0)), 0);
  const recovered = sold.reduce((sum, it) => sum + Math.max(0, toFiniteNumber(it.sold_price, 0)), 0);
  const inStockSum = inStock.reduce((sum, it) => sum + Math.max(0, toFiniteNumber(it.purchase_price, 0)), 0);
  const totalDays = list.reduce((sum, it) => sum + companionDays(it, today), 0);
  const netSpend = Math.max(0, totalPurchase - recovered);
  const daily = totalDays > 0 ? netSpend / totalDays : 0;

  return {
    totalCount: list.length,
    inStockCount: inStock.length,
    inStockSum,
    totalPurchase,
    totalDays,
    netSpend,
    dailyCost: daily,
    exitedCount: exited.length,
    soldCount: sold.length,
    discardedCount: discarded.length,
    recovered,
    counts: {
      '全部': list.length,
      '资产': inStock.length,
      [STATUS_IN_USE]: list.filter((it) => it.current_status === STATUS_IN_USE).length,
      [STATUS_IDLE]: list.filter((it) => it.current_status === STATUS_IDLE).length,
      [STATUS_SOLD]: sold.length,
      [STATUS_DISCARDED]: discarded.length,
    },
  };
}

module.exports = {
  STATUSES,
  IN_STOCK_STATUSES,
  EXITED_STATUSES,
  FILTERS,
  SORTS,
  SORT_LABELS,
  DEFAULT_STATUS,
  DEFAULT_CATEGORY,
  MAX_PRICE,
  isInStock,
  isExited,
  formatDate,
  formatDateTime,
  isValidDate,
  calendarDaysBetween,
  categoryLabel,
  companionDays,
  dailyCost,
  normalizeItem,
  makeId,
  createItem,
  transitionItem,
  filterByStatus,
  filterBySearch,
  filterByYear,
  availableYears,
  sortItems,
  queryItems,
  computeSummary,
};