'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body class="theme-light"></body></html>', { url: 'http://localhost' });
global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.Event = dom.window.Event;

const notices = [];
class MockItemView {
  constructor(leaf) {
    this.leaf = leaf;
    this.app = leaf.app;
    this.contentEl = document.createElement('div');
  }
}
class MockModal {
  constructor(app) {
    this.app = app;
    this.contentEl = document.createElement('div');
    this._open = false;
  }
  open() {
    this._open = true;
    document.body.appendChild(this.contentEl);
    this.onOpen();
  }
  close() {
    if (!this._open) return;
    this._open = false;
    this.onClose();
    this.contentEl.remove();
  }
}
function MockNotice(message) {
  notices.push(message);
}
function mockSetIcon(el, name) {
  el.dataset.icon = name;
  el.appendChild(document.createElement('svg'));
}
class MockPluginSettingTab {
  constructor(app, plugin) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = document.createElement('div');
    this.containerEl.empty = () => { this.containerEl.innerHTML = ''; };
    this.containerEl.createEl = (tag, opts = {}) => {
      const el = document.createElement(tag);
      if (opts.text) el.textContent = opts.text;
      this.containerEl.appendChild(el);
      return el;
    };
  }
}
class MockSetting {
  constructor(containerEl) {
    this.containerEl = containerEl;
    this.el = document.createElement('div');
    this.el.className = 'setting-item';
    this.el.__setting = this;
    this.controls = [];
    containerEl.appendChild(this.el);
  }
  setName(name) {
    this.name = name;
    this.nameEl = document.createElement('div');
    this.nameEl.className = 'setting-item-name';
    this.nameEl.textContent = name;
    this.el.appendChild(this.nameEl);
    return this;
  }
  setDesc(desc) {
    this.desc = desc;
    this.descEl = document.createElement('div');
    this.descEl.className = 'setting-item-description';
    this.descEl.textContent = desc;
    this.el.appendChild(this.descEl);
    return this;
  }
  setHeading() {
    this.isHeading = true;
    return this;
  }
  addDropdown(cb) {
    const options = [];
    let value = '';
    let changeHandler = null;
    const dropdown = {
      options,
      get value() { return value; },
      addOption(v, label) {
        options.push({ value: v, label });
        return dropdown;
      },
      setValue(v) {
        value = v;
        return dropdown;
      },
      onChange(fn) {
        changeHandler = fn;
        return dropdown;
      },
      async change(v) {
        value = v;
        return changeHandler ? changeHandler(v) : undefined;
      },
    };
    this.controls.push(dropdown);
    this.el.appendChild(document.createElement('select'));
    cb(dropdown);
    return this;
  }
}
const obsidianMock = {
  ItemView: MockItemView,
  Modal: MockModal,
  Notice: MockNotice,
  PluginSettingTab: MockPluginSettingTab,
  Setting: MockSetting,
  setIcon: mockSetIcon,
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') return obsidianMock;
  return originalLoad.call(this, request, parent, isMain);
};

const M = require('../src/model/belongings');
const { serializeItem, DATA_PATH, BelongingsStore, parseBelongings } = require('../src/store');
const { normalizeSettings, moneyText, moneyParts, GuwuSettingTab } = require('../src/settings');
const { BelongingsView, fitHostInsets } = require('../src/views/belongings');
const { ICONS, searchIcons, getIconLabel } = require('../src/model/icons');

const TODAY = new Date(2026, 11, 31, 10, 0);

function baseItem(over = {}) {
  return {
    id: 'b-base',
    name: '测试物品',
    category: '数码',
    icon: null,
    purchase_price: 100,
    purchase_date: '2026-01-01',
    current_status: '使用中',
    description: '',
    created_date: '2026-01-01',
    last_updated: '2026-12-31 10:00',
    exit_date: null,
    sold_price: null,
    status_at: '2026-01-01 10:00',
    ...over,
  };
}

function fixtureItems() {
  return [
    baseItem({ id: 'b-k1', name: '机械键盘', category: '数码', icon: 'keyboard', purchase_price: 599, purchase_date: '2026-06-20' }),
    baseItem({ id: 'b-i1', name: '备用手机', category: '', icon: null, purchase_price: 3999, purchase_date: '2024-09-01', current_status: '闲置' }),
    baseItem({
      id: 'b-s1', name: 'Switch', category: '游戏', icon: null, purchase_price: 2099,
      purchase_date: '2023-06-18', current_status: '已转卖', exit_date: '2025-11-20', sold_price: 1500,
    }),
    baseItem({
      id: 'b-d1', name: '咖啡机', category: '家电', icon: null, purchase_price: 1299,
      purchase_date: '2025-03-02', current_status: '已丢弃', exit_date: '2026-09-01', sold_price: null,
    }),
  ];
}

class FakeVault {
  constructor() {
    this.files = new Map();
    this.folders = new Set();
    this.listeners = new Map();
  }
  getAbstractFileByPath(path) {
    if (this.files.has(path)) return this.files.get(path);
    if (this.folders.has(path)) return { path, isFolder: true };
    return null;
  }
  async read(file) {
    if (!this.files.has(file.path)) throw new Error('文件不存在：' + file.path);
    return this.files.get(file.path).content;
  }
  async create(path, data) {
    if (this.files.has(path)) throw new Error('文件已存在：' + path);
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (dir && !this.folders.has(dir)) throw new Error('父文件夹不存在：' + dir);
    const file = { path, content: data };
    this.files.set(path, file);
    this._emit('create', file);
    return file;
  }
  async modify(file, data) {
    if (!this.files.has(file.path)) throw new Error('文件不存在：' + file.path);
    this.files.get(file.path).content = data;
    this._emit('modify', this.files.get(file.path));
  }
  async createFolder(path) {
    if (this.folders.has(path)) throw new Error('文件夹已存在：' + path);
    this.folders.add(path);
  }
  async delete(file) {
    this.files.delete(file.path);
    this._emit('delete', file);
  }
  externalWrite(path, content) {
    let file = this.files.get(path);
    if (!file) {
      file = { path, content };
      this.files.set(path, file);
    } else {
      file.content = content;
    }
    this._emit('modify', file);
  }
  on(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(fn);
  }
  off(name, fn) {
    if (this.listeners.has(name)) this.listeners.get(name).delete(fn);
  }
  _emit(name, file) {
    for (const fn of [...(this.listeners.get(name) || [])]) fn(file);
  }
}

function fileWith(items) {
  return `# 归物\n\n${items.map((it) => serializeItem(it)).join('\n\n')}\n`;
}

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeContext({ items = [], settings = {}, themeDark = false, rawContent = null } = {}) {
  document.body.className = themeDark ? 'theme-dark' : 'theme-light';
  const vault = new FakeVault();
  if (rawContent !== null) {
    vault.folders.add('记录');
    vault.files.set(DATA_PATH, { path: DATA_PATH, content: rawContent });
  } else if (items.length) {
    vault.folders.add('记录');
    vault.files.set(DATA_PATH, { path: DATA_PATH, content: fileWith(items) });
  }
  const store = new BelongingsStore({ vault });
  const workspace = {
    listeners: new Map(),
    on(name, fn) {
      if (!this.listeners.has(name)) this.listeners.set(name, new Set());
      this.listeners.get(name).add(fn);
      return { name, fn };
    },
    offref(ref) {
      if (ref && this.listeners.has(ref.name)) this.listeners.get(ref.name).delete(ref.fn);
    },
  };
  const app = { workspace, vault };
  const plugin = { settings: normalizeSettings(settings), store, app };
  const view = new BelongingsView({ app }, plugin);
  view._now = () => TODAY;
  document.body.appendChild(view.contentEl);
  return { view, vault, store, plugin };
}

