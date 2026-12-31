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
const obsidianMock = {
  ItemView: MockItemView,
  Modal: MockModal,
  Notice: MockNotice,
  setIcon: mockSetIcon,
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') return obsidianMock;
  return originalLoad.call(this, request, parent, isMain);
};

const M = require('../src/model/belongings');
const { serializeItem, DATA_PATH, BelongingsStore, parseBelongings } = require('../src/store');
const { normalizeSettings, moneyText } = require('../src/settings');
const { BelongingsView } = require('../src/views/belongings');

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

function makeContext({ items = [], settings = {}, themeDark = false } = {}) {
  document.body.className = themeDark ? 'theme-dark' : 'theme-light';
  const vault = new FakeVault();
  if (items.length) {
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
    assert.equal(ctx.view.contentEl.querySelector('.guwu-slogan').textContent, '归物本 — NOTHING MORE, NOTHING LESS');
    assert.deepEqual(kpiValues(ctx.view.contentEl), ['0件', '¥0', '¥0.00', '0件 · ¥0']);

    const chips = [...ctx.view.contentEl.querySelectorAll('.guwu-chip')];
    assert.equal(chips.length, 6);
    assert.equal(chips[0].classList.contains('on'), true);
    assert.deepEqual(chips.map((c) => c.textContent), ['全部0', '资产0', '使用中0', '闲置0', '已转卖0', '已丢弃0']);

    assert.ok(ctx.view.contentEl.querySelector('.guwu-search-input'));
    assert.equal(ctx.view.contentEl.querySelector('.guwu-select').options.length, 1);
    assert.equal(ctx.view.contentEl.querySelectorAll('.guwu-sort-btn').length, 3);
    assert.equal(ctx.view.contentEl.querySelector('.guwu-btn-add').textContent, '＋ 记一笔');

    assert.equal(ctx.view.contentEl.querySelector('.guwu-empty-title').textContent, '这里还没有物品');
    assert.equal(ctx.view.contentEl.querySelector('.guwu-empty-text').textContent, '点「记一笔」登记第一个物品');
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
    assert.ok(soldCard.querySelector('.guwu-card-meta-left').textContent.includes('→ 2025-11-20'));
    assert.equal(soldCard.querySelector('.guwu-card-meta-right').textContent, '售出 ¥1,500');

    const droppedCard = cardById(root, 'b-d1');
    assert.equal(droppedCard.classList.contains('off'), true);
    assert.equal(droppedCard.querySelector('.guwu-card-meta-right').textContent, '已丢弃');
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
    assert.equal(root.querySelector('.guwu-slogan').textContent, '归物本 — 1 件在列 · FILTERED VIEW');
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
    assert.equal(root.querySelector('.guwu-slogan').textContent, '归物本 — 2 件在列 · FILTERED VIEW');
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
    assert.equal(root.querySelector('.guwu-slogan').textContent, '归物本 — 1 件在列 · FILTERED VIEW');
    assert.equal(clearBtn.hidden, false);

    clearBtn.click();
    assert.equal(input.value, '');
    assert.equal(cardIds(root).length, 4);
    assert.equal(clearBtn.hidden, true);
    assert.equal(root.querySelector('.guwu-slogan').textContent, '归物本 — NOTHING MORE, NOTHING LESS');

    input.value = '不存在的东西';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(root.querySelector('.guwu-empty-title').textContent, '没有符合条件的物品');
    assert.equal(root.querySelector('.guwu-empty-text').textContent, '换个筛选条件，或清除搜索');
    assert.equal(cardIds(root).length, 0);
    assert.equal(root.querySelector('.guwu-grid').classList.contains('is-empty'), true);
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
    assert.equal(root.querySelector('.guwu-slogan').textContent, '归物本 — 1 件在列 · FILTERED VIEW');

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

test('最小记一笔：弹窗提交后落盘 记录/归物.md 并刷新卡片', async () => {
  notices.length = 0;
  const ctx = makeContext({ items: [], settings: { defaultStatus: '闲置' } });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    root.querySelector('.guwu-btn-add').click();

    const modal = document.querySelector('.guwu-quick-add');
    assert.ok(modal);
    modal.querySelector('input[aria-label="名称"]').value = '机械键盘';
    modal.querySelector('input[aria-label="原价"]').value = '599';
    modal.querySelector('input[aria-label="分类"]').value = '数码';
    const form = modal.querySelector('form');
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    await tick();

    assert.equal(ctx.vault.files.has(DATA_PATH), true);
    const parsed = parseBelongings(ctx.vault.files.get(DATA_PATH).content);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].name, '机械键盘');
    assert.equal(parsed.items[0].purchase_price, 599);
    assert.equal(parsed.items[0].category, '数码');
    assert.equal(parsed.items[0].current_status, '闲置');
    assert.equal(root.querySelectorAll('.guwu-card').length, 1);
    assert.equal(root.querySelector('.guwu-card-name').textContent, '机械键盘');
    assert.equal(document.querySelector('.guwu-quick-add'), null);
    assert.deepEqual(notices, ['已记一笔']);
  } finally {
    await cleanup(ctx);
  }
});

