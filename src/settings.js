'use strict';

const { PluginSettingTab, Setting } = require('obsidian');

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


class GuwuSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  async _commit() {
    await this.plugin.saveSettings();
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: '归物设置' });

    new Setting(containerEl).setName('外观').setHeading();

    new Setting(containerEl)
      .setName('皮肤')
      .setDesc('当前只有 C 半粗野大字报，其他皮肤保留扩展位。')
      .addDropdown((d) => d
        .addOption('C', 'C 半粗野')
        .setValue('C')
        .onChange(async () => {
          this.plugin.settings.skin = 'C';
          await this._commit();
        }));

    new Setting(containerEl)
      .setName('明暗')
      .setDesc('自动会跟随 Obsidian 的明暗切换。')
      .addDropdown((d) => d
        .addOption('auto', '自动')
        .addOption('light', '亮')
        .addOption('dark', '暗')
        .setValue(this.plugin.settings.theme)
        .onChange(async (value) => {
          this.plugin.settings.theme = normalizeSettings({ ...this.plugin.settings, theme: value }).theme;
          await this._commit();
        }));

    new Setting(containerEl).setName('显示').setHeading();

    new Setting(containerEl)
      .setName('默认状态筛选')
      .setDesc('打开归物本时默认选中的筛选。')
      .addDropdown((d) => {
        for (const f of SETTINGS_FILTERS) d.addOption(f, f);
        d.setValue(this.plugin.settings.defaultFilter)
          .onChange(async (value) => {
            this.plugin.settings.defaultFilter = normalizeSettings({ ...this.plugin.settings, defaultFilter: value }).defaultFilter;
            await this._commit();
          });
      });

    new Setting(containerEl)
      .setName('默认排序')
      .setDesc('打开归物本时默认使用的排序。')
      .addDropdown((d) => d
        .addOption('recent', '最近购入')
        .addOption('price', '投入最高')
        .addOption('daily', '日均最高')
        .setValue(this.plugin.settings.defaultSort)
        .onChange(async (value) => {
          this.plugin.settings.defaultSort = normalizeSettings({ ...this.plugin.settings, defaultSort: value }).defaultSort;
          await this._commit();
        }));

    new Setting(containerEl)
      .setName('金额单位')
      .setDesc('贯通 KPI、卡片、详情和记一笔表单。')
      .addDropdown((d) => {
        for (const u of AMOUNT_UNITS) d.addOption(u, u);
        d.setValue(this.plugin.settings.amountUnit)
          .onChange(async (value) => {
            this.plugin.settings.amountUnit = normalizeSettings({ ...this.plugin.settings, amountUnit: value }).amountUnit;
            await this._commit();
          });
      });

    new Setting(containerEl).setName('记一笔').setHeading();

    new Setting(containerEl)
      .setName('新增物品默认状态')
      .setDesc('已离场的两个状态不作为新记默认状态。')
      .addDropdown((d) => d
        .addOption('使用中', '使用中')
        .addOption('闲置', '闲置')
        .setValue(this.plugin.settings.defaultStatus)
        .onChange(async (value) => {
          this.plugin.settings.defaultStatus = normalizeSettings({ ...this.plugin.settings, defaultStatus: value }).defaultStatus;
          await this._commit();
        }));
  }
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
  GuwuSettingTab,
};