async function cleanup(ctx) {
  await ctx.view.onClose();
  ctx.store.close();
  ctx.view.contentEl.remove();
  document.body.innerHTML = '';
  document.body.className = 'theme-light';
}

function kpiValues(container) {
  return [...container.querySelectorAll('.guwu-kpi b')].map((b) => b.textContent);
}

function cardIds(container) {
  return [...container.querySelectorAll('.guwu-card')].map((c) => c.dataset.id);
}

function cardById(container, id) {
  return container.querySelector(`.guwu-card[data-id="${id}"]`);
}

test('空库：渲染 hero / KPI / chips / 工具行 / 空态，首次打开不建文件', async () => {
  const ctx = makeContext({ items: [] });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl.querySelector('.guwu-root');
    assert.ok(root);
    assert.equal(root.getAttribute('data-theme'), 'light');
    assert.equal(root.getAttribute('data-guwu-skin'), 'C');
    assert.equal(ctx.view.contentEl.querySelector('.guwu-hero-title').textContent, '全部');
    assert.equal(ctx.view.contentEl.querySelector('.guwu-slogan').textContent, 'goods — NOTHING MORE, NOTHING LESS');
    assert.deepEqual(kpiValues(ctx.view.contentEl), ['0件', '¥0', '¥0.00', '0件 · ¥0']);

    const chips = [...ctx.view.contentEl.querySelectorAll('.guwu-chip')];
    assert.equal(chips.length, 6);
    assert.equal(chips[0].classList.contains('on'), true);
    assert.deepEqual(chips.map((c) => c.textContent), ['全部0', '资产0', '使用中0', '闲置0', '已转卖0', '已丢弃0']);

    assert.ok(ctx.view.contentEl.querySelector('.guwu-search-input'));
    assert.equal(ctx.view.contentEl.querySelector('.guwu-select').options.length, 1);
    assert.equal(ctx.view.contentEl.querySelectorAll('.guwu-sort-btn').length, 3);
    assert.equal(ctx.view.contentEl.querySelector('.guwu-btn-add').textContent, '＋ 记一笔');

    assert.equal(ctx.view.contentEl.querySelector('.guwu-empty-title').textContent, '还没有物品');
    assert.equal(ctx.view.contentEl.querySelector('.guwu-empty-text'), null);
    assert.equal(ctx.view.contentEl.querySelectorAll('.guwu-card').length, 0);
    assert.equal(ctx.vault.files.size, 0);
    assert.equal(ctx.vault.folders.size, 0);
  } finally {
    await cleanup(ctx);
  }
});

test('有数据：KPI、chips 计数、卡片编号/图标/价格/日均/离场态', async () => {
  const items = fixtureItems();
  const ctx = makeContext({ items });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const summary = M.computeSummary(items, '2026-12-31');
    assert.deepEqual(kpiValues(root), [
      `${summary.inStockCount}件`,
      moneyText(summary.inStockSum, '￥'),
      moneyText(summary.dailyCost, '￥', { daily: true }),
      `${summary.exitedCount}件 · ${moneyText(summary.recovered, '￥')}`,
    ]);
    assert.equal(root.querySelectorAll('.guwu-kpi b')[2].classList.contains('guwu-us'), true);

    assert.deepEqual([...root.querySelectorAll('.guwu-chip')].map((c) => c.textContent), [
      '全部4', '资产2', '使用中1', '闲置1', '已转卖1', '已丢弃1',
    ]);

    // 默认最近购入：键盘 2026-06-20 > 咖啡机 2025-03-02 > 备用手机 2024-09-01 > Switch 2023-06-18
    assert.deepEqual(cardIds(root), ['b-k1', 'b-d1', 'b-i1', 'b-s1']);

    const keyboardCard = cardById(root, 'b-k1');
    assert.equal(keyboardCard.querySelector('.guwu-card-num').textContent, 'NO.01 — 数码');
    assert.equal(keyboardCard.querySelector('.guwu-st').textContent, '使用中');
    assert.equal(keyboardCard.querySelector('.guwu-card-icon').dataset.icon, 'keyboard');
    assert.equal(keyboardCard.querySelector('.guwu-card-name').textContent, '机械键盘');
    assert.equal(keyboardCard.querySelector('.guwu-card-price').textContent, '¥599');
    assert.ok(keyboardCard.querySelector('.guwu-card-meta-left').textContent.startsWith('2026-06-20 起 · '));
    assert.ok(keyboardCard.querySelector('.guwu-card-meta-right').textContent.startsWith('日均 ¥'));
    assert.equal(keyboardCard.classList.contains('off'), false);

    const phoneCard = cardById(root, 'b-i1');
    assert.equal(phoneCard.querySelector('.guwu-card-num').textContent, 'NO.03 — 未分类');
    assert.equal(phoneCard.querySelector('.guwu-card-icon').dataset.icon, 'package');

    const soldCard = cardById(root, 'b-s1');
    assert.equal(soldCard.classList.contains('off'), true);
    assert.ok(soldCard.querySelector('.guwu-card-meta-left').textContent.includes('陪伴 '));
    assert.ok(soldCard.querySelector('.guwu-card-meta-left').textContent.includes('至 2025-11-20'));
    assert.equal(soldCard.querySelector('.guwu-card-meta-right').textContent, '售出 ¥1,500');

    const droppedCard = cardById(root, 'b-d1');
    assert.equal(droppedCard.classList.contains('off'), true);
    assert.equal(droppedCard.querySelector('.guwu-card-meta-right').textContent, '');
  } finally {
    await cleanup(ctx);
  }
});

test('筛选 chips：点击切换，再点已选中回到全部', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;

    root.querySelector('.guwu-chip[data-filter="已转卖"]').click();
    assert.equal(root.querySelector('.guwu-hero-title').textContent, '已转卖');
    assert.equal(root.querySelector('.guwu-slogan').textContent, 'goods — NOTHING MORE, NOTHING LESS');
    assert.deepEqual(cardIds(root), ['b-s1']);
    assert.equal(root.querySelector('.guwu-chip.on').getAttribute('data-filter'), '已转卖');

    root.querySelector('.guwu-chip.on').click();
    assert.equal(root.querySelector('.guwu-hero-title').textContent, '全部');
    assert.equal(cardIds(root).length, 4);
    assert.equal(root.querySelector('.guwu-chip.on').getAttribute('data-filter'), '全部');
  } finally {
    await cleanup(ctx);
  }
});

test('KPI 点击：资产 / 已离场筛选，日均成本不可点，再点返回全部', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;

    root.querySelector('.guwu-kpi[data-kpi-filter="资产"]').click();
    assert.equal(root.querySelector('.guwu-hero-title').textContent, '资产');
    assert.equal(root.querySelector('.guwu-chip.on').getAttribute('data-filter'), '资产');
    assert.deepEqual(cardIds(root).sort(), ['b-i1', 'b-k1']);

    root.querySelector('.guwu-kpi.is-static').click();
    assert.equal(root.querySelector('.guwu-hero-title').textContent, '资产');

    root.querySelector('.guwu-kpi[data-kpi-filter="已离场"]').click();
    assert.equal(root.querySelector('.guwu-hero-title').textContent, '已离场');
    assert.equal(root.querySelector('.guwu-slogan').textContent, 'goods — NOTHING MORE, NOTHING LESS');
    assert.deepEqual(cardIds(root).sort(), ['b-d1', 'b-s1']);
    assert.equal(root.querySelector('.guwu-chip.on'), null);

    root.querySelector('.guwu-kpi[data-kpi-filter="已离场"]').click();
    assert.equal(root.querySelector('.guwu-hero-title').textContent, '全部');
    assert.equal(cardIds(root).length, 4);
  } finally {
    await cleanup(ctx);
  }
});

