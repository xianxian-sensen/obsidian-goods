'use strict';

const DUR = Object.freeze({
  press: 60,
  micro: 120,
  shift: 180,
  reveal: 240,
  number: 320,
  statusShadow: 200,
});

const STAGGER = 24;
const STAGGER_LIMIT = 8;

function prefersReducedMotion(win) {
  try {
    const target = win || (typeof window !== 'undefined' ? window : null);
    if (target && typeof target.matchMedia === 'function') {
      return !!target.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
  } catch (_) {
    // 宿主不支持 matchMedia 时按不减少处理
  }
  return false;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

class MotionController {
  constructor(options = {}) {
    const win = options.window || (typeof window !== 'undefined' ? window : null);
    this._win = win;
    this._reducedOverride = options.reducedMotion;
    this._waapiOverride = options.waapi;
    this._now = options.now || (() => {
      if (win && win.performance && typeof win.performance.now === 'function') return win.performance.now();
      return Date.now();
    });
    if (options.raf) this._raf = options.raf;
    else if (win && typeof win.requestAnimationFrame === 'function') this._raf = win.requestAnimationFrame.bind(win);
    else this._raf = (cb) => setTimeout(() => cb(this._now()), 16);
    if (options.cancelRaf) this._caf = options.cancelRaf;
    else if (win && typeof win.cancelAnimationFrame === 'function') this._caf = win.cancelAnimationFrame.bind(win);
    else this._caf = (id) => clearTimeout(id);

    this._anims = new Map();
    this._numbers = new Map();
    this._pending = new Set();
    this._destroyed = false;
  }

  isReduced() {
    return this._reducedOverride !== undefined ? !!this._reducedOverride : prefersReducedMotion(this._win);
  }

  _hasWaapi(el) {
    if (this._waapiOverride === false) return false;
    if (this._waapiOverride === true) return true;
    return !!(el && typeof el.animate === 'function');
  }

  enabled(el) {
    return !this._destroyed && !this.isReduced() && this._hasWaapi(el || {});
  }

  animate(el, keyframes, { duration = DUR.micro, delay = 0, easing = 'ease-out', fill = 'none', replace = true } = {}) {
    if (!el || !this.enabled(el)) return null;
    try {
      let set = this._anims.get(el);
      if (set && replace) {
        for (const old of set) {
          try { old.cancel(); } catch (_) { /* ignore */ }
        }
        set.clear();
      }
      const anim = el.animate(keyframes, { duration, delay, easing, fill });
      if (!set) {
        set = new Set();
        this._anims.set(el, set);
      }
      set.add(anim);
      const cleanup = () => {
        const current = this._anims.get(el);
        if (!current) return;
        current.delete(anim);
        if (!current.size) this._anims.delete(el);
      };
      if (anim && anim.finished && typeof anim.finished.then === 'function') {
        anim.finished.then(cleanup, cleanup);
      } else if (anim) {
        anim.onfinish = cleanup;
      }
      return anim;
    } catch (_) {
      return null;
    }
  }

  wait(anim, fallbackMs = DUR.micro) {
    if (!anim) return Promise.resolve();
    return new Promise((resolve) => {
      const entry = { resolve, timer: null };
      const finish = () => {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = null;
        this._pending.delete(entry);
        if (typeof entry.resolve === 'function') {
          const fn = entry.resolve;
          entry.resolve = null;
          fn();
        }
      };
      entry.timer = setTimeout(finish, fallbackMs + 80);
      this._pending.add(entry);
      if (anim.finished && typeof anim.finished.then === 'function') {
        anim.finished.then(finish, finish);
      }
    });
  }

  rollNumber(key, el, { from = 0, to = 0, format, duration = DUR.number } = {}) {
    this.cancelNumber(key);
    if (!el) return;
    const fmt = typeof format === 'function' ? format : (v) => String(Math.round(v));
    const finalText = fmt(to);
    if (!this.enabled(el) || !Number.isFinite(to) || !Number.isFinite(from) || Math.abs(to - from) < 1e-9 || duration <= 0) {
      el.textContent = finalText;
      return;
    }

    const startTime = this._now();
    el.textContent = fmt(from);
    const token = {};
    const entry = { el, raf: null, token };
    this._numbers.set(key, entry);

    const tick = () => {
      if (this._destroyed) return;
      const current = this._numbers.get(key);
      if (!current || current.token !== token) return;
      const elapsed = this._now() - startTime;
      const t = Math.min(1, elapsed / duration);
      if (t >= 1) {
        el.textContent = finalText;
        this._numbers.delete(key);
        return;
      }
      const eased = easeOutCubic(t);
      el.textContent = fmt(from + (to - from) * eased);
      entry.raf = this._raf(tick);
    };
    entry.raf = this._raf(tick);
  }

  cancelNumber(key) {
    const entry = this._numbers.get(key);
    if (!entry) return;
    if (entry.raf !== null && entry.raf !== undefined) {
      try { this._caf(entry.raf); } catch (_) { /* ignore */ }
    }
    this._numbers.delete(key);
  }

  cancelWithin(root) {
    if (!root) return;
    for (const [el, set] of [...this._anims.entries()]) {
      if (el === root || (typeof root.contains === 'function' && root.contains(el))) {
        for (const anim of set) {
          try { anim.cancel(); } catch (_) { /* ignore */ }
        }
        this._anims.delete(el);
      }
    }
    for (const [key, entry] of [...this._numbers.entries()]) {
      if (entry.el === root || (typeof root.contains === 'function' && root.contains(entry.el))) {
        this.cancelNumber(key);
      }
    }
  }

  cancelAll() {
    this._destroyed = true;
    for (const [, set] of this._anims) {
      for (const anim of set) {
        try { anim.cancel(); } catch (_) { /* ignore */ }
      }
    }
    this._anims.clear();
    for (const key of [...this._numbers.keys()]) this.cancelNumber(key);
    for (const entry of [...this._pending]) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      this._pending.delete(entry);
      if (typeof entry.resolve === 'function') {
        const fn = entry.resolve;
        entry.resolve = null;
        fn();
      }
    }
  }
}

module.exports = {
  DUR,
  STAGGER,
  STAGGER_LIMIT,
  prefersReducedMotion,
  easeOutCubic,
  MotionController,
};