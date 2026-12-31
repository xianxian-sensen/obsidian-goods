'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const VIEW_TYPE = 'goods-belongings';
let ribbonCalls = [];
let commands = [];
let settingTabs = [];
let registeredViews = [];

class Plugin {
  constructor(app) {
    this.app = app;
  }
  async loadData() { return null; }
  async saveData() {}
  registerView(type, factory) { registeredViews.push({ type, factory }); }
  addSettingTab(tab) { settingTabs.push(tab); }
  addCommand(cmd) { commands.push(cmd); return cmd; }
  addRibbonIcon(...args) { ribbonCalls.push(args); }
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') {
    return { Plugin, Notice: class {}, ItemView: class {}, setIcon() {}, Modal: class {}, Setting: class {} };
  }
  if (request === './views/belongings') return { BelongingsView: class {}, VIEW_TYPE };
  if (request === './store') return { BelongingsStore: class { close() {} } };
  if (request === './settings') return { normalizeSettings: (x) => x || {}, GuwuSettingTab: class {} };
  return originalLoad.apply(this, arguments);
};
const GuwuPlugin = require('../src/main.js');
Module._load = originalLoad;

function makeWorkspace({ leaves = [], isMobile = false, leftCollapsed = true, rightCollapsed = true } = {}) {
  const calls = { getLeaf: [], getRightLeaf: [], revealed: [], detached: [], collapsed: [] };
  const rootSplit = { kind: 'root' };
  const leftSplit = {
    collapsed: leftCollapsed,
    collapse() { this.collapsed = true; calls.collapsed.push('left'); },
  };
  const rightSplit = {
    collapsed: rightCollapsed,
    collapse() { this.collapsed = true; calls.collapsed.push('right'); },
  };
  const created = {
    state: null,
    async setViewState(state) { this.state = state; },
    getRoot() { return rootSplit; },
  };
  const workspace = {
    rootSplit,
    leftSplit,
    rightSplit,
    getLeavesOfType(type) { return type === VIEW_TYPE ? leaves : []; },
    getLeaf(arg) {
      calls.getLeaf.push(arg);
      return created;
    },
    getRightLeaf(arg) {
      calls.getRightLeaf.push(arg);
      throw new Error('不应调用 getRightLeaf');
    },
    async revealLeaf(leaf) { calls.revealed.push(leaf); },
    detachLeavesOfType() {},
  };
  return { workspace, calls, created, rootSplit, leftSplit, rightSplit, isMobile };
}

function makeApp(workspace, isMobile = false) {
  return { vault: {}, workspace, isMobile };
}

test('入口只注册命令，不注册侧边栏图标', async () => {
  ribbonCalls = []; commands = []; settingTabs = []; registeredViews = [];
  const { workspace } = makeWorkspace();
  const plugin = new GuwuPlugin(makeApp(workspace));
  await plugin.onload();
  assert.equal(ribbonCalls.length, 0);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].id, 'open-belongings');
  assert.equal(registeredViews[0].type, VIEW_TYPE);
});

test('activateView 在主工作区新建独立标签页，而非右侧边栏', async () => {
  const { workspace, calls, created } = makeWorkspace();
  const plugin = new GuwuPlugin(makeApp(workspace));
  const leaf = await plugin.activateView();
  assert.equal(leaf, created);
  assert.deepEqual(calls.getLeaf, ['tab']);
  assert.equal(calls.getRightLeaf.length, 0);
  assert.deepEqual(created.state, { type: VIEW_TYPE, active: true });
  assert.equal(calls.revealed[0], created);
});

test('旧版本遗留在侧边栏的视图会被移除，改为在主工作区新开标签页', async () => {
  const sidebarRoot = { kind: 'right-split' };
  const stale = {
    state: null,
    async setViewState() {},
    getRoot() { return sidebarRoot; },
    detach() { calls.detached.push(stale); },
  };
  const { workspace, calls, created, rootSplit } = makeWorkspace({ leaves: [stale] });
  const plugin = new GuwuPlugin(makeApp(workspace));
  const leaf = await plugin.activateView();
  assert.notEqual(leaf, stale);
  assert.equal(leaf, created);
  assert.deepEqual(calls.detached, [stale]);
  assert.deepEqual(calls.getLeaf, ['tab']);
  assert.equal(stale.state, null);
  assert.equal(created.getRoot(), rootSplit);
});

test('已有主工作区标签页时直接定位复用它', async () => {
  const { workspace, calls, rootSplit } = makeWorkspace();
  const existing = { state: null, async setViewState() {}, getRoot() { return rootSplit; } };
  workspace.getLeavesOfType = (type) => (type === VIEW_TYPE ? [existing] : []);
  const plugin = new GuwuPlugin(makeApp(workspace));
  const leaf = await plugin.activateView();
  assert.equal(leaf, existing);
  assert.equal(calls.getLeaf.length, 0);
  assert.equal(calls.getRightLeaf.length, 0);
  assert.equal(calls.revealed[0], existing);
});

test('移动端打开时收起展开的左右抽屉，让独立标签页占满主工作区', async () => {
  const { workspace, calls } = makeWorkspace({ leftCollapsed: false, rightCollapsed: false });
  const plugin = new GuwuPlugin(makeApp(workspace, true));
  await plugin.activateView();
  assert.deepEqual(calls.collapsed, ['left', 'right']);
});