test('搜索与清除：命中过滤、清除按钮、无匹配空态', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const input = root.querySelector('.guwu-search-input');
    const clearBtn = root.querySelector('.guwu-search-clear');

    input.value = '键盘';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.deepEqual(cardIds(root), ['b-k1']);
    assert.equal(root.querySelector('.guwu-slogan').textContent, 'goods — NOTHING MORE, NOTHING LESS');
    assert.equal(clearBtn.hidden, false);

    clearBtn.click();
    assert.equal(input.value, '');
    assert.equal(cardIds(root).length, 4);
    assert.equal(clearBtn.hidden, true);
    assert.equal(root.querySelector('.guwu-slogan').textContent, 'goods — NOTHING MORE, NOTHING LESS');

    input.value = '不存在的东西';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(root.querySelector('.guwu-empty-title').textContent, '没有符合条件的物品');
    assert.equal(root.querySelector('.guwu-empty-text').textContent, '清除搜索或换个筛选条件');
    assert.equal(cardIds(root).length, 0);
    assert.equal(root.querySelector('.guwu-grid').classList.contains('is-empty'), true);
  } finally {
    await cleanup(ctx);
  }
});

test('性能优化：搜索/排序复用卡片和 KPI 节点，跨天后搜索仍刷新汇总', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const kpiNodes = [...root.querySelectorAll('.guwu-kpi')];
    const k1 = cardById(root, 'b-k1');
    const input = root.querySelector('.guwu-search-input');

    input.value = '机械';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.deepEqual(cardIds(root), ['b-k1']);
    assert.equal(cardById(root, 'b-k1'), k1);
    assert.deepEqual([...root.querySelectorAll('.guwu-kpi')], kpiNodes);

    root.querySelector('.guwu-search-clear').click();
    assert.equal(root.querySelectorAll('.guwu-card').length, 4);
    assert.equal(cardById(root, 'b-k1'), k1);

    root.querySelector('.guwu-sort-btn[data-sort="price"]').click();
    assert.deepEqual(cardIds(root), ['b-i1', 'b-s1', 'b-d1', 'b-k1']);
    assert.equal(cardById(root, 'b-k1'), k1);
    assert.equal(cardById(root, 'b-i1').querySelector('.guwu-card-num').textContent, 'NO.01 — 未分类');

    // 跨天后发起列表局部搜索：日期变了不能复用旧汇总，KPI 必须刷新到新一天的口径
    ctx.view._now = () => new Date(2027, 0, 1, 10, 0);
    input.value = '键盘';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    const sum = M.computeSummary(fixtureItems(), '2027-01-01');
    const nums = [...root.querySelectorAll('.guwu-kpi-num')];
    assert.equal(nums[0].textContent, String(sum.inStockCount));
    assert.equal(nums[1].textContent, moneyParts(sum.inStockSum, '￥').text);
    assert.equal(nums[2].textContent, moneyParts(sum.dailyCost, '￥', { daily: true }).text);
  } finally {
    await cleanup(ctx);
  }
});

test('年份下拉与排序分段按钮：可用年份、切换排序顺序', async () => {
  const items = fixtureItems();
  const ctx = makeContext({ items });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const select = root.querySelector('.guwu-select');
    assert.deepEqual([...select.options].map((o) => o.value), ['全部年份', '2026', '2025', '2024', '2023']);

    select.value = '2025';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.deepEqual(cardIds(root), ['b-d1']);
    assert.equal(root.querySelector('.guwu-slogan').textContent, 'goods — NOTHING MORE, NOTHING LESS');

    select.value = '全部年份';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));

    root.querySelector('.guwu-sort-btn[data-sort="price"]').click();
    assert.deepEqual(cardIds(root), ['b-i1', 'b-s1', 'b-d1', 'b-k1']);
    assert.equal(root.querySelector('.guwu-sort-btn.on').getAttribute('data-sort'), 'price');
    assert.equal(root.querySelector('.guwu-card-num').textContent, 'NO.01 — 未分类');

    root.querySelector('.guwu-sort-btn[data-sort="daily"]').click();
    const expected = M.sortItems(items, 'daily', '2026-12-31').map((it) => it.id);
    assert.deepEqual(cardIds(root), expected);
  } finally {
    await cleanup(ctx);
  }
});

async function submitForm(form) {
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  await tick();
  await tick();
}

function pressKey(key) {
  const ev = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  document.dispatchEvent(ev);
  return ev;
}

test('完整记一笔：分类默认留空、默认状态、提交落盘并刷新卡片', async () => {
  notices.length = 0;
  const ctx = makeContext({ items: [], settings: { defaultStatus: '闲置' } });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    root.querySelector('.guwu-btn-add').click();

    const panel = document.querySelector('.guwu-form-panel');
    assert.ok(panel);
    const form = panel.querySelector('form');
    assert.equal(panel.querySelector('input[aria-label="名称"]').value, '');
    assert.equal(panel.querySelector('input[aria-label="原价"]').value, '');
    assert.equal(panel.querySelector('input[aria-label="分类"]').value, '');
    assert.equal(panel.querySelector('input[aria-label="购入日期"]').value, '2026-12-31');
    assert.equal(panel.querySelector('.guwu-status-option.on').getAttribute('data-status'), '闲置');
    assert.equal(panel.querySelector('.guwu-exit-fields').hidden, true);

    panel.querySelector('input[aria-label="名称"]').value = '机械键盘';
    panel.querySelector('input[aria-label="原价"]').value = '599';
    panel.querySelector('input[aria-label="分类"]').value = '数码';
    await submitForm(form);

    assert.equal(ctx.vault.files.has(DATA_PATH), true);
    const parsed = parseBelongings(ctx.vault.files.get(DATA_PATH).content);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].name, '机械键盘');
    assert.equal(parsed.items[0].purchase_price, 599);
    assert.equal(parsed.items[0].category, '数码');
    assert.equal(parsed.items[0].current_status, '闲置');
    assert.equal(root.querySelectorAll('.guwu-card').length, 1);
    assert.equal(root.querySelector('.guwu-card-name').textContent, '机械键盘');
    assert.equal(document.querySelector('.guwu-form-panel'), null);
    assert.deepEqual(notices, []);
  } finally {
    await cleanup(ctx);
  }
});

test('记一笔表单：字段校验只标该字段、切已转卖展开出离日期与售价、保存后自动清筛选', async () => {
  notices.length = 0;
  const ctx = makeContext({ items: fixtureItems(), settings: { defaultFilter: '使用中' } });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    root.querySelector('.guwu-btn-add').click();
    let panel = document.querySelector('.guwu-form-panel');
    let form = panel.querySelector('form');

    await submitForm(form);
    assert.equal(panel.querySelector('.guwu-form-row[data-field="name"]').classList.contains('has-error'), true);
    assert.equal(panel.querySelector('.guwu-form-row[data-field="purchase_price"]').classList.contains('has-error'), true);
    assert.equal(panel.querySelector('.guwu-form-row[data-field="name"] .guwu-field-error').textContent, '请填写名称');
    assert.equal(panel.querySelector('.guwu-form-error').hidden, true);
    assert.equal(document.querySelectorAll('.guwu-form-panel').length, 1);

    panel.querySelector('input[aria-label="名称"]').value = '旧相机';
    panel.querySelector('input[aria-label="原价"]').value = '2000000000000';
    await submitForm(form);
    assert.ok(panel.querySelector('[data-field="purchase_price"] .guwu-field-error').textContent.includes('1 万亿'));

    panel.querySelector('input[aria-label="原价"]').value = '1200';
    panel.querySelector('input[aria-label="购入日期"]').value = '2026-05-01';
    panel.querySelector('.guwu-status-option[data-status="已转卖"]').click();
    assert.equal(panel.querySelector('.guwu-exit-fields').hidden, false);
    assert.equal(panel.querySelector('input[aria-label="出离日期"]').value, '2026-12-31');
    assert.equal(panel.querySelector('input[aria-label="转卖售价"]').closest('.guwu-form-row').hidden, false);
    panel.querySelector('input[aria-label="出离日期"]').value = '2026-04-01';
    await submitForm(form);
    assert.equal(panel.querySelector('[data-field="exit_date"] .guwu-field-error').textContent, '出离日期不能早于购入日期');

    panel.querySelector('input[aria-label="出离日期"]').value = '2027-01-01';
    await submitForm(form);
    assert.equal(panel.querySelector('[data-field="exit_date"] .guwu-field-error').textContent, '出离日期不能晚于今天');
    assert.equal(panel.querySelector('input[aria-label="出离日期"]').max, '2026-12-31');

    panel.querySelector('input[aria-label="出离日期"]').value = '2026-10-01';
    panel.querySelector('input[aria-label="转卖售价"]').value = '800';
    await submitForm(form);

    const parsed = parseBelongings(ctx.vault.files.get(DATA_PATH).content);
    const saved = parsed.items.find((it) => it.name === '旧相机');
    assert.ok(saved);
    assert.equal(saved.current_status, '已转卖');
    assert.equal(saved.exit_date, '2026-10-01');
    assert.equal(saved.sold_price, 800);
    assert.equal(root.querySelector('.guwu-hero-title').textContent, '全部');
    assert.equal(root.querySelectorAll('.guwu-card').length, 5);
    assert.equal(document.querySelector('.guwu-form-panel'), null);
    assert.deepEqual(notices, []);
  } finally {
    await cleanup(ctx);
  }
});

