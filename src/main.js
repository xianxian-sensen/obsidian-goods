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

    this.addRibbonIcon('archive', '打开归物本', () => this.activateView());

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
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) || workspace.getLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
    return leaf;
  }
}

module.exports = GuwuPlugin;