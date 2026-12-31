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

function makeWorkspace({ leaves = [] } = {}) {
  const calls = { getLeaf: [], getRightLeaf: [], revealed: [] };
  const created = {
    state: null,
    async setViewState(state) { this.state = state; },
  };
  const workspace = {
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
  return { workspace, calls, created };
}

test('入口只注册命令，不注册侧边栏图标', async () => {
  ribbonCalls = []; commands = []; settingTabs = []; registeredViews = [];
  const { workspace } = makeWorkspace();
  const plugin = new GuwuPlugin({ vault: {}, workspace });
  await plugin.onload();
  assert.equal(ribbonCalls.length, 0);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].id, 'open-belongings');
  assert.equal(registeredViews[0].type, VIEW_TYPE);
});

test('activateView 在主工作区新建独立标签页，而非右侧边栏', async () => {
  const { workspace, calls, created } = makeWorkspace();
  const plugin = new GuwuPlugin({ vault: {}, workspace });
  const leaf = await plugin.activateView();
  assert.equal(leaf, created);
  assert.deepEqual(calls.getLeaf, [true]);
  assert.equal(calls.getRightLeaf.length, 0);
  assert.deepEqual(created.state, { type: VIEW_TYPE, active: true });
  assert.equal(calls.revealed[0], created);
});

test('已有标签页时直接定位复用它', async () => {
  const existing = { state: null, async setViewState() {} };
  const { workspace, calls } = makeWorkspace({ leaves: [existing] });
  const plugin = new GuwuPlugin({ vault: {}, workspace });
  const leaf = await plugin.activateView();
  assert.equal(leaf, existing);
  assert.equal(calls.getLeaf.length, 0);
  assert.equal(calls.getRightLeaf.length, 0);
  assert.equal(calls.revealed[0], existing);
});