test('分类联想：按频次排序，点选带出上次图标', async () => {
  const items = [
    baseItem({ id: 'c1', name: 'A', category: '数码', icon: 'keyboard', last_updated: '2026-12-01 09:00' }),
    baseItem({ id: 'c2', name: 'B', category: '数码', icon: null, last_updated: '2026-12-02 09:00' }),
    baseItem({ id: 'c3', name: 'C', category: '家电', icon: 'tv', last_updated: '2026-11-01 09:00' }),
  ];
  const ctx = makeContext({ items });
  try {
    await ctx.view.onOpen();
    ctx.view.contentEl.querySelector('.guwu-btn-add').click();
    const panel = document.querySelector('.guwu-form-panel');
    const catInput = panel.querySelector('input[aria-label="分类"]');
    catInput.focus();
    const suggest = panel.querySelector('.guwu-suggest-list');
    assert.equal(suggest.hidden, false);
    assert.deepEqual([...suggest.querySelectorAll('.guwu-suggest-item span')].map((el) => el.textContent), ['数码', '家电']);
    suggest.querySelector('.guwu-suggest-item[data-category="数码"]').click();
    assert.equal(catInput.value, '数码');
    assert.equal(panel.querySelector('.guwu-icon-select').dataset.icon, 'keyboard');
    assert.equal(suggest.hidden, true);
  } finally {
    await cleanup(ctx);
  }
});

test('详情弹窗：字段全览、日均在库/离场口径、点卡打开与关闭', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;

    cardById(root, 'b-k1').click();
    let panel = root.querySelector('.guwu-detail-panel');
    assert.ok(panel);
    const text = panel.textContent;
    assert.ok(text.includes('机械键盘'));
    assert.ok(text.includes('¥599'));
    assert.ok(panel.querySelector('.guwu-detail-fields').textContent.includes(`2026-06-20（已用 ${M.companionDays(fixtureItems()[0], '2026-12-31')} 天）`));
    const expectedDaily = moneyText(M.dailyCost(fixtureItems()[0], '2026-12-31'), '￥', { daily: true });
    assert.equal(panel.querySelector('.guwu-detail-daily').textContent, expectedDaily);
    assert.ok(text.includes('/天 · 越用越便宜'));
    assert.equal(panel.querySelector('.guwu-detail-icon-label').textContent, '键盘');
    assert.equal(panel.querySelector('.guwu-flow-btn.on').getAttribute('data-status'), '使用中');
    assert.ok(panel.querySelector('.guwu-btn-plain').textContent === '编辑');
    assert.ok(panel.querySelector('.guwu-btn-danger').textContent === '删除');

    panel.querySelector('.guwu-modal-close').click();
    assert.equal(root.querySelector('.guwu-detail-panel'), null);

    cardById(root, 'b-s1').click();
    panel = root.querySelector('.guwu-detail-panel');
    assert.ok(panel.textContent.includes('¥2,099'));
    assert.ok(panel.textContent.includes('（不再变化）'));
    assert.ok(panel.textContent.includes('2025-11-20'));
    assert.ok(panel.textContent.includes('¥1,500'));
  } finally {
    await cleanup(ctx);
  }
});

test('详情四态流转与撤销：恢复旧状态、status_at、exit_date/sold_price 快照', async () => {
  notices.length = 0;
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const before = ctx.store.getItems().find((it) => it.id === 'b-s1');

    cardById(root, 'b-s1').click();
    const panel = root.querySelector('.guwu-detail-panel');
    panel.querySelector('.guwu-flow-btn[data-status="已丢弃"]').click();
    await tick();
    await tick();
    let now = ctx.store.getItems().find((it) => it.id === 'b-s1');
    assert.equal(now.current_status, '已丢弃');
    assert.equal(now.sold_price, null);
    assert.equal(now.exit_date, before.exit_date);
    assert.equal(root.querySelector('.guwu-undo-bar').hidden, false);
    assert.ok(root.querySelector('.guwu-undo-text').textContent.includes('已标记为「已丢弃」'));

    root.querySelector('.guwu-undo-btn').click();
    await tick();
    await tick();
    now = ctx.store.getItems().find((it) => it.id === 'b-s1');
    assert.equal(now.current_status, '已转卖');
    assert.equal(now.exit_date, before.exit_date);
    assert.equal(now.sold_price, 1500);
    assert.equal(now.status_at, before.status_at);
    assert.equal(root.querySelector('.guwu-undo-bar').hidden, true);
    assert.ok(root.querySelector('.guwu-detail-panel'), '详情里的撤销不应关掉详情');
    const parsed = parseBelongings(ctx.vault.files.get(DATA_PATH).content);
    assert.equal(parsed.items.find((it) => it.id === 'b-s1').sold_price, 1500);
  } finally {
    await cleanup(ctx);
  }
});

test('删除与撤销：详情删除后从文件移除，撤销按原位置写回', async () => {
  notices.length = 0;
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const beforeIds = ctx.store.getItems().map((it) => it.id);

    cardById(root, 'b-d1').click();
    root.querySelector('.guwu-detail-panel .guwu-btn-danger').click();
    await tick();
    await tick();
    assert.deepEqual(ctx.store.getItems().map((it) => it.id), beforeIds.filter((id) => id !== 'b-d1'));
    assert.equal(root.querySelector('.guwu-detail-panel'), null);
    assert.equal(root.querySelector('.guwu-undo-bar').hidden, false);
    assert.ok(root.querySelector('.guwu-undo-text').textContent.includes('已删除「咖啡机」'));

    root.querySelector('.guwu-undo-btn').click();
    await tick();
    await tick();
    assert.deepEqual(ctx.store.getItems().map((it) => it.id), beforeIds);
    assert.equal(root.querySelectorAll('.guwu-card').length, 4);
    const parsed = parseBelongings(ctx.vault.files.get(DATA_PATH).content);
    assert.equal(parsed.items[3].id, 'b-d1');
    assert.equal(parsed.items[3].current_status, '已丢弃');
  } finally {
    await cleanup(ctx);
  }
});