test('外部改动：自动重载渲染；外部坏文件显示行号错误并保留旧卡片', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;

    const two = [fixtureItems()[0], fixtureItems()[2], fixtureItems()[3]];
    ctx.vault.externalWrite(DATA_PATH, fileWith(two));
    await tick();
    await tick();
    assert.equal(root.querySelectorAll('.guwu-card').length, 3);
    assert.equal(root.querySelector('.guwu-error').hidden, true);

    const bad = '# 归物\n\n- 坏块 <!-- 归物:b-bad -->\n  - 原价：abc\n';
    ctx.vault.externalWrite(DATA_PATH, bad);
    await tick();
    await tick();
    assert.equal(root.querySelector('.guwu-error').hidden, false);
    assert.ok(root.querySelector('.guwu-error-text').textContent.includes('第 4 行'));
    assert.equal(root.querySelectorAll('.guwu-card').length, 3);
    assert.equal(root.querySelector('.guwu-error-reload').textContent, '重新加载');
  } finally {
    await cleanup(ctx);
  }
});

test('主题与金额单位：data-theme 跟设置/宿主切换，元后缀贯通 KPI 与卡片', async () => {
  const ctx = makeContext({ items: fixtureItems(), settings: { theme: 'auto', amountUnit: '元' }, themeDark: true });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl.querySelector('.guwu-root');
    assert.equal(root.getAttribute('data-theme'), 'dark');
    assert.equal(kpiValues(ctx.view.contentEl)[1], '4,598元');
    assert.equal(cardById(ctx.view.contentEl, 'b-k1').querySelector('.guwu-card-price').textContent, '599元');
    const expectedDaily = moneyText(M.dailyCost(fixtureItems()[0], '2026-12-31'), '元', { daily: true });
    assert.equal(cardById(ctx.view.contentEl, 'b-k1').querySelector('.guwu-card-meta-right').textContent, '日均 ' + expectedDaily);

    ctx.plugin.settings = { ...ctx.plugin.settings, theme: 'light' };
    ctx.view.refreshSettings();
    assert.equal(root.getAttribute('data-theme'), 'light');
  } finally {
    await cleanup(ctx);
  }
});

test('设置默认状态筛选与默认排序：打开视图时生效', async () => {
  const ctx = makeContext({ items: fixtureItems(), settings: { defaultFilter: '已转卖', defaultSort: 'price' } });
  try {
    await ctx.view.onOpen();
    const root = ctx.view.contentEl;
    assert.equal(root.querySelector('.guwu-hero-title').textContent, '已转卖');
    assert.deepEqual(cardIds(root), ['b-s1']);
  } finally {
    await cleanup(ctx);
  }
});

test('onClose：清理监听与 DOM，关闭后再外部改动不报错', async () => {
  const ctx = makeContext({ items: fixtureItems() });
  await ctx.view.onOpen();
  assert.equal(ctx.vault.listeners.get('modify').size, 1);
  await ctx.view.onClose();
  assert.equal(ctx.vault.listeners.get('modify').size, 0);
  ctx.vault.externalWrite(DATA_PATH, fileWith([fixtureItems()[0]]));
  await tick();
  assert.equal(ctx.view.contentEl.childNodes.length, 0);
  ctx.store.close();
  ctx.view.contentEl.remove();
  document.body.innerHTML = '';
});