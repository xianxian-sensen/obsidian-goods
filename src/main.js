'use strict';

const { Plugin } = require('obsidian');
const { BelongingsView, VIEW_TYPE } = require('./views/belongings');
const { BelongingsStore } = require('./store');
const { normalizeSettings, GuwuSettingTab } = require('./settings');

class GuwuPlugin extends Plugin {
  async onload() {
    this.settings = normalizeSettings(await this.loadData());
    this.store = new BelongingsStore({ vault: this.app.vault });

    this.registerView(VIEW_TYPE, (leaf) => new BelongingsView(leaf, this));
    this.addSettingTab(new GuwuSettingTab(this.app, this));

    this.addCommand({
      id: 'open-belongings',
      name: 'goods：打开归物本',
      callback: () => this.activateView(),
    });
  }

  onunload() {
    if (this.store && typeof this.store.close === 'function') this.store.close();
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.refreshViews();
  }

  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const view = leaf && leaf.view;
      if (view && typeof view.refreshSettings === 'function') view.refreshSettings();
    }
  }

  async activateView() {
    const workspace = this.app.workspace;
    const isMainLeaf = (leaf) => {
      if (!leaf) return false;
      // 主工作区的根是 rootSplit；侧边栏（含移动端抽屉）的根是 leftSplit/rightSplit
      if (typeof leaf.getRoot === 'function' && workspace.rootSplit) {
        try {
          return leaf.getRoot() === workspace.rootSplit;
        } catch (e) {
          return true;
        }
      }
      return true;
    };
    const leaves = workspace.getLeavesOfType(VIEW_TYPE);
    let leaf = leaves.find(isMainLeaf) || null;
    if (!leaf) {
      // 旧版本或恢复布局遗留在侧边栏里的视图直接移除，不在侧边栏复用
      for (const stale of leaves) {
        if (!isMainLeaf(stale) && typeof stale.detach === 'function') stale.detach();
      }
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    if (this.app.isMobile) {
      for (const dock of [workspace.leftSplit, workspace.rightSplit]) {
        try {
          if (dock && dock.collapsed === false && typeof dock.collapse === 'function') dock.collapse();
        } catch (e) { /* 忽略抽屉收起失败 */ }
      }
    }
    workspace.revealLeaf(leaf);
    return leaf;
  }
}

module.exports = GuwuPlugin;