test('桌面右键菜单：其余三态快捷动作 / 编辑 / 删除', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const ev = new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 140 });
    cardById(root, 'b-k1').dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true);
    const menu = root.querySelector('.guwu-context-menu');
    assert.ok(menu);
    assert.deepEqual([...menu.querySelectorAll('[data-action="status"]')].map((b) => b.getAttribute('data-status')), ['闲置', '已转卖', '已丢弃']);
    assert.ok(menu.querySelector('[data-action="edit"]').textContent === '编辑');
    assert.ok(menu.querySelector('[data-action="delete"]').textContent === '删除');

    menu.querySelector('[data-action="status"][data-status="闲置"]').click();
    await tick();
    await tick();
    assert.equal(ctx.store.getItems().find((it) => it.id === 'b-k1').current_status, '闲置');
    assert.equal(root.querySelector('.guwu-context-menu'), null);
    assert.equal(root.querySelector('.guwu-detail-panel'), null);

    cardById(root, 'b-k1').dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    root.querySelector('.guwu-context-item[data-action="edit"]').click();
    assert.ok(root.querySelector('.guwu-form-panel'));
    assert.equal(root.querySelector('.guwu-form-panel input[aria-label="名称"]').value, '机械键盘');
  } finally {
    await cleanup(ctx);
  }
});

test('编辑表单：未改动直接关闭、脏表单二次确认、保存回写并刷新详情', async () => {
  notices.length = 0;
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    cardById(root, 'b-k1').click();
    root.querySelector('.guwu-detail-panel .guwu-btn-plain').click();
    let panel = root.querySelector('.guwu-form-panel');
    assert.ok(panel);
    assert.equal(panel.querySelector('input[aria-label="名称"]').value, '机械键盘');
    assert.equal(panel.querySelector('.guwu-status-option.on').getAttribute('data-status'), '使用中');

    panel.querySelector('.guwu-modal-close').click();
    assert.equal(root.querySelector('.guwu-form-panel'), null);
    assert.equal(root.querySelector('.guwu-confirm-panel'), null);
    assert.ok(root.querySelector('.guwu-detail-panel'));

    root.querySelector('.guwu-detail-panel .guwu-btn-plain').click();
    panel = root.querySelector('.guwu-form-panel');
    panel.querySelector('input[aria-label="名称"]').value = '改了但不保存';
    panel.querySelector('.guwu-modal-close').click();
    assert.ok(root.querySelector('.guwu-confirm-panel'));
    assert.ok(root.querySelector('.guwu-form-panel'));
    root.querySelector('.guwu-confirm-panel .guwu-btn-plain').click();
    assert.equal(root.querySelector('.guwu-confirm-panel'), null);
    assert.ok(root.querySelector('.guwu-form-panel'));

    panel.querySelector('.guwu-modal-close').click();
    root.querySelector('.guwu-confirm-panel .guwu-btn-danger').click();
    assert.equal(root.querySelector('.guwu-confirm-panel'), null);
    assert.equal(root.querySelector('.guwu-form-panel'), null);
    assert.equal(ctx.store.getItems().find((it) => it.id === 'b-k1').name, '机械键盘');

    // Esc 分层：表单脏 → 确认 → Esc 关确认回表单 → Esc 再确认 → 放弃
    root.querySelector('.guwu-detail-panel .guwu-btn-plain').click();
    panel = root.querySelector('.guwu-form-panel');
    panel.querySelector('input[aria-label="名称"]').value = '机械键盘 Pro';
    panel.querySelector('input[aria-label="原价"]').value = '699';
    pressKey('Escape');
    assert.ok(root.querySelector('.guwu-confirm-panel'));
    assert.ok(root.querySelector('.guwu-form-panel'));
    pressKey('Escape');
    assert.equal(root.querySelector('.guwu-confirm-panel'), null);
    assert.ok(root.querySelector('.guwu-form-panel'));
    panel.querySelector('input[aria-label="名称"]').value = '机械键盘 Pro';
    panel.querySelector('input[aria-label="原价"]').value = '699';
    await submitForm(panel.querySelector('form'));

    const saved = ctx.store.getItems().find((it) => it.id === 'b-k1');
    assert.equal(saved.name, '机械键盘 Pro');
    assert.equal(saved.purchase_price, 699);
    assert.equal(saved.status_at, '2026-01-01 10:00');
    assert.equal(root.querySelector('.guwu-form-panel'), null);
    assert.ok(root.querySelector('.guwu-detail-panel').textContent.includes('机械键盘 Pro'));
    assert.equal(cardById(root, 'b-k1').querySelector('.guwu-card-name').textContent, '机械键盘 Pro');
  } finally {
    await cleanup(ctx);
  }
});

test('设置页：分组与各项下拉，改动写入 settings 并调用 saveSettings', async () => {
  const ctx = makeContext({ items: [] });
  try {
    let savedCount = 0;
    ctx.plugin.saveSettings = async () => { savedCount += 1; };
    const tab = new GuwuSettingTab({}, ctx.plugin);
    tab.display();
    const names = [...tab.containerEl.querySelectorAll('.setting-item-name')].map((el) => el.textContent);
    assert.deepEqual(names, ['外观', '皮肤', '明暗', '显示', '默认状态筛选', '默认排序', '金额单位', '记一笔', '新增物品默认状态']);
    assert.deepEqual([...tab.containerEl.querySelectorAll('.setting-item-description')].map((el) => el.textContent), ['自动会跟随 Obsidian 的明暗切换。']);
    const items = [...tab.containerEl.querySelectorAll('.setting-item')];
    assert.equal(items.filter((el) => el.querySelector('select')).length, 6);

    await items[1].__setting.controls[0].change('C');
    await items[2].__setting.controls[0].change('dark');
    await items[4].__setting.controls[0].change('已转卖');
    await items[5].__setting.controls[0].change('price');
    await items[6].__setting.controls[0].change('元');
    await items[8].__setting.controls[0].change('闲置');

    assert.equal(ctx.plugin.settings.theme, 'dark');
    assert.equal(ctx.plugin.settings.defaultFilter, '已转卖');
    assert.equal(ctx.plugin.settings.defaultSort, 'price');
    assert.equal(ctx.plugin.settings.amountUnit, '元');
    assert.equal(ctx.plugin.settings.defaultStatus, '闲置');
    assert.equal(savedCount, 6);

    await items[2].__setting.controls[0].change('乱写');
    assert.equal(ctx.plugin.settings.theme, 'auto');
    await items[4].__setting.controls[0].change('乱写');
    assert.equal(ctx.plugin.settings.defaultFilter, '全部');
    await items[8].__setting.controls[0].change('已转卖');
    assert.equal(ctx.plugin.settings.defaultStatus, '使用中');
    assert.equal(savedCount, 9);
  } finally {
    await cleanup(ctx);
  }
});

test('移动端入口：印章头显示在库与投入/日均，底部记一笔可打开表单', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const summary = M.computeSummary(fixtureItems(), '2026-12-31');
    assert.ok(root.querySelector('.guwu-mobile-head'));
    assert.equal(root.querySelector('.guwu-stamp-count').textContent, `${summary.inStockCount}在库`);
    assert.equal(
      root.querySelector('.guwu-stamp-meta').textContent,
      `投入 ${moneyText(summary.inStockSum, '￥')} · 日均 ${moneyText(summary.dailyCost, '￥', { daily: true })}`,
    );
    const mobileAdd = root.querySelector('.guwu-mobile-add');
    assert.equal(mobileAdd.textContent, '＋ 记一笔');
    mobileAdd.click();
    const formPanel = root.querySelector('.guwu-form-panel');
    assert.ok(formPanel);
    formPanel.querySelector('.guwu-modal-close').click();
    assert.equal(root.querySelector('.guwu-form-panel'), null);
  } finally {
    await cleanup(ctx);
  }
});

