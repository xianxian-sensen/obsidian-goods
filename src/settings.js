'use strict';

const SETTINGS_FILTERS = Object.freeze(['全部', '使用中', '闲置', '已转卖', '已丢弃']);
const SETTINGS_SORTS = Object.freeze(['recent', 'price', 'daily']);
const SETTINGS_THEMES = Object.freeze(['auto', 'light', 'dark']);
const AMOUNT_UNITS = Object.freeze(['￥', '元', '$', '无符号']);
const SETTINGS_STATUSES = Object.freeze(['使用中', '闲置']);

const DEFAULT_SETTINGS = Object.freeze({
  skin: 'C',
  theme: 'auto',
  defaultFilter: '全部',
  defaultSort: 'recent',
  amountUnit: '￥',
  defaultStatus: '使用中',
});

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    skin: 'C',
    theme: SETTINGS_THEMES.includes(src.theme) ? src.theme : DEFAULT_SETTINGS.theme,
    defaultFilter: SETTINGS_FILTERS.includes(src.defaultFilter) ? src.defaultFilter : DEFAULT_SETTINGS.defaultFilter,
    defaultSort: SETTINGS_SORTS.includes(src.defaultSort) ? src.defaultSort : DEFAULT_SETTINGS.defaultSort,
    amountUnit: AMOUNT_UNITS.includes(src.amountUnit) ? src.amountUnit : DEFAULT_SETTINGS.amountUnit,
    defaultStatus: SETTINGS_STATUSES.includes(src.defaultStatus) ? src.defaultStatus : DEFAULT_SETTINGS.defaultStatus,
  };
}

function resolveTheme(setting, hostPrefersDark) {
  if (setting === 'light' || setting === 'dark') return setting;
  return hostPrefersDark ? 'dark' : 'light';
}

function formatAmountNumber(value, daily = false) {
  const n = Number(value);
  const v = Number.isFinite(n) ? Math.max(0, n) : 0;
  if (daily) {
    if (v >= 100) return Math.round(v).toLocaleString('en-US');
    return v.toFixed(2);
  }
  if (Number.isInteger(v)) return v.toLocaleString('en-US');
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function moneyParts(value, unit = '￥', options = {}) {
  const text = formatAmountNumber(value, !!options.daily);
  const u = AMOUNT_UNITS.includes(unit) ? unit : '￥';
  if (u === '￥') return { prefix: '¥', suffix: '', text };
  if (u === '$') return { prefix: '$', suffix: '', text };
  if (u === '元') return { prefix: '', suffix: '元', text };
  return { prefix: '', suffix: '', text };
}

function moneyText(value, unit = '￥', options = {}) {
  const p = moneyParts(value, unit, options);
  return p.prefix + p.text + p.suffix;
}

module.exports = {
  DEFAULT_SETTINGS,
  SETTINGS_FILTERS,
  SETTINGS_SORTS,
  SETTINGS_THEMES,
  SETTINGS_STATUSES,
  AMOUNT_UNITS,
  normalizeSettings,
  resolveTheme,
  moneyParts,
  moneyText,
};