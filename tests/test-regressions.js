/**
 * @file tests/test-regressions.js
 * @desc Regression tests executing real source files in isolated VM sandboxes
 *       for every bug fixed during the harsh-critic audit pass.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL ${name}: ${err.message}`);
  }
}

function loadScriptInContext(relPath, sandbox) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx, { filename: relPath });
  return ctx;
}

function makePiPFactorySandbox(overrides = {}) {
  const onRemovedListeners = [];
  const storageData = {};
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    Date,
    Math,
    Number,
    Set,
    Map,
    Array,
    Object,
    String,
    Promise,
    JSON,
    URL,
    setTimeout,
    clearTimeout,
    navigator: { userAgent: 'Chrome/120.0.0.0' },
    module: { exports: {} },
    exports: {},
    chrome: {
      storage: {
        local: {
          get: async (k) => (typeof k === 'string' ? { [k]: storageData[k] } : { ...storageData }),
          set: async (obj) => Object.assign(storageData, obj),
          remove: async (k) => delete storageData[k]
        },
        sync: {
          get: async () => ({})
        }
      },
      windows: {
        create: async () => ({ id: 42, tabs: [{ id: 100 }] }),
        get: async (id) => ({ id }),
        remove: async () => {},
        onRemoved: {
          addListener: (fn) => onRemovedListeners.push(fn)
        }
      },
      scripting: {
        executeScript: async () => {}
      },
      tabs: {
        sendMessage: async () => {}
      },
      runtime: {
        getURL: (p) => `chrome-extension://test/${p}`,
        lastError: null
      },
      ...overrides
    }
  };
  const ctx = loadScriptInContext('lib/pipFactory.js', sandbox);
  return {
    PiPFactory: ctx.module.exports.PiPFactory,
    onRemovedListeners,
    storageData,
    chrome: sandbox.chrome
  };
}

function makePlayerSandbox(videoOverrides = {}, errorHidden = true) {
  const docListeners = {};
  const videoListeners = {};
  const winListeners = {};
  const errorOverlay = {
    hidden: errorHidden,
    classList: {
      contains: (c) => c === 'hidden' && errorOverlay.hidden,
      add: (c) => {
        if (c === 'hidden') errorOverlay.hidden = true;
      },
      remove: (c) => {
        if (c === 'hidden') errorOverlay.hidden = false;
      }
    },
    setAttribute: () => {},
    focus: () => {}
  };
  const loader = { style: { display: 'none' } };
  const retryBtn = {
    addEventListener: () => {},
    focus: () => {}
  };
  const video = {
    src: '',
    currentTime: 10,
    duration: 100,
    volume: 1,
    muted: false,
    paused: true,
    readyState: 2,
    style: { objectFit: 'contain' },
    seekable: { length: 0, end: () => 0 },
    removeAttribute: () => {},
    load: () => {},
    play: async () => {},
    pause: () => {},
    addEventListener: (evt, fn) => {
      videoListeners[evt] = videoListeners[evt] || [];
      videoListeners[evt].push(fn);
    },
    ...videoOverrides
  };
  const elsMap = {
    player: video,
    loader,
    errorOverlay,
    errorTitle: { textContent: '' },
    errorMessage: { textContent: '' },
    retryBtn
  };
  const timers = new Map();
  let nextTimerId = 1;
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    URL,
    URLSearchParams,
    Date,
    Math,
    Number,
    Set,
    Map,
    Array,
    Object,
    String,
    Promise,
    setTimeout: (fn) => {
      const id = nextTimerId++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    window: {
      location: { search: '?src=https://example.com/video.mp4' },
      addEventListener: (evt, fn) => {
        winListeners[evt] = winListeners[evt] || [];
        winListeners[evt].push(fn);
      }
    },
    document: {
      readyState: 'complete',
      body: { appendChild: () => {} },
      getElementById: (id) => elsMap[id] || null,
      createElement: () => ({
        id: '',
        style: {},
        innerHTML: '',
        setAttribute: () => {},
        appendChild: () => {},
        addEventListener: () => {},
        remove: () => {}
      }),
      addEventListener: (evt, fn) => {
        docListeners[evt] = docListeners[evt] || [];
        docListeners[evt].push(fn);
      },
      removeEventListener: () => {}
    }
  };
  const ctx = loadScriptInContext('player.js', sandbox);
  return { ctx, video, errorOverlay, docListeners, videoListeners, winListeners, timers };
}

function makeContentSandbox() {
  const storageData = {};
  const msgListeners = [];
  const docListeners = {};
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    Date,
    Math,
    Number,
    Set,
    Map,
    Array,
    Object,
    String,
    Promise,
    RegExp,
    JSON,
    URL,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
    NodeFilter: { SHOW_ELEMENT: 1 },
    HTMLVideoElement: class HTMLVideoElement {},
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', backgroundImage: 'none' }),
    chrome: {
      storage: {
        local: {
          get: async () => ({ ...storageData }),
          set: async (o) => Object.assign(storageData, o)
        },
        sync: {
          get: async () => ({})
        },
        onChanged: {
          addListener: () => {},
          removeListener: () => {}
        }
      },
      runtime: {
        sendMessage: async () => ({ success: true, popupWindows: [] }),
        onMessage: {
          addListener: (fn) => msgListeners.push(fn),
          removeListener: () => {}
        },
        connect: () => ({ onDisconnect: { addListener: () => {} }, disconnect: () => {} })
      }
    },
    window: {
      screen: { availWidth: 1920, availHeight: 1080 },
      addEventListener: () => {},
      removeEventListener: () => {},
      documentPictureInPicture: null
    },
    document: {
      body: {
        style: {},
        appendChild: () => {}
      },
      head: { appendChild: () => {} },
      querySelectorAll: () => [],
      getElementById: () => null,
      createElement: () => ({
        style: {},
        dataset: {},
        className: '',
        textContent: '',
        appendChild: () => {},
        remove: () => {}
      }),
      createTreeWalker: () => ({ nextNode: () => null }),
      addEventListener: (evt, fn) => {
        docListeners[evt] = docListeners[evt] || [];
        docListeners[evt].push(fn);
      },
      removeEventListener: () => {}
    }
  };
  const ctx = loadScriptInContext('content.js', sandbox);
  return { ctx, msgListeners, storageData, sandbox };
}

function makeBackgroundSandbox(overrides = {}) {
  const storageWrites = [];
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    importScripts: () => {},
    Date,
    Math,
    Number,
    Set,
    Map,
    Array,
    Object,
    String,
    Promise,
    URL,
    setTimeout,
    clearTimeout,
    chrome: {
      storage: {
        local: {
          get: async () => ({}),
          set: async (payload) => {
            storageWrites.push(payload);
          }
        }
      },
      runtime: {
        onMessage: { addListener: () => {} },
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} },
        getManifest: () => ({ version: '1.1.1' })
      },
      contextMenus: {
        removeAll: async () => {},
        create: (_p, cb) => cb && cb(),
        onClicked: { addListener: () => {} }
      },
      commands: { onCommand: { addListener: () => {} } },
      tabs: {
        onRemoved: { addListener: () => {} },
        onUpdated: { addListener: () => {} },
        sendMessage: async () => {
          throw new Error('Unexpected IPC failure');
        }
      },
      ...overrides
    }
  };
  const ctx = loadScriptInContext('background.js', sandbox);
  return { ctx, storageWrites, chrome: sandbox.chrome };
}

(async () => {
  console.log('\n===========================================');
  console.log('  FullPiP Regression Tests');
  console.log('===========================================\n');

  console.log('[lib/pipFactory.js]');
  await test('invalid chrome.windows.create returns fail and preserves _popupOffsetCounter', async () => {
    const { PiPFactory, chrome } = makePiPFactorySandbox();
    const cases = [null, undefined, {}, { id: NaN }, { id: -1 }];
    for (const badWin of cases) {
      chrome.windows.create = async () => badWin;
      const before = PiPFactory._popupOffsetCounter;
      const res = await PiPFactory.createPopup({ url: 'https://example.com/v.mp4' });
      assert.strictEqual(res.success, false);
      assert.strictEqual(PiPFactory._popupOffsetCounter, before);
      assert.strictEqual(PiPFactory.popupWindows.size, 0);
      assert.strictEqual(PiPFactory._activeSources.size, 0);
    }
  });

  await test('closePopup preserves tracking when chrome.windows.remove throws', async () => {
    const { PiPFactory, chrome } = makePiPFactorySandbox();
    PiPFactory.popupWindows.set(99, { tabId: 1, sourceId: 'src-99', videoUrl: 'https://a/b.mp4' });
    PiPFactory._popupWindowSources.set(99, 'src-99');
    PiPFactory._activeSources.add('src-99');
    chrome.windows.remove = async () => {
      throw new Error('window locked');
    };
    const res = await PiPFactory.closePopup(99);
    assert.strictEqual(res, false);
    assert.strictEqual(PiPFactory.popupWindows.has(99), true);
    assert.strictEqual(PiPFactory._activeSources.has('src-99'), true);
  });

  await test('_onPopupRemoved fires strictly after popupWindows deletion', async () => {
    const { PiPFactory, onRemovedListeners } = makePiPFactorySandbox();
    await new Promise((r) => setTimeout(r, 15));
    PiPFactory.popupWindows.set(77, { tabId: 2, sourceTabId: null });
    PiPFactory._popupWindowSources.set(77, 'src-77');
    PiPFactory._activeSources.add('src-77');
    let sawDeleted = null;
    PiPFactory._onPopupRemoved = (windowId, sourceId) => {
      sawDeleted = !PiPFactory.popupWindows.has(windowId) && sourceId === 'src-77';
    };
    assert.ok(onRemovedListeners.length > 0, 'onRemoved listener registered');
    await onRemovedListeners[0](77);
    assert.strictEqual(sawDeleted, true);
  });

  console.log('\n[content.js]');
  await test('parseMaxPipWindows handles 0, "0", "2", "unlimited", "abc", undefined', () => {
    const { ctx } = makeContentSandbox();
    assert.strictEqual(vm.runInContext('parseMaxPipWindows(0)', ctx), 3);
    assert.strictEqual(vm.runInContext('parseMaxPipWindows("0")', ctx), 3);
    assert.strictEqual(vm.runInContext('parseMaxPipWindows("2")', ctx), 2);
    assert.strictEqual(vm.runInContext('parseMaxPipWindows("unlimited")', ctx), Infinity);
    assert.strictEqual(vm.runInContext('parseMaxPipWindows("abc")', ctx), 3);
    assert.strictEqual(vm.runInContext('parseMaxPipWindows(undefined)', ctx), 3);
  });

  await test('normalizeScaleMode blocks CSS injection and defaults invalid values to normal', () => {
    const { ctx } = makeContentSandbox();
    assert.strictEqual(vm.runInContext('normalizeScaleMode("cover")', ctx), 'cover');
    assert.strictEqual(vm.runInContext('normalizeScaleMode("contain")', ctx), 'contain');
    assert.strictEqual(vm.runInContext('normalizeScaleMode("fill")', ctx), 'fill');
    assert.strictEqual(vm.runInContext('normalizeScaleMode("normal")', ctx), 'normal');
    assert.strictEqual(vm.runInContext('normalizeScaleMode(undefined)', ctx), 'normal');
    assert.strictEqual(
      vm.runInContext('normalizeScaleMode("cover; background:red")', ctx),
      'normal'
    );
  });

  await test('shortcutTrigger fails loudly when explicit req.id is missing', async () => {
    const { msgListeners } = makeContentSandbox();
    assert.ok(msgListeners.length > 0);
    const response = await new Promise((resolve) => {
      msgListeners[0]({ action: 'shortcutTrigger', id: 'does-not-exist' }, {}, resolve);
    });
    assert.strictEqual(response.success, false);
    assert.strictEqual(response.error, 'Media not found');
  });

  await test('shortcutTrigger rejects AUDIO element even when found by id', async () => {
    const { ctx, msgListeners } = makeContentSandbox();
    const audioEl = { tagName: 'AUDIO', isConnected: true, dataset: { pipId: 'aud-1' } };
    ctx.mediaMapRef = vm.runInContext('mediaMap', ctx);
    ctx.mediaMapRef.set('aud-1', audioEl);
    const response = await new Promise((resolve) => {
      msgListeners[0]({ action: 'shortcutTrigger', id: 'aud-1' }, {}, resolve);
    });
    assert.strictEqual(response.success, false);
    assert.strictEqual(response.error, 'Element is not a video');
  });

  await test('launchImagePiP rejects empty imgSrc without calling requestWindow', async () => {
    const { ctx, sandbox } = makeContentSandbox();
    let requestWindowCalled = false;
    sandbox.window.documentPictureInPicture = {
      requestWindow: async () => {
        requestWindowCalled = true;
        return { document: {} };
      }
    };
    const imgTarget = {
      tagName: 'IMG',
      src: '',
      naturalWidth: 0,
      naturalHeight: 0,
      width: { baseVal: {} },
      height: { baseVal: {} },
      getBoundingClientRect: () => ({ width: 0, height: 0 })
    };
    ctx._testTarget = imgTarget;
    vm.runInContext('State.lastRightClickTarget = _testTarget;', ctx);
    const res = await vm.runInContext('launchImagePiP()', ctx);
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'No image source available');
    assert.strictEqual(requestWindowCalled, false);
  });

  await test('contextMenuTrigger forwards launchImagePiP failure instead of lying success', async () => {
    const { ctx, msgListeners, sandbox } = makeContentSandbox();
    sandbox.window.documentPictureInPicture = {
      requestWindow: async () => {
        throw new Error('should not be called');
      }
    };
    vm.runInContext('State.lastRightClickTarget = null;', ctx);
    const response = await new Promise((resolve) => {
      msgListeners[0]({ action: 'contextMenuTrigger', type: 'image' }, {}, resolve);
    });
    assert.strictEqual(response.success, false);
    assert.strictEqual(response.error, 'No element selected');
  });

  await test('closeAllPipWindows isolates observer.disconnect throw from track/window cleanup', () => {
    const { ctx } = makeContentSandbox();
    let trackStopped = false;
    let winClosed = false;
    const pipMap = vm.runInContext('State.pipWindows', ctx);
    pipMap.set('p1', {
      observer: {
        disconnect: () => {
          throw new Error('observer dead');
        }
      },
      stream: {
        getTracks: () => [
          {
            stop: () => {
              trackStopped = true;
            }
          }
        ]
      },
      window: {
        close: () => {
          winClosed = true;
        }
      },
      contentElement: {}
    });
    vm.runInContext('closeAllPipWindows()', ctx);
    assert.strictEqual(trackStopped, true);
    assert.strictEqual(winClosed, true);
    assert.strictEqual(pipMap.size, 0);
  });

  console.log('\n[player.js]');
  await test('ArrowRight handles NaN duration, finite duration, and Infinity live edge', () => {
    const { video, docListeners } = makePlayerSandbox({ currentTime: 10, duration: NaN });
    const keydown = docListeners.keydown[0];
    keydown({ key: 'ArrowRight', preventDefault: () => {} });
    assert.strictEqual(video.currentTime, 15);

    video.duration = 12;
    keydown({ key: 'ArrowRight', preventDefault: () => {} });
    assert.strictEqual(video.currentTime, 12);

    video.duration = Infinity;
    video.currentTime = 20;
    video.seekable = { length: 1, end: () => 22 };
    keydown({ key: 'ArrowRight', preventDefault: () => {} });
    assert.strictEqual(video.currentTime, 22);

    video.currentTime = NaN;
    keydown({ key: 'ArrowRight', preventDefault: () => {} });
    assert.ok(Number.isNaN(video.currentTime));
  });

  await test('showError resets isLoading and cancels pending retryTimerId', () => {
    const { ctx, timers } = makePlayerSandbox();
    vm.runInContext('state.isLoading = true; retryLoad();', ctx);
    assert.strictEqual(timers.size, 1);
    vm.runInContext('showError("DRM", "Protected");', ctx);
    assert.strictEqual(vm.runInContext('state.isLoading', ctx), false);
    assert.strictEqual(timers.size, 0);
  });

  await test('suspend does not overwrite an active DRM/error overlay', () => {
    const { ctx, videoListeners, errorOverlay, timers } = makePlayerSandbox();
    vm.runInContext('showError("DRM-protected video", "EME");', ctx);
    assert.strictEqual(errorOverlay.hidden, false);
    videoListeners.suspend[0]();
    assert.strictEqual(errorOverlay.hidden, false);
    assert.strictEqual(timers.size, 0);
  });

  await test('ArrowLeft ignores NaN currentTime and showPlayOverlay clears isLoading', () => {
    const { ctx, video, docListeners } = makePlayerSandbox({ currentTime: NaN, duration: 100 });
    docListeners.keydown[0]({ key: 'ArrowLeft', preventDefault: () => {} });
    assert.ok(Number.isNaN(video.currentTime));
    vm.runInContext('state.isLoading = true; showPlayOverlay();', ctx);
    assert.strictEqual(vm.runInContext('state.isLoading', ctx), false);
  });

  await test('showPlayOverlay creates keyboard-accessible button, stops Space bubbling, and guards re-entry', async () => {
    const playerHtml = fs.readFileSync(path.join(ROOT, 'player.html'), 'utf8');
    assert.strictEqual(/id="playOverlay"/.test(playerHtml), false);
    assert.strictEqual(/<video[^>]*\bautoplay\b/.test(playerHtml), false);

    let focused = false;
    const createdOverlay = {
      id: '',
      type: '',
      attrs: {},
      listeners: {},
      style: {},
      innerHTML: '',
      setAttribute(k, v) {
        this.attrs[k] = v;
      },
      focus() {
        focused = true;
      },
      appendChild() {},
      addEventListener(evt, fn) {
        this.listeners[evt] = fn;
      },
      remove() {}
    };
    let playCalls = 0;
    const { ctx } = makePlayerSandbox({
      play: async () => {
        playCalls++;
      }
    });
    ctx._overlayMock = createdOverlay;
    vm.runInContext(
      'document.createElement = (tag) => tag === "button" && !_overlayUsed ? (_overlayUsed = true, _overlayMock) : ' +
        '({ style: {}, innerHTML: "", appendChild() {}, addEventListener() {}, remove() {} });',
      Object.assign(ctx, { _overlayUsed: false })
    );
    playCalls = 0;
    vm.runInContext('showPlayOverlay();', ctx);
    assert.strictEqual(createdOverlay.type, 'button');
    assert.strictEqual(createdOverlay.attrs['aria-label'], 'Play video');
    assert.strictEqual(focused, true);
    let stopped = false;
    await createdOverlay.listeners.keydown({
      key: ' ',
      preventDefault: () => {},
      stopPropagation: () => {
        stopped = true;
      }
    });
    assert.strictEqual(stopped, true);
    assert.strictEqual(playCalls, 1);
    // Double-trigger during fade-out must not call play() a second time
    await createdOverlay.listeners.click();
    assert.strictEqual(playCalls, 1);
  });

  console.log('\n[manifest.json & scripts/pack.mjs]');
  await test('manifest.json has no unrecognized _note_* keys and pack.mjs excludes dev/zip/log files', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    const badKeys = Object.keys(manifest).filter((k) => k.startsWith('_'));
    assert.deepStrictEqual(badKeys, []);
    const packSrc = fs.readFileSync(path.join(ROOT, 'scripts/pack.mjs'), 'utf8');
    for (const dir of [
      '.github',
      '.freebuff',
      '.vscode',
      '.idea',
      'scripts',
      'package.json',
      'package-lock.json'
    ]) {
      assert.ok(packSrc.includes(`'${dir}'`), `pack.mjs should exclude ${dir}`);
    }
    assert.ok(packSrc.includes("endsWith('.zip')"), 'pack.mjs should exclude stale *.zip files');
    assert.ok(packSrc.includes("endsWith('.log')"), 'pack.mjs should exclude *.log files');
    assert.ok(packSrc.includes('Array.from(EXCLUDED)'), 'Linux -x should derive from EXCLUDED');
  });

  console.log('\n[popup.js]');
  await test('thumbnail URL regex blocks SVG/JS/malformed schemes and accepts raster/https/blob', () => {
    const popupSrc = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');
    const match = popupSrc.match(
      /const isSafeThumbUrl =\s*trimmedThumb\.length > 0 &&\s*(\/[\s\S]*?\/i)\.test\(trimmedThumb\);/
    );
    assert.ok(match, 'strict thumbnail regex found in popup.js');
    const re = eval(match[1]);
    const check = (val) => {
      const t = typeof val === 'string' ? val.trim() : '';
      return t.length > 0 && re.test(t);
    };
    assert.strictEqual(check('data:image/svg+xml,<svg onload=alert(1)>'), false);
    assert.strictEqual(check('javascript:alert(1)'), false);
    assert.strictEqual(check('https:no-slashes'), false);
    assert.strictEqual(check('   '), false);
    assert.strictEqual(check('  https://example.com/thumb.jpg  '), true);
    assert.strictEqual(check('data:image/png;base64,AAAA'), true);
    assert.strictEqual(check('data:image/webp;base64,BBBB'), true);
    assert.strictEqual(check('blob:https://example.com/1234'), true);
  });

  console.log('\n[background.js]');
  await test('normalizeAudioMode handles all variants cleanly and defaults to mix', () => {
    const { ctx } = makeBackgroundSandbox();
    assert.strictEqual(vm.runInContext('normalizeAudioMode("solo")', ctx), 'solo');
    assert.strictEqual(vm.runInContext('normalizeAudioMode("mute-others")', ctx), 'muteOthers');
    assert.strictEqual(vm.runInContext('normalizeAudioMode("mute_others")', ctx), 'muteOthers');
    assert.strictEqual(vm.runInContext('normalizeAudioMode("muteOthers")', ctx), 'muteOthers');
    assert.strictEqual(vm.runInContext('normalizeAudioMode("mix")', ctx), 'mix');
    assert.strictEqual(vm.runInContext('normalizeAudioMode(null)', ctx), 'mix');
    assert.strictEqual(vm.runInContext('normalizeAudioMode(undefined)', ctx), 'mix');
    assert.strictEqual(vm.runInContext('normalizeAudioMode("unknown")', ctx), 'mix');
  });

  await test('dispatchToContent returns error object on both Error and thrown null', async () => {
    const { ctx, chrome } = makeBackgroundSandbox();
    const res1 = await vm.runInContext('dispatchToContent(1, "ping", {})', ctx);
    assert.strictEqual(res1.success, false);
    assert.strictEqual(res1.error, 'Unexpected IPC failure');

    chrome.tabs.sendMessage = async () => {
      throw null;
    };
    const res2 = await vm.runInContext('dispatchToContent(1, "ping", {})', ctx);
    assert.strictEqual(res2.success, false);
    assert.strictEqual(res2.error, 'Failed to message content script');
  });

  await test('persistSwState and persistAudioState serialize through a single queue', async () => {
    const order = [];
    const { ctx } = makeBackgroundSandbox({
      storage: {
        local: {
          get: async () => ({}),
          set: async (payload) => {
            const label = 'fullpip_swReadyTabs' in payload ? 'sw' : 'audio';
            order.push(`start:${label}`);
            if (label === 'sw') {
              await new Promise((r) => setTimeout(r, 15));
            }
            order.push(`end:${label}`);
          }
        }
      }
    });
    const p1 = vm.runInContext('persistSwState()', ctx);
    const p2 = vm.runInContext('persistAudioState()', ctx);
    await Promise.all([p1, p2]);
    assert.deepStrictEqual(order, ['start:sw', 'end:sw', 'start:audio', 'end:audio']);
  });

  console.log('\n===========================================');
  console.log(`  Results: ${passed}/${passed + failed} passed, ${failed} failed`);
  console.log('===========================================');
  if (failed > 0) process.exit(1);
})();