test('移动端自绘排序下拉：展开/选中/Esc/外点关闭，与桌面分段按钮双向同步', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const trigger = root.querySelector('.guwu-sort-trigger');
    const menu = root.querySelector('.guwu-sort-menu');
    assert.ok(trigger);
    assert.ok(menu);
    assert.equal(trigger.textContent, '排序：最近购入');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(menu.hidden, true);
    assert.deepEqual([...menu.querySelectorAll('.guwu-sort-option')].map((b) => b.getAttribute('data-sort')), ['recent', 'price', 'daily']);

    trigger.click();
    assert.equal(menu.hidden, false);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(menu.querySelector('.guwu-sort-option.on').getAttribute('data-sort'), 'recent');

    menu.querySelector('.guwu-sort-option[data-sort="price"]').click();
    assert.equal(ctx.view.state.sort, 'price');
    assert.equal(menu.hidden, true);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(trigger.textContent, '排序：投入最高');
    assert.equal(root.querySelector('.guwu-sort-btn.on').getAttribute('data-sort'), 'price');
    assert.deepEqual(cardIds(root), ['b-i1', 'b-s1', 'b-d1', 'b-k1']);

    root.querySelector('.guwu-sort-btn[data-sort="daily"]').click();
    assert.equal(trigger.textContent, '排序：日均最高');
    assert.equal(menu.querySelector('.guwu-sort-option.on').getAttribute('data-sort'), 'daily');
    assert.deepEqual(cardIds(root), M.sortItems(fixtureItems(), 'daily', '2026-12-31').map((it) => it.id));

    // 展开后 Esc 只关下拉，不误关主面板
    trigger.click();
    assert.equal(menu.hidden, false);
    const esc = pressKey('Escape');
    assert.equal(esc.defaultPrevented, true);
    assert.equal(menu.hidden, true);
    assert.equal(root.querySelector('.guwu-detail-panel'), null);

    // 点外部关闭
    trigger.click();
    document.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(menu.hidden, true);

    const fs = require('node:fs');
    const path = require('node:path');
    const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles', 'belongings.css'), 'utf8');
    assert.ok(css.includes('@media (max-width: 768px)'));
    for (const selector of ['.guwu-mobile-head', '.guwu-mobile-sort', '.guwu-sort-menu', '.guwu-mobile-add', '.guwu-detail-panel', '.guwu-form-panel', '.guwu-chip[data-filter="资产"]']) {
      assert.ok(css.includes(selector), `缺少移动端样式：${selector}`);
    }
  } finally {
    await cleanup(ctx);
  }
});

test('键盘操作：卡片 Enter/Space 打开详情，Esc 按 表单 → 详情 → 主面板 分层关闭', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;

    const enter = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    cardById(root, 'b-k1').dispatchEvent(enter);
    assert.equal(enter.defaultPrevented, true);
    assert.ok(root.querySelector('.guwu-detail-panel'));

    // 打开编辑表单，Esc 先关干净表单，详情保留
    root.querySelector('.guwu-detail-panel .guwu-btn-plain').click();
    assert.ok(root.querySelector('.guwu-form-panel'));
    const esc1 = pressKey('Escape');
    assert.equal(esc1.defaultPrevented, true);
    assert.equal(root.querySelector('.guwu-form-panel'), null);
    assert.ok(root.querySelector('.guwu-detail-panel'));

    // 再 Esc 关详情
    const esc2 = pressKey('Escape');
    assert.equal(esc2.defaultPrevented, true);
    assert.equal(root.querySelector('.guwu-detail-panel'), null);

    // 没有弹窗时不再拦截，交给宿主关闭主面板
    const esc3 = pressKey('Escape');
    assert.equal(esc3.defaultPrevented, false);

    // Space 也能打开详情
    const space = new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    cardById(root, 'b-s1').dispatchEvent(space);
    assert.equal(space.defaultPrevented, true);
    assert.ok(root.querySelector('.guwu-detail-panel').textContent.includes('Switch'));
  } finally {
    await cleanup(ctx);
  }
});


function installFakeWaapi() {
  const calls = [];
  const proto = dom.window.Element.prototype;
  const had = Object.prototype.hasOwnProperty.call(proto, 'animate');
  const old = proto.animate;
  proto.animate = function (keyframes, options) {
    const anim = {
      el: this,
      keyframes,
      options: { ...options },
      canceled: false,
      cancel() { this.canceled = true; },
      finished: Promise.resolve(),
    };
    calls.push(anim);
    return anim;
  };
  return {
    calls,
    restore() {
      if (had) proto.animate = old;
      else delete proto.animate;
    },
  };
}

test('动效：首屏标题 clip-path、前 8 卡错峰卡入、KPI 从 0 起滚，静默重渲不重播，弹窗整体入场', async () => {
  const fake = installFakeWaapi();
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;

    const titleAnim = fake.calls.find((c) => c.el.classList.contains('guwu-hero-title'));
    assert.ok(titleAnim);
    assert.equal(titleAnim.options.duration, 240);
    assert.equal(titleAnim.keyframes[0].clipPath, 'inset(0 100% 0 0)');
    assert.equal(titleAnim.keyframes[1].clipPath, 'inset(0 0 0 0)');

    const cardAnims = fake.calls.filter((c) => c.el.classList.contains('guwu-card'));
    assert.equal(cardAnims.length, 4);
    assert.deepEqual(cardAnims.map((c) => c.options.delay), [0, 24, 48, 72]);
    assert.ok(cardAnims.every((c) => c.options.duration === 180));
    assert.equal(cardAnims[0].keyframes[0].transform, 'translateY(8px)');

    // 首开 KPI 单值从 0 起滚，复合 KPI 不滚
    assert.deepEqual([...root.querySelectorAll('.guwu-kpi-num')].map((n) => n.textContent), ['0', '0', '0.00']);
    const sum = M.computeSummary(fixtureItems(), '2026-12-31');
    assert.equal(root.querySelectorAll('.guwu-kpi b')[3].textContent, `${sum.exitedCount}件 · ${moneyText(sum.recovered, '￥')}`);

    // 静默重渲（外部改动 / 主题 / 设置）不播首屏也不做动效，数字直接落终态
    const before = fake.calls.length;
    ctx.view.render({ silent: true });
    assert.equal(fake.calls.length, before);
    const summary = M.computeSummary(fixtureItems(), '2026-12-31');
    assert.deepEqual([...root.querySelectorAll('.guwu-kpi-num')].map((n) => n.textContent), [
      String(summary.inStockCount),
      moneyParts(summary.inStockSum, '￥').text,
      moneyParts(summary.dailyCost, '￥', { daily: true }).text,
    ]);

    // 详情弹窗：遮罩淡入 120ms，面板位移 180ms + 内容淡入 120ms 同时存在
    fake.calls.length = 0;
    cardById(root, 'b-k1').click();
    const overlayAnim = fake.calls.find((c) => c.el.classList.contains('guwu-overlay'));
    assert.ok(overlayAnim);
    assert.equal(overlayAnim.options.duration, 120);
    const panelAnims = fake.calls.filter((c) => c.el.classList.contains('guwu-detail-panel'));
    assert.equal(panelAnims.length, 2);
    assert.ok(panelAnims.some((a) => a.options.duration === 180 && a.keyframes[0].transform === 'translateY(12px)'));
    assert.ok(panelAnims.some((a) => a.options.duration === 120 && a.keyframes[0].opacity === '0'));
  } finally {
    await cleanup(ctx);
    fake.restore();
  }
});

test('动效：FLIP 重排/新卡入场、状态条 wipe 与硬投影回墨、删除退场补位、恢复扣下', async () => {
  const fake = installFakeWaapi();
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    fake.calls.length = 0;

    // FLIP：旧矩形来自上一帧，新卡按 120ms 卡入
    const oldCapture = ctx.view._captureCardRects;
    ctx.view._captureCardRects = () => new Map([['b-k1', { left: 10, top: 20, width: 0, height: 0 }]]);
    ctx.view.render({ flip: true });
    const flipAnim = fake.calls.find((c) => c.el.classList.contains('guwu-card')
      && Array.isArray(c.keyframes) && c.keyframes[0] && c.keyframes[0].transform === 'translate(10px, 20px)');
    assert.ok(flipAnim);
    assert.equal(flipAnim.options.duration, 180);
    const newCardIn = fake.calls.find((c) => c.el.classList.contains('guwu-card')
      && Array.isArray(c.keyframes) && c.keyframes[0] && c.keyframes[0].transform === 'translateY(8px)');
    assert.ok(newCardIn);
    assert.equal(newCardIn.options.duration, 120);
    ctx.view._captureCardRects = oldCapture;

    // 状态流转：左条自下而上 wipe 180ms + 硬投影染新色回墨 200ms + 状态字替换
    cardById(root, 'b-k1').click();
    assert.ok(root.querySelector('.guwu-detail-panel'));
    fake.calls.length = 0;
    root.querySelector('.guwu-flow-btn[data-status="闲置"]').click();
    await tick(); await tick(); await tick();
    const wipeAnim = fake.calls.find((c) => c.el.classList.contains('guwu-status-wipe'));
    assert.ok(wipeAnim);
    assert.equal(wipeAnim.options.duration, 180);
    assert.deepEqual(wipeAnim.keyframes, [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }]);
    const shadowAnim = fake.calls.find((c) => c.el.classList.contains('guwu-card')
      && c.options.duration === 200 && Array.isArray(c.keyframes) && c.keyframes[0].boxShadow);
    assert.ok(shadowAnim);
    assert.equal(cardById(root, 'b-k1').getAttribute('data-status'), '闲置');
    assert.equal(cardById(root, 'b-k1').querySelector('.guwu-st').textContent, '闲置');
    root.querySelector('.guwu-detail-panel .guwu-modal-close').click();

    // 删除：卡片缩 4px 并淡出 120ms，其余补位，删除后给撤销条
    fake.calls.length = 0;
    cardById(root, 'b-d1').click();
    fake.calls.length = 0;
    root.querySelector('.guwu-detail-panel .guwu-btn-danger').click();
    for (let i = 0; i < 6; i++) await tick();
    const exitAnim = fake.calls.find((c) => c.el.classList.contains('guwu-card')
      && Array.isArray(c.keyframes) && c.keyframes[1] && c.keyframes[1].opacity === 0);
    assert.ok(exitAnim);
    assert.equal(exitAnim.options.duration, 120);
    assert.equal(ctx.store.getItems().some((it) => it.id === 'b-d1'), false);
    assert.equal(root.querySelector('.guwu-undo-bar').hidden, false);
    assert.ok(root.querySelector('.guwu-undo-text').textContent.includes('已删除「咖啡机」'));

    // 撤销恢复：新卡“扣下” scale 1.02 → 1 + 硬投影 6px → 4px（120ms）
    fake.calls.length = 0;
    root.querySelector('.guwu-undo-btn').click();
    for (let i = 0; i < 6; i++) await tick();
    const bumpAnim = fake.calls.find((c) => c.el.classList.contains('guwu-card')
      && c.options.duration === 120 && Array.isArray(c.keyframes)
      && c.keyframes[0] && c.keyframes[0].transform === 'scale(1.02)');
    assert.ok(bumpAnim);
    assert.equal(ctx.store.getItems().some((it) => it.id === 'b-d1'), true);
  } finally {
    await cleanup(ctx);
    fake.restore();
  }
});

test('动效：首屏只给前 8 张卡 24ms 错峰，其余卡片直接出现', async () => {
  const fake = installFakeWaapi();
  const items = Array.from({ length: 10 }, (_, i) => baseItem({
    id: `b-m${i}`, name: `物品${i}`, purchase_date: `2026-01-${String(i + 1).padStart(2, '0')}`,
  }));
  const ctx = makeContext({ items });
  try {
    await ctx.view.onOpen();
    const anims = fake.calls.filter((c) => c.el.classList.contains('guwu-card'));
    assert.equal(anims.length, 8);
    assert.deepEqual(anims.map((a) => a.options.delay), [0, 24, 48, 72, 96, 120, 144, 168]);
    const animatedIds = anims.map((a) => a.el.getAttribute('data-id'));
    assert.equal(new Set(animatedIds).size, 8);
  } finally {
    await cleanup(ctx);
    fake.restore();
  }
});

test('动效：prefers-reduced-motion 开启时直接落终态，不调用任何动画且 KPI 立即为终值', async () => {
  const fake = installFakeWaapi();
  const hadMatchMedia = Object.prototype.hasOwnProperty.call(dom.window, 'matchMedia');
  const oldMatchMedia = dom.window.matchMedia;
  dom.window.matchMedia = () => ({ matches: true });
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    assert.equal(fake.calls.length, 0);
    const root = ctx.view.contentEl;
    const summary = M.computeSummary(fixtureItems(), '2026-12-31');
    assert.deepEqual([...root.querySelectorAll('.guwu-kpi-num')].map((n) => n.textContent), [
      String(summary.inStockCount),
      moneyParts(summary.inStockSum, '￥').text,
      moneyParts(summary.dailyCost, '￥', { daily: true }).text,
    ]);
    root.querySelector('.guwu-btn-add').click();
    assert.equal(fake.calls.length, 0);
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'styles', 'belongings.css'), 'utf8');
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
  } finally {
    await cleanup(ctx);
    fake.restore();
    if (hadMatchMedia) dom.window.matchMedia = oldMatchMedia;
    else delete dom.window.matchMedia;
  }
});

test('图标选择：不手写图标名，可搜索点选、自动兜底并随表单保存', async () => {
  notices.length = 0;
  const ctx = makeContext({ items: [] });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    root.querySelector('.guwu-btn-add').click();
    const panel = document.querySelector('.guwu-form-panel');
    const form = panel.querySelector('form');
    const trigger = panel.querySelector('.guwu-icon-select');
    const picker = panel.querySelector('.guwu-icon-picker');
    const search = picker.querySelector('.guwu-icon-search');
    const catInput = panel.querySelector('input[aria-label="分类"]');

    assert.equal(trigger.dataset.icon, '');
    assert.equal(trigger.querySelector('.guwu-icon-select-text').textContent, '默认图标');
    catInput.value = '数码';
    catInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(trigger.querySelector('.guwu-icon-select-preview').textContent, '数');

    trigger.click();
    assert.equal(picker.hidden, false);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.ok(picker.querySelectorAll('.guwu-icon-option').length >= 40);

    search.value = '耳机';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    const options = [...picker.querySelectorAll('.guwu-icon-option')];
    assert.deepEqual(options.map((o) => o.dataset.icon), ['headphones']);
    options[0].click();
    assert.equal(picker.hidden, true);
    assert.equal(trigger.dataset.icon, 'headphones');
    assert.equal(trigger.querySelector('.guwu-icon-select-text').textContent, '耳机');

    trigger.click();
    picker.querySelector('.guwu-icon-auto').click();
    assert.equal(trigger.dataset.icon, '');
    assert.equal(picker.hidden, true);

    trigger.click();
    search.value = '键盘';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    picker.querySelector('.guwu-icon-option[data-icon="keyboard"]').click();
    panel.querySelector('input[aria-label="名称"]').value = '机械键盘';
    panel.querySelector('input[aria-label="原价"]').value = '599';
    await submitForm(form);
    const parsed = parseBelongings(ctx.vault.files.get(DATA_PATH).content);
    assert.equal(parsed.items[0].icon, 'keyboard');
    assert.equal(root.querySelector('.guwu-card-icon').dataset.icon, 'keyboard');
  } finally {
    await cleanup(ctx);
  }
});

test('移动端顶部安全区：按宿主顶栏底边计算并写入 --guwu-inset-top', () => {
  const host = document.createElement('div');
  host.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 390, width: 390, height: 800 });
  const header = document.createElement('div');
  header.className = 'view-header';
  header.getBoundingClientRect = () => ({ top: 0, bottom: 58, left: 0, right: 390, width: 390, height: 58 });
  document.body.appendChild(host);
  document.body.appendChild(header);
  try {
    fitHostInsets(host, true);
    assert.equal(host.style.getPropertyValue('--guwu-inset-top'), '58px');
    // 视图本身已经排在顶栏下方时不再重复加高度
    host.getBoundingClientRect = () => ({ top: 58, bottom: 800, left: 0, right: 390, width: 390, height: 742 });
    fitHostInsets(host, true);
    assert.equal(host.style.getPropertyValue('--guwu-inset-top'), '0px');
    // 桌面端不写顶部安全区
    fitHostInsets(host, false);
    assert.equal(host.style.getPropertyValue('--guwu-inset-top'), '');
  } finally {
    header.remove();
    host.remove();
  }
});

test('图标库扩充：包含手环、平板等常用物品，名称无重复且可中文搜索', () => {
  assert.ok(ICONS.length >= 120);
  assert.equal(new Set(ICONS.map((i) => i.name)).size, ICONS.length);
  assert.equal(getIconLabel('activity'), '手环');
  assert.equal(getIconLabel('tablet'), '平板');
  assert.deepEqual(searchIcons('手环').map((i) => i.name), ['activity']);
  assert.deepEqual(searchIcons('平板').map((i) => i.name), ['tablet']);
  assert.ok(searchIcons('平板电脑').some((i) => i.name === 'tablet'));
  assert.ok(searchIcons('洗衣机').some((i) => i.name === 'washing-machine'));
  assert.ok(searchIcons('吉他').some((i) => i.name === 'guitar'));
});

test('无结果空态：只筛选时不提清除搜索，有搜索词时提示清除搜索', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    root.querySelector('.guwu-chip[data-filter="已转卖"]').click();
    const select = root.querySelector('.guwu-select');
    select.value = '2024';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(root.querySelectorAll('.guwu-card').length, 0);
    assert.equal(root.querySelector('.guwu-empty-text').textContent, '换个筛选条件');

    const input = root.querySelector('.guwu-search-input');
    input.value = '键盘';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(root.querySelector('.guwu-empty-text').textContent, '清除搜索或换个筛选条件');
  } finally {
    await cleanup(ctx);
  }
});

test('样式：撤销条层级高于弹窗与确认框，离场卡不再整体降透明度', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'styles', 'belongings.css'), 'utf8');
  assert.match(css, /\.guwu-undo-bar\{[^}]*z-index:\s*90/);
  assert.doesNotMatch(css, /\.guwu-card\.off\{[^}]*opacity/);
});

test('错误态：文件格式有误且没有旧数据时，只显示错误卡，不叠空库和 0 值区域', async () => {
  const bad = '# 归物\n\n- 坏块 <!-- 归物:b-bad -->\n  - 原价：abc\n';
  const ctx = makeContext({ rawContent: bad });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const errorBox = root.querySelector('.guwu-error');
    assert.equal(errorBox.hidden, false);
    assert.ok(errorBox.querySelector('.guwu-error-title').textContent.includes('格式有误'));
    assert.equal(root.querySelector('.guwu-hero').hidden, true);
    assert.equal(root.querySelector('.guwu-chips').hidden, true);
    assert.equal(root.querySelector('.guwu-tools').hidden, true);
    assert.equal(root.querySelector('.guwu-count-note').hidden, true);
    assert.equal(root.querySelector('.guwu-grid').hidden, true);
    assert.equal(root.querySelector('.guwu-mobile-head').hidden, true);
    assert.equal(root.querySelector('.guwu-mobile-add').hidden, true);
    assert.equal(root.querySelector('.guwu-empty'), null);
    assert.equal(root.querySelectorAll('.guwu-card').length, 0);
    assert.equal(errorBox.textContent.includes('请手动修正'), false);
    assert.ok(errorBox.textContent.includes('未写入任何内容'));
  } finally {
    await cleanup(ctx);
  }
});

test('浅色主题令牌：muted 与 accent 达到普通文字对比度要求', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'styles', 'base.css'), 'utf8');
  assert.match(css, /--guwu-muted:\s*#6f6b63/);
  assert.match(css, /--guwu-accent:\s*#bf3a1f/);
});

test('长价格与长分类：分类序号行有完整 title，价格与减少动态效果样式写法正确', async () => {
  const longItem = {
    ...fixtureItems()[0],
    id: 'b-long',
    name: '超长数字测试',
    category: 'Home & Living Room Accessories Extra',
    purchase_price: 289999999999,
  };
  const ctx = makeContext({ items: [longItem] });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const num = root.querySelector('.guwu-card-num');
    assert.equal(num.getAttribute('title'), 'Home & Living Room Accessories Extra');
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'styles', 'belongings.css'), 'utf8');
    assert.match(css, /\.guwu-card-price\{[^}]*overflow-wrap:\s*anywhere/);
    assert.match(css, /\.guwu-card-price[\s\S]*?\.guwu-money-value\{[^}]*overflow-wrap:\s*anywhere/);
    assert.doesNotMatch(css, /\.guwu-root\s+@media/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{\s*\.guwu-root,/);
  } finally {
    await cleanup(ctx);
  }
});

test('弹窗焦点管理：打开聚焦弹窗内、Tab 困住、关闭归还到触发卡片，背景设 inert', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    const card = cardById(root, 'b-k1');
    card.focus();
    assert.equal(document.activeElement, card);
    card.click();
    await tick();
    const panel = root.querySelector('.guwu-detail-panel');
    assert.ok(panel);
    assert.equal(panel.getAttribute('tabindex'), '-1');
    assert.ok(panel.contains(document.activeElement));
    assert.equal(root.querySelector('.guwu-grid').hasAttribute('inert'), true);
    assert.equal(root.querySelector('.guwu-grid').getAttribute('aria-hidden'), 'true');
    assert.equal(root.querySelector('.guwu-undo-bar').hasAttribute('inert'), false);

    const buttons = [...panel.querySelectorAll('button:not([disabled])')];
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    last.focus();
    const forward = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(forward);
    assert.equal(forward.defaultPrevented, true);
    assert.equal(document.activeElement, first);
    const backward = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(backward);
    assert.equal(backward.defaultPrevented, true);
    assert.equal(document.activeElement, last);

    panel.querySelector('.guwu-modal-close').click();
    assert.equal(root.querySelector('.guwu-detail-panel'), null);
    assert.equal(document.activeElement, card);
    assert.equal(root.querySelector('.guwu-grid').hasAttribute('inert'), false);
    assert.equal(root.querySelector('.guwu-grid').hasAttribute('aria-hidden'), false);
  } finally {
    await cleanup(ctx);
  }
});

test('卡片与焦点样式：卡片有手型与键盘焦点框', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'styles', 'belongings.css'), 'utf8');
  assert.match(css, /\.guwu-card\{[^}]*cursor:\s*pointer/);
  assert.match(css, /\.guwu-card:focus-visible\{[^}]*outline:\s*2px solid var\(--guwu-accent\)/);
});

test('表单占位只给示例，不再写规则说明', async () => {
  const ctx = makeContext({ items: [] });
  try {
    await ctx.view.onOpen();
    ctx.view.contentEl.querySelector('.guwu-btn-add').click();
    const panel = ctx.view.contentEl.querySelector('.guwu-form-panel');
    assert.equal(panel.querySelector('input[aria-label="分类"]').getAttribute('placeholder'), '例如：数码');
    assert.equal(panel.querySelector('input[aria-label="转卖售价"]').getAttribute('placeholder'), '例如：800');
  } finally {
    await cleanup(ctx);
  }
});
