window.__TT_LOCK_GUNS__ = false;
window.__TT_IN_MAZE__ = false;
window.__TT_COORD_MODE__ = "SCREEN";
window.__TT_LOCAL_IS_MEMBER__ = false;
window.__TT_SINGLE_LOCAL_FROZEN__ = false;
window.__TT_FREEZE_ALL_LOCAL__ = false;
window.__TT_FROZEN_SLOTS__ = [false, false, false];
window.__TT_LOCAL_FROZEN_PIDS__ = new Set();
window.__TT_LOCAL_OUT_PIDS__ = new Set();
window.__TT_LOCAL_PLAYER_COUNT__ = 0;
window.__TT_LOCAL_GUN_LOCK_PIDS__ = new Set();
window.__TT_TANK_ROLES__ = {};
window.__TT_OVERHEAD_LABELS__ = {};
window.__TT_CHAOS_END__ = false;

const P1_MOVE = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const P2_MOVE = ["KeyW", "KeyA", "KeyS", "KeyD"];
const ALL_MOVE = [...P1_MOVE, ...P2_MOVE];
const ALL_SHOOT_CODES = [
  "Space", "KeyQ", "KeyM", "Enter", "NumpadEnter",
  "KeyE", "KeyF", "KeyZ", "KeyX", "KeyC", "KeyV",
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "Slash", "Period"
];
const ANTI_AFK_ROTATE_KCS = new Set([37, 39, 65, 68]);

const ARROW_KEYCODES = new Set([37, 38, 39, 40]);
const WASD_KEYCODES = new Set([87, 65, 83, 68]);
const SHOOT_KEYCODES = new Set([32, 81, 77, 13, 69, 70, 90, 88, 67, 86, 16, 17, 191, 190]);
const CHAOS_KEYCODES = new Set([37, 38, 39, 40, 87, 65, 83, 68, 32, 77, 81]);

const KEY_CODE_MAP = {
  " ": 32,
  Space: 32,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  KeyW: 87, w: 87,
  KeyA: 65, a: 65,
  KeyS: 83, s: 83,
  KeyD: 68, d: 68,
  KeyM: 77, m: 77,
  KeyQ: 81, q: 81
};

let cachedRect = { left: 0, top: 0, width: 1000, height: 700 };
let lastBridgeTryAt = 0;
let isDispatchingSynthetic = false;

// Anti-AFK micro-wiggle state for OUT tanks (90ms alternating rotate every 6s, normal speed)
const ANTI_AFK_INTERVAL_MS = 6000;
const ANTI_AFK_DURATION_MS = 90;
const antiAfkStateByPid = new Map();
let antiAfkHeldKeys = [];
let lastMouseClientX = null;
let lastMouseClientY = null;

window.addEventListener("mousemove", (e) => {
  if (e && e.isTrusted && typeof e.clientX === "number" && typeof e.clientY === "number") {
    lastMouseClientX = e.clientX;
    lastMouseClientY = e.clientY;
  }
}, true);

function isTypingInChat() {
  const ae = document.activeElement;
  return Boolean(ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable));
}

function sendKey(key, code, type) {
  const kc = KEY_CODE_MAP[code] || KEY_CODE_MAP[key] || 0;
  isDispatchingSynthetic = true;
  try {
    const makeEv = () => {
      const ev = new KeyboardEvent(type, {
        key,
        code,
        keyCode: kc,
        which: kc,
        bubbles: true,
        cancelable: true
      });
      if (kc && ev.keyCode !== kc) {
        try { Object.defineProperty(ev, "keyCode", { get: () => kc }); } catch (e) {}
        try { Object.defineProperty(ev, "which", { get: () => kc }); } catch (e) {}
      }
      return ev;
    };
    window.dispatchEvent(makeEv());
    document.dispatchEvent(makeEv());
  } finally {
    isDispatchingSynthetic = false;
  }
}

function releaseKeys(codes) {
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    const key = code.startsWith("Key") ? code.slice(3).toLowerCase() : (code === "Space" ? " " : code);
    sendKey(key, code, "keyup");
  }
}

function getAntiAfkDir(pid) {
  if (!window.__TT_IN_MAZE__ || window.__TT_CHAOS_END__) return 0;
  const id = String(pid);
  if (!window.__TT_LOCAL_OUT_PIDS__.has(id)) return 0;
  const st = antiAfkStateByPid.get(id);
  if (st && st.endAt > 0 && performance.now() < st.endAt) {
    return st.dir;
  }
  return 0;
}

function stopAntiAfkKeys(mazeGame) {
  if (antiAfkHeldKeys.length > 0) {
    releaseKeys(antiAfkHeldKeys);
    antiAfkHeldKeys = [];

    const kb = mazeGame?.input?.keyboard;
    if (kb && kb._keys) {
      for (const kc of ANTI_AFK_ROTATE_KCS) {
        const k = kb._keys[kc];
        if (k) {
          k.isDown = false;
          k.justDown = false;
          k.repeats = 0;
        }
      }
    }
  }
}

function stepAntiAfkWiggle(localTankByPid, mazeGame) {
  if (!window.__TT_IN_MAZE__ || window.__TT_CHAOS_END__ || window.__TT_LOCAL_OUT_PIDS__.size === 0) {
    stopAntiAfkKeys(mazeGame);
    antiAfkStateByPid.clear();
    return;
  }

  const pNow = performance.now();
  const allLocalAreOut = window.__TT_LOCAL_PLAYER_COUNT__ > 0 &&
    window.__TT_LOCAL_OUT_PIDS__.size >= window.__TT_LOCAL_PLAYER_COUNT__;

  for (const pid of antiAfkStateByPid.keys()) {
    if (!window.__TT_LOCAL_OUT_PIDS__.has(pid)) {
      antiAfkStateByPid.delete(pid);
    }
  }

  let anyActivePulse = false;

  for (const pid of window.__TT_LOCAL_OUT_PIDS__) {
    let st = antiAfkStateByPid.get(pid);
    if (!st) {
      st = {
        nextAt: pNow + 3500 + Math.random() * 1200,
        endAt: 0,
        dir: 1
      };
      antiAfkStateByPid.set(pid, st);
    }

    if (st.endAt === 0 && pNow >= st.nextAt) {
      st.dir = -st.dir;
      st.endAt = pNow + ANTI_AFK_DURATION_MS;
      st.nextAt = pNow + ANTI_AFK_INTERVAL_MS;

      if (allLocalAreOut && !isTypingInChat()) {
        stopAntiAfkKeys(mazeGame);
        const pulseKeys = st.dir < 0 ? ["ArrowLeft", "KeyA"] : ["ArrowRight", "KeyD"];
        for (let i = 0; i < pulseKeys.length; i++) {
          const code = pulseKeys[i];
          const key = code.startsWith("Key") ? code.slice(3).toLowerCase() : code;
          sendKey(key, code, "keydown");
        }
        antiAfkHeldKeys = pulseKeys;

        const canvas = mazeGame?.canvas || document.querySelector("canvas");
        if (canvas) {
          const r = canvas.getBoundingClientRect();
          const baseX = (lastMouseClientX !== null && lastMouseClientX >= r.left && lastMouseClientX <= r.right)
            ? lastMouseClientX
            : (r.left + r.width * 0.5);
          const baseY = (lastMouseClientY !== null && lastMouseClientY >= r.top && lastMouseClientY <= r.bottom)
            ? lastMouseClientY
            : (r.top + r.height * 0.5);
          isDispatchingSynthetic = true;
          try {
            canvas.dispatchEvent(new MouseEvent("mousemove", {
              clientX: Math.round(baseX + st.dir * 4),
              clientY: Math.round(baseY),
              bubbles: true
            }));
          } finally {
            isDispatchingSynthetic = false;
          }
        }
      }
    }

    if (st.endAt > 0 && pNow >= st.endAt) {
      st.endAt = 0;
      const tank = localTankByPid.get(pid);
      if (tank) {
        if (typeof tank.setLeft === "function") tank.setLeft(false); else tank.left = false;
        if (typeof tank.setRight === "function") tank.setRight(false); else tank.right = false;
        if (typeof tank.setLocked === "function") tank.setLocked(true); else tank.locked = true;
        tank.speed = 0;
        tank.rotationSpeed = 0;
      }
    }

    if (st.endAt > 0 && pNow < st.endAt) {
      anyActivePulse = true;
    }
  }

  if (!anyActivePulse && antiAfkHeldKeys.length > 0) {
    stopAntiAfkKeys(mazeGame);
  }
}

// Smooth 60 FPS overhead label state (supports highlighted WINNER! celebration label)
const labelNodesByPid = new Map();
const matchedBaseNodeByPid = new Map();
const matchedWorldPosByPid = new Map();
let overheadLayerEl = null;

function ensureOverheadLayer() {
  if (overheadLayerEl && overheadLayerEl.isConnected) return overheadLayerEl;
  overheadLayerEl = document.getElementById("tt-maze-overhead-layer");
  if (!overheadLayerEl && document.body) {
    overheadLayerEl = document.createElement("div");
    overheadLayerEl.id = "tt-maze-overhead-layer";
    overheadLayerEl.style.cssText = "position:fixed; inset:0; pointer-events:none; z-index:2147483645; overflow:hidden;";
    document.body.appendChild(overheadLayerEl);
  }
  return overheadLayerEl;
}

function updateSmoothOverheadLabelsLive(mazeGame) {
  const labelsMap = window.__TT_OVERHEAD_LABELS__ || {};
  const activePids = new Set();

  if (window.__TT_IN_MAZE__ && !window.__TT_CHAOS_END__ && mazeGame) {
    const layer = ensureOverheadLayer();
    const canvas = mazeGame.canvas || document.querySelector("canvas");
    if (canvas) cachedRect = canvas.getBoundingClientRect();
    const scaleX = mazeGame.width ? (cachedRect.width / mazeGame.width) : 1;
    const scaleY = mazeGame.height ? (cachedRect.height / mazeGame.height) : 1;

    if (layer) {
      const pids = Object.keys(labelsMap);
      for (let i = 0; i < pids.length; i++) {
        const pid = pids[i];
        const info = labelsMap[pid];
        if (!info || !info.text) continue;

        let gx = null;
        let gy = null;
        const baseNode = matchedBaseNodeByPid.get(pid);
        if (baseNode && baseNode.visible !== false && baseNode.alive !== false && baseNode.exists !== false) {
          const pos = getWorldPos(baseNode, mazeGame);
          gx = pos.gx;
          gy = pos.gy;
        } else {
          const wp = matchedWorldPosByPid.get(pid);
          if (wp && cachedWorldTransform.s > 0) {
            gx = cachedWorldTransform.s * wp.x + cachedWorldTransform.ox;
            gy = cachedWorldTransform.s * wp.y + cachedWorldTransform.oy;
          }
        }

        if (gx === null || gy === null || Number.isNaN(gx) || Number.isNaN(gy)) continue;

        const isWinnerLabel = info.text === "WINNER!";
        const sx = cachedRect.left + gx * scaleX;
        const sy = cachedRect.top + gy * scaleY - (isWinnerLabel ? 32 : 28);
        if (sx < -100 || sy < -100) continue;

        activePids.add(pid);
        let el = labelNodesByPid.get(pid);
        if (!el || !el.isConnected) {
          el = document.createElement("div");
          el.className = "tt-font tt-outline-sm";
          el.style.cssText =
            "position:fixed; left:0; top:0; pointer-events:none; will-change:transform;" +
            "font-size:11px; font-weight:900; white-space:nowrap;";
          layer.appendChild(el);
          labelNodesByPid.set(pid, el);
        }

        if (el.__lastText !== info.text) {
          el.textContent = info.text;
          el.__lastText = info.text;
        }
        if (el.__lastColor !== info.color) {
          el.style.color = info.color;
          el.__lastColor = info.color;
        }
        if (el.__lastWinner !== isWinnerLabel) {
          el.style.fontSize = isWinnerLabel ? "14px" : "11px";
          el.style.filter = isWinnerLabel ? "drop-shadow(0 0 6px rgba(255, 215, 0, 0.95))" : "";
          el.__lastWinner = isWinnerLabel;
        }

        el.style.transform = `translate3d(${sx.toFixed(2)}px, ${sy.toFixed(2)}px, 0) translateX(-50%)`;
      }
    }
  }

  for (const [pid, el] of labelNodesByPid.entries()) {
    if (!activePids.has(pid)) {
      if (el && el.parentNode) el.parentNode.removeChild(el);
      labelNodesByPid.delete(pid);
    }
  }
}

// 1. Bridge ClientManager.getClient() if TTEval is present
function getTTClient(now) {
  if (typeof window.__TT_GET_CLIENT__ === "function") {
    try { return window.__TT_GET_CLIENT__(); } catch (e) {}
  }
  if (!lastBridgeTryAt || now - lastBridgeTryAt >= 500) {
    lastBridgeTryAt = now;
    try {
      const evalFn = (typeof TTEval === "function") ? TTEval : window.TTEval;
      if (typeof evalFn === "function") {
        evalFn("window.__TT_GET_CLIENT__ = function() { return ClientManager.getClient(); };");
      }
    } catch (e) {}
    if (typeof window.__TT_GET_CLIENT__ === "function") {
      try { return window.__TT_GET_CLIENT__(); } catch (e) {}
    }
  }
  return null;
}

function isBotOrLaika(pid, username, tankObj, playerState) {
  if (tankObj && (tankObj.isBot || tankObj.bot || tankObj.ai || tankObj.isAI)) return true;
  if (playerState && (playerState.isBot || playerState.bot || playerState.ai || playerState.isAI || playerState.getAI?.())) return true;
  const u = String(username || "").trim().toLowerCase();
  const p = String(pid || "").trim().toLowerCase();
  if (u === "laika" || /^laika[\s_\-\d]*$/i.test(u)) return true;
  if (p.includes("laika") || p.startsWith("bot") || p.startsWith("ai_") || p.startsWith("ai-")) return true;
  return false;
}

function extractIdList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String);
  if (raw instanceof Set) return Array.from(raw).map(String);
  if (typeof raw === "object") {
    const vals = Object.values(raw);
    if (vals.length > 0 && (typeof vals[0] === "string" || typeof vals[0] === "number")) {
      return vals.map(String);
    }
    return Object.keys(raw).map(String);
  }
  return [];
}

function isDirectCanvasTarget(e) {
  return Boolean(e && e.target && e.target.tagName === "CANVAS");
}

function useFallbackDOMBlocks() {
  return window.__TT_COORD_MODE__ !== "WORLD";
}

function shouldBlockCode(code, key) {
  if (isDispatchingSynthetic) return false;
  if (!window.__TT_IN_MAZE__ || !window.__TT_LOCAL_IS_MEMBER__ || window.__TT_CHAOS_END__) return false;
  if (window.__TT_SINGLE_LOCAL_FROZEN__ && ALL_MOVE.includes(code)) return true;
  if (window.__TT_LOCK_GUNS__ && (ALL_SHOOT_CODES.includes(code) || key === " ")) return true;
  if (!useFallbackDOMBlocks()) return false;
  if (window.__TT_FREEZE_ALL_LOCAL__ && ALL_MOVE.includes(code)) return true;
  if (window.__TT_FROZEN_SLOTS__[0] && P1_MOVE.includes(code)) return true;
  if (window.__TT_FROZEN_SLOTS__[1] && P2_MOVE.includes(code)) return true;
  return false;
}

function shouldBlockKeyCode(kc) {
  if (isDispatchingSynthetic) return false;
  if (!window.__TT_IN_MAZE__ || !window.__TT_LOCAL_IS_MEMBER__ || window.__TT_CHAOS_END__) return false;
  if (window.__TT_SINGLE_LOCAL_FROZEN__ && (ARROW_KEYCODES.has(kc) || WASD_KEYCODES.has(kc))) return true;
  if (window.__TT_LOCK_GUNS__ && SHOOT_KEYCODES.has(kc)) return true;
  if (!useFallbackDOMBlocks()) return false;
  if (window.__TT_FREEZE_ALL_LOCAL__ && (ARROW_KEYCODES.has(kc) || WASD_KEYCODES.has(kc))) return true;
  if (window.__TT_FROZEN_SLOTS__[0] && ARROW_KEYCODES.has(kc)) return true;
  if (window.__TT_FROZEN_SLOTS__[1] && WASD_KEYCODES.has(kc)) return true;
  return false;
}

["keydown", "keypress"].forEach((evtType) => {
  window.addEventListener(evtType, (e) => {
    if (isDispatchingSynthetic) return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
    if (shouldBlockCode(e.code, e.key)) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);
});

["mousedown", "pointerdown", "mouseup", "pointerup", "click", "contextmenu"].forEach((evtName) => {
  window.addEventListener(evtName, (e) => {
    if (isDispatchingSynthetic) return;
    if (!window.__TT_IN_MAZE__ || !window.__TT_LOCAL_IS_MEMBER__ || window.__TT_CHAOS_END__ || !useFallbackDOMBlocks()) return;
    const lockMouseClick = window.__TT_LOCK_GUNS__ || window.__TT_FROZEN_SLOTS__[2] || window.__TT_FREEZE_ALL_LOCAL__;
    if (lockMouseClick && isDirectCanvasTarget(e)) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);
});

["mousemove", "pointermove"].forEach((evtName) => {
  window.addEventListener(evtName, (e) => {
    if (isDispatchingSynthetic) return;
    if (!window.__TT_IN_MAZE__ || !window.__TT_LOCAL_IS_MEMBER__ || window.__TT_CHAOS_END__ || !useFallbackDOMBlocks()) return;
    if ((window.__TT_FROZEN_SLOTS__[2] || window.__TT_FREEZE_ALL_LOCAL__) && isDirectCanvasTarget(e)) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);
});

// =========================================================================
// Round-End Dying Method: Exact 180ms Autopilot Cycle (Runs after 5s Celebration)
// =========================================================================
let autopilotInterval = null;
let autopilotTurnDir = 0; // -1 left, 1 right, 0 none
let autopilotShootUpTimer = null;
let autopilotMouseUpTimer = null;
let autopilotMouseDown = false;
let autopilotLastCanvas = null;

let activeChaosEventId = "";
let chaosOriginRoundId = "";
let lastKnownRoundId = "";
let lastLocalTankInstances = [];
const finishedChaosEventIds = new Set();

function markChaosEventFinished(evId) {
  if (!evId) return;
  finishedChaosEventIds.add(evId);
  if (finishedChaosEventIds.size > 40) {
    const first = finishedChaosEventIds.values().next().value;
    if (first) finishedChaosEventIds.delete(first);
  }
}

function unlockAllWeLockedTanks() {
  for (let i = 0; i < lastLocalTankInstances.length; i++) {
    const tank = lastLocalTankInstances[i];
    if (!tank) continue;
    if (weLockedTanks.has(tank)) {
      if (typeof tank.setLocked === "function") tank.setLocked(false);
      else tank.locked = false;
      weLockedTanks.delete(tank);
    }
  }
}

function stopAutopilotChaos(localTanks, mazeGame) {
  const wasActive = Boolean(autopilotInterval || autopilotShootUpTimer || autopilotMouseUpTimer || autopilotMouseDown);

  if (autopilotInterval) {
    clearInterval(autopilotInterval);
    autopilotInterval = null;
  }
  if (autopilotShootUpTimer) {
    clearTimeout(autopilotShootUpTimer);
    autopilotShootUpTimer = null;
  }
  if (autopilotMouseUpTimer) {
    clearTimeout(autopilotMouseUpTimer);
    autopilotMouseUpTimer = null;
  }
  if (autopilotMouseDown) {
    const c = autopilotLastCanvas || mazeGame?.canvas || document.querySelector("canvas");
    if (c) {
      isDispatchingSynthetic = true;
      try {
        c.dispatchEvent(new MouseEvent("mouseup", { button: 0, buttons: 0, bubbles: true }));
      } finally {
        isDispatchingSynthetic = false;
      }
    }
    autopilotMouseDown = false;
  }

  autopilotTurnDir = 0;

  if (wasActive) {
    const keysToRelease = [
      ["ArrowUp", "ArrowUp"],
      ["ArrowDown", "ArrowDown"],
      ["ArrowLeft", "ArrowLeft"],
      ["ArrowRight", "ArrowRight"],
      ["w", "KeyW"],
      ["a", "KeyA"],
      ["s", "KeyS"],
      ["d", "KeyD"],
      [" ", "Space"],
      ["m", "KeyM"],
      ["q", "KeyQ"]
    ];
    for (let i = 0; i < keysToRelease.length; i++) {
      sendKey(keysToRelease[i][0], keysToRelease[i][1], "keyup");
    }

    const kb = mazeGame?.input?.keyboard;
    if (kb && kb._keys) {
      for (const kc of CHAOS_KEYCODES) {
        const k = kb._keys[kc];
        if (k) {
          k.isDown = false;
          k.justDown = false;
          k.repeats = 0;
        }
      }
    }

    const tanksToClean = (Array.isArray(localTanks) && localTanks.length > 0) ? localTanks : lastLocalTankInstances;
    for (let i = 0; i < tanksToClean.length; i++) {
      const tank = tanksToClean[i];
      if (!tank) continue;
      if (typeof tank.setForward === "function") tank.setForward(false); else tank.forward = false;
      if (typeof tank.setBack === "function") tank.setBack(false); else tank.back = false;
      if (typeof tank.setLeft === "function") tank.setLeft(false); else tank.left = false;
      if (typeof tank.setRight === "function") tank.setRight(false); else tank.right = false;
      if (typeof tank.setFireDown === "function") tank.setFireDown(false); else tank.fireDown = false;
    }
  }
}

function startAutopilotChaos() {
  if (autopilotInterval) return;
  stopAntiAfkKeys(activeMazeGameRef);
  autopilotTurnDir = 0;

  // Unlock any previously frozen/OUT local tanks immediately so Autopilot keys drive them cleanly
  for (let i = 0; i < lastLocalTankInstances.length; i++) {
    const tank = lastLocalTankInstances[i];
    if (!tank) continue;
    if (typeof tank.setLocked === "function") tank.setLocked(false);
    else tank.locked = false;
    weLockedTanks.delete(tank);
  }

  autopilotInterval = setInterval(() => {
    if (!window.__TT_CHAOS_END__ || !window.__TT_IN_MAZE__) {
      stopAutopilotChaos(lastLocalTankInstances, activeMazeGameRef);
      return;
    }
    if (isTypingInChat()) return;

    // 1. Forward drive
    sendKey("ArrowUp", "ArrowUp", "keydown");
    sendKey("w", "KeyW", "keydown");

    // 2. Release previous turn key
    if (autopilotTurnDir === -1) {
      sendKey("ArrowLeft", "ArrowLeft", "keyup");
      sendKey("a", "KeyA", "keyup");
      autopilotTurnDir = 0;
    } else if (autopilotTurnDir === 1) {
      sendKey("ArrowRight", "ArrowRight", "keyup");
      sendKey("d", "KeyD", "keyup");
      autopilotTurnDir = 0;
    }

    // 3. Random turn (45% left, 45% right, 10% straight)
    const rand = Math.random();
    if (rand < 0.45) {
      autopilotTurnDir = -1;
      sendKey("ArrowLeft", "ArrowLeft", "keydown");
      sendKey("a", "KeyA", "keydown");
    } else if (rand < 0.90) {
      autopilotTurnDir = 1;
      sendKey("ArrowRight", "ArrowRight", "keydown");
      sendKey("d", "KeyD", "keydown");
    }

    // 4. Fire pulse (35% chance, 50ms hold)
    if (Math.random() < 0.35) {
      sendKey(" ", "Space", "keydown");
      sendKey("m", "KeyM", "keydown");
      sendKey("q", "KeyQ", "keydown");
      if (autopilotShootUpTimer) clearTimeout(autopilotShootUpTimer);
      autopilotShootUpTimer = setTimeout(() => {
        autopilotShootUpTimer = null;
        sendKey(" ", "Space", "keyup");
        sendKey("m", "KeyM", "keyup");
        sendKey("q", "KeyQ", "keyup");
      }, 50);

      // Mouse-controlled player support (pure canvas click pulse, 50ms)
      const canvas = activeMazeGameRef?.canvas || document.querySelector("canvas");
      if (canvas) {
        autopilotLastCanvas = canvas;
        const r = canvas.getBoundingClientRect();
        const cx = Math.round(r.left + r.width * (0.2 + Math.random() * 0.6));
        const cy = Math.round(r.top + r.height * (0.2 + Math.random() * 0.6));
        isDispatchingSynthetic = true;
        try {
          canvas.dispatchEvent(new MouseEvent("mousemove", { clientX: cx, clientY: cy, bubbles: true }));
          canvas.dispatchEvent(new MouseEvent("mousedown", { clientX: cx, clientY: cy, button: 0, buttons: 1, bubbles: true }));
          autopilotMouseDown = true;
        } finally {
          isDispatchingSynthetic = false;
        }
        if (autopilotMouseUpTimer) clearTimeout(autopilotMouseUpTimer);
        autopilotMouseUpTimer = setTimeout(() => {
          autopilotMouseUpTimer = null;
          autopilotMouseDown = false;
          isDispatchingSynthetic = true;
          try {
            canvas.dispatchEvent(new MouseEvent("mouseup", { clientX: cx, clientY: cy, button: 0, buttons: 0, bubbles: true }));
          } finally {
            isDispatchingSynthetic = false;
          }
        }, 50);
      }
    }
  }, 180);
}

window.addEventListener("message", (event) => {
  if (event.data?.type === "TT_SYNC_CONTROLS") {
    const reqChaos = Boolean(event.data.chaosEnd);
    const evId = String(event.data.chaosEventId || "");

    if (reqChaos) {
      if (evId && finishedChaosEventIds.has(evId)) {
        window.__TT_CHAOS_END__ = false;
        if (autopilotInterval) stopAutopilotChaos(lastLocalTankInstances, activeMazeGameRef);
      } else {
        if (evId !== activeChaosEventId || !window.__TT_CHAOS_END__) {
          activeChaosEventId = evId;
          chaosOriginRoundId = lastKnownRoundId;
        }
        window.__TT_CHAOS_END__ = true;
        if (window.__TT_IN_MAZE__) startAutopilotChaos();
      }
    } else {
      if (window.__TT_CHAOS_END__ || autopilotInterval) {
        markChaosEventFinished(activeChaosEventId);
        activeChaosEventId = "";
        window.__TT_CHAOS_END__ = false;
        stopAutopilotChaos(lastLocalTankInstances, activeMazeGameRef);
      }
    }

    window.__TT_LOCK_GUNS__ = Boolean(event.data.lockGuns);
    window.__TT_LOCAL_IS_MEMBER__ = Boolean(event.data.localIsMember);
    window.__TT_LOCAL_PLAYER_COUNT__ = Number(event.data.localPlayerCount || 0);

    const prevSingle = window.__TT_SINGLE_LOCAL_FROZEN__;
    const nextSingle = Boolean(event.data.singleLocalFrozen);
    if (nextSingle && !prevSingle) releaseKeys(ALL_MOVE);
    window.__TT_SINGLE_LOCAL_FROZEN__ = nextSingle;

    const prevAll = window.__TT_FREEZE_ALL_LOCAL__;
    const nextAll = Boolean(event.data.freezeAllLocal);
    if (useFallbackDOMBlocks() && nextAll && !prevAll) releaseKeys(ALL_MOVE);
    window.__TT_FREEZE_ALL_LOCAL__ = nextAll;

    if (Array.isArray(event.data.frozenSlots)) {
      const prev = window.__TT_FROZEN_SLOTS__;
      const next = event.data.frozenSlots;
      if (useFallbackDOMBlocks()) {
        if (next[0] && !prev[0]) releaseKeys(P1_MOVE);
        if (next[1] && !prev[1]) releaseKeys(P2_MOVE);
      }
      window.__TT_FROZEN_SLOTS__ = next;
    }

    window.__TT_LOCAL_FROZEN_PIDS__ = new Set(
      Array.isArray(event.data.localFrozenPids) ? event.data.localFrozenPids.map(String) : []
    );
    window.__TT_LOCAL_OUT_PIDS__ = new Set(
      Array.isArray(event.data.localOutPids) ? event.data.localOutPids.map(String) : []
    );
    window.__TT_LOCAL_GUN_LOCK_PIDS__ = new Set(
      Array.isArray(event.data.localGunLockPids) ? event.data.localGunLockPids.map(String) : []
    );

    if (window.__TT_LOCAL_OUT_PIDS__.size === 0) {
      stopAntiAfkKeys(activeMazeGameRef);
      antiAfkStateByPid.clear();
    }

    // Instantly unlock tanks when entering 5s celebration or when unfreezing
    if (window.__TT_LOCAL_FROZEN_PIDS__.size === 0) {
      unlockAllWeLockedTanks();
    }

    if (event.data.tankRoles) {
      window.__TT_TANK_ROLES__ = event.data.tankRoles;
    }
    if (event.data.overheadLabels !== undefined) {
      window.__TT_OVERHEAD_LABELS__ = event.data.overheadLabels || {};
      updateSmoothOverheadLabelsLive(activeMazeGameRef);
    }
  }
});

// 2. Capture playerId <-> username & strict fallback wsLocalPlayerIds
const knownUsers = new Map();
const wsLocalPlayerIds = new Set();

function walkObjectForUsers(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 6) return;
  const pid = obj.playerId ?? obj.id;
  if (pid !== undefined && typeof obj.username === "string" && obj.username.length > 0) {
    knownUsers.set(String(pid), obj.username);
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) walkObjectForUsers(obj[i], depth + 1);
  } else {
    const vals = Object.values(obj);
    for (let i = 0; i < vals.length; i++) walkObjectForUsers(vals[i], depth + 1);
  }
}

function parseSocketPayload(raw, isOutgoing = false) {
  if (typeof raw !== "string") return;

  if (isOutgoing && (raw.includes('"forward"') || raw.includes('"fireDown"') || raw.includes('"rotation"'))) {
    const m = raw.match(/"playerId"\s*:\s*"?([a-zA-Z0-9_-]+)"?/);
    if (m && !isBotOrLaika(m[1], knownUsers.get(m[1]))) {
      wsLocalPlayerIds.add(String(m[1]));
    }
  }

  const b1 = raw.indexOf("[");
  const b2 = raw.indexOf("{");
  const start = (b1 !== -1 && (b2 === -1 || b1 < b2)) ? b1 : b2;
  if (start === -1) return;
  try {
    walkObjectForUsers(JSON.parse(raw.slice(start)));
  } catch (e) {}
}

function sanitizeOutgoingPacket(raw) {
  if (!window.__TT_IN_MAZE__ || !window.__TT_LOCAL_IS_MEMBER__ || window.__TT_CHAOS_END__ || typeof raw !== "string") return raw;
  let out = raw;

  if (window.__TT_LOCK_GUNS__ && (out.includes('"fire":true') || out.includes('"shoot":true') || out.includes('"fireDown":true'))) {
    out = out.replace(/"(fire|shoot|fireDown)"\s*:\s*true/g, '"$1":false');
  }

  if (window.__TT_LOCAL_FROZEN_PIDS__.size > 0) {
    let matchedFrozenPid = null;
    for (const pid of window.__TT_LOCAL_FROZEN_PIDS__) {
      if (out.includes(pid)) {
        matchedFrozenPid = pid;
        break;
      }
    }
    if (matchedFrozenPid) {
      if (getAntiAfkDir(matchedFrozenPid) !== 0) {
        out = out
          .replace(/"(forward|back|up|down)"\s*:\s*true/g, '"$1":false')
          .replace(/"(forward|back|up|down)"\s*:\s*1\b/g, '"$1":0');
      } else {
        out = out
          .replace(/"(forward|back|left|right|up|down)"\s*:\s*true/g, '"$1":false')
          .replace(/"(forward|back|left|right|up|down)"\s*:\s*1\b/g, '"$1":0');
      }
    }
  }

  return out;
}

if (window.WebSocket?.prototype?.send && !window.WebSocket.prototype.__ttV67Send) {
  const origProtoSend = window.WebSocket.prototype.send;
  window.WebSocket.prototype.send = function (data) {
    if (!this.__ttV67MsgHooked) {
      this.__ttV67MsgHooked = true;
      try {
        this.addEventListener("message", (event) => parseSocketPayload(event.data, false));
      } catch (e) {}
    }
    parseSocketPayload(data, true);
    return origProtoSend.call(this, sanitizeOutgoingPacket(data));
  };
  window.WebSocket.prototype.__ttV67Send = true;
}

// 3. Per-PID Native Tank Prototype Hooks (stone-still freeze + normal-speed OUT wiggle)
const hookedProtos = new WeakSet();
const weLockedTanks = new WeakSet();

function hookTankPrototype(sampleTank) {
  if (!sampleTank) return;
  const proto = Object.getPrototypeOf(sampleTank);
  if (!proto || hookedProtos.has(proto)) return;

  const getPid = (t) => String(typeof t.getPlayerId === "function" ? t.getPlayerId() : t.playerId);
  const isPidFrozen = (t) => window.__TT_IN_MAZE__ && !window.__TT_CHAOS_END__ && window.__TT_LOCAL_FROZEN_PIDS__.has(getPid(t));
  const isPidGunLocked = (t) => window.__TT_IN_MAZE__ && !window.__TT_CHAOS_END__ && window.__TT_LOCK_GUNS__ && window.__TT_LOCAL_GUN_LOCK_PIDS__.has(getPid(t));
  const getAfkDir = (t) => getAntiAfkDir(getPid(t));

  if (typeof proto.setFireDown === "function" && !proto.__ttV67Fire) {
    const orig = proto.setFireDown;
    proto.setFireDown = function (val) {
      return orig.call(this, isPidGunLocked(this) ? false : val);
    };
    proto.__ttV67Fire = true;
  }

  if (typeof proto.getFireDown === "function" && !proto.__ttV67GetFire) {
    const orig = proto.getFireDown;
    proto.getFireDown = function () {
      if (isPidGunLocked(this)) return false;
      return orig.apply(this, arguments);
    };
    proto.__ttV67GetFire = true;
  }

  if (typeof proto.setLocked === "function" && !proto.__ttV67Lock) {
    const orig = proto.setLocked;
    proto.setLocked = function (val) {
      if (getAfkDir(this) !== 0) return orig.call(this, false);
      return orig.call(this, isPidFrozen(this) ? true : val);
    };
    proto.__ttV67Lock = true;
  }

  if (typeof proto.getLocked === "function" && !proto.__ttV67GetLock) {
    const orig = proto.getLocked;
    proto.getLocked = function () {
      if (getAfkDir(this) !== 0) return false;
      if (isPidFrozen(this)) return true;
      return orig.apply(this, arguments);
    };
    proto.__ttV67GetLock = true;
  }

  ["setForward", "setBack"].forEach((fnName) => {
    if (typeof proto[fnName] === "function" && !proto[`__ttV67_${fnName}`]) {
      const orig = proto[fnName];
      proto[fnName] = function (val) {
        return orig.call(this, isPidFrozen(this) ? false : val);
      };
      proto[`__ttV67_${fnName}`] = true;
    }
  });

  ["getForward", "getBack"].forEach((fnName) => {
    if (typeof proto[fnName] === "function" && !proto[`__ttV67_${fnName}`]) {
      const orig = proto[fnName];
      proto[fnName] = function () {
        if (isPidFrozen(this)) return false;
        return orig.apply(this, arguments);
      };
      proto[`__ttV67_${fnName}`] = true;
    }
  });

  if (typeof proto.setLeft === "function" && !proto.__ttV67_setLeft) {
    const orig = proto.setLeft;
    proto.setLeft = function (val) {
      const dir = getAfkDir(this);
      if (dir !== 0) return orig.call(this, dir < 0);
      return orig.call(this, isPidFrozen(this) ? false : val);
    };
    proto.__ttV67_setLeft = true;
  }

  if (typeof proto.setRight === "function" && !proto.__ttV67_setRight) {
    const orig = proto.setRight;
    proto.setRight = function (val) {
      const dir = getAfkDir(this);
      if (dir !== 0) return orig.call(this, dir > 0);
      return orig.call(this, isPidFrozen(this) ? false : val);
    };
    proto.__ttV67_setRight = true;
  }

  if (typeof proto.getLeft === "function" && !proto.__ttV67_getLeft) {
    const orig = proto.getLeft;
    proto.getLeft = function () {
      const dir = getAfkDir(this);
      if (dir !== 0) return dir < 0;
      if (isPidFrozen(this)) return false;
      return orig.apply(this, arguments);
    };
    proto.__ttV67_getLeft = true;
  }

  if (typeof proto.getRight === "function" && !proto.__ttV67_getRight) {
    const orig = proto.getRight;
    proto.getRight = function () {
      const dir = getAfkDir(this);
      if (dir !== 0) return dir > 0;
      if (isPidFrozen(this)) return false;
      return orig.apply(this, arguments);
    };
    proto.__ttV67_getRight = true;
  }

  ["getSpeed", "_computeSpeed"].forEach((fnName) => {
    if (typeof proto[fnName] === "function" && !proto[`__ttV67_${fnName}`]) {
      const orig = proto[fnName];
      proto[fnName] = function () {
        if (isPidFrozen(this)) {
          this.speed = 0;
          return 0;
        }
        return orig.apply(this, arguments);
      };
      proto[`__ttV67_${fnName}`] = true;
    }
  });

  // Normal rotation speed during OUT wiggle (no speed multiplier tamper), 0 while strictly frozen
  ["getRotationSpeed", "_computeRotationSpeed"].forEach((fnName) => {
    if (typeof proto[fnName] === "function" && !proto[`__ttV67_${fnName}`]) {
      const orig = proto[fnName];
      proto[fnName] = function () {
        if (getAfkDir(this) !== 0) {
          return orig.apply(this, arguments);
        }
        if (isPidFrozen(this)) {
          this.rotationSpeed = 0;
          return 0;
        }
        return orig.apply(this, arguments);
      };
      proto[`__ttV67_${fnName}`] = true;
    }
  });

  const applyStateGuards = (tank, st) => {
    if (!st || typeof st !== "object") return;
    if (isPidGunLocked(tank)) {
      if (typeof st.setFireDown === "function") st.setFireDown(false);
      else if ("fireDown" in st) st.fireDown = false;
    }
    const dir = getAfkDir(tank);
    if (dir !== 0) {
      if (typeof st.setForward === "function") st.setForward(false);
      else if ("forward" in st) st.forward = false;
      if (typeof st.setBack === "function") st.setBack(false);
      else if ("back" in st) st.back = false;
      if (typeof st.setLeft === "function") st.setLeft(dir < 0);
      else if ("left" in st) st.left = dir < 0;
      if (typeof st.setRight === "function") st.setRight(dir > 0);
      else if ("right" in st) st.right = dir > 0;
      if (typeof st.setLocked === "function") st.setLocked(false);
      else if ("locked" in st) st.locked = false;
    } else if (isPidFrozen(tank)) {
      if (typeof st.setForward === "function") st.setForward(false);
      else if ("forward" in st) st.forward = false;
      if (typeof st.setBack === "function") st.setBack(false);
      else if ("back" in st) st.back = false;
      if (typeof st.setLeft === "function") st.setLeft(false);
      else if ("left" in st) st.left = false;
      if (typeof st.setRight === "function") st.setRight(false);
      else if ("right" in st) st.right = false;
      if (typeof st.setLocked === "function") st.setLocked(true);
      else if ("locked" in st) st.locked = true;
    }
  };

  if (typeof proto.setTankState === "function" && !proto.__ttV67State) {
    const orig = proto.setTankState;
    proto.setTankState = function (st) {
      applyStateGuards(this, st);
      return orig.call(this, st);
    };
    proto.__ttV67State = true;
  }

  if (typeof proto.getTankState === "function" && !proto.__ttV67GetState) {
    const orig = proto.getTankState;
    proto.getTankState = function () {
      const st = orig.apply(this, arguments);
      applyStateGuards(this, st);
      return st;
    };
    proto.__ttV67GetState = true;
  }

  if (typeof proto.update === "function" && !proto.__ttV67Update) {
    const orig = proto.update;
    proto.update = function () {
      if (isPidGunLocked(this)) this.fireDown = false;
      const dir = getAfkDir(this);
      if (dir !== 0) {
        this.forward = false;
        this.back = false;
        this.left = dir < 0;
        this.right = dir > 0;
        this.locked = false;
        this.speed = 0;
      } else if (isPidFrozen(this)) {
        this.forward = false;
        this.back = false;
        this.left = false;
        this.right = false;
        this.locked = true;
        this.speed = 0;
        this.rotationSpeed = 0;
      }
      return orig.apply(this, arguments);
    };
    proto.__ttV67Update = true;
  }

  hookedProtos.add(proto);
}

// 4. Exact Box2D Contact + Rotated Hull Polygon (SAT) Distance Engine
function getTankB2DBody(tank) {
  if (!tank) return null;
  try {
    return typeof tank.getB2DBody === "function" ? tank.getB2DBody() : tank.b2dBody;
  } catch (e) {
    return null;
  }
}

function areB2DBodiesTouching(bodyA, bodyB) {
  if (!bodyA || !bodyB) return false;
  try {
    let edge = typeof bodyA.GetContactList === "function" ? bodyA.GetContactList() : bodyA.m_contactList;
    let guard = 0;
    while (edge && guard++ < 40) {
      if (edge.other === bodyB && edge.contact) {
        const c = edge.contact;
        const touching = typeof c.IsTouching === "function" ? c.IsTouching() : Boolean(c.m_flags & 2);
        if (touching) return true;
      }
      edge = edge.next;
    }
  } catch (e) {}
  return false;
}

function getWorldPolygonsFromTank(tank, fallbackX, fallbackY) {
  const body = getTankB2DBody(tank);
  const polys = [];
  let minSpan = Infinity;

  if (body) {
    try {
      const pos = typeof body.GetPosition === "function" ? body.GetPosition() : body.m_xf?.position;
      const angle = typeof body.GetAngle === "function" ? body.GetAngle() : (body.m_sweep?.a ?? 0);
      const px = pos ? (typeof pos.get_x === "function" ? pos.get_x() : pos.x) : fallbackX;
      const py = pos ? (typeof pos.get_y === "function" ? pos.get_y() : pos.y) : fallbackY;

      if (typeof px === "number" && typeof py === "number" && !Number.isNaN(px) && !Number.isNaN(py)) {
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        let fix = typeof body.GetFixtureList === "function" ? body.GetFixtureList() : body.m_fixtureList;
        let fGuard = 0;

        while (fix && fGuard++ < 16) {
          const isSensor = typeof fix.IsSensor === "function" ? fix.IsSensor() : Boolean(fix.m_isSensor);
          if (!isSensor) {
            const shape = typeof fix.GetShape === "function" ? fix.GetShape() : fix.m_shape;
            if (shape) {
              const rawVerts = typeof shape.GetVertices === "function" ? shape.GetVertices() : shape.m_vertices;
              const vCount = typeof shape.GetVertexCount === "function"
                ? shape.GetVertexCount()
                : (typeof shape.m_vertexCount === "number" ? shape.m_vertexCount : (rawVerts?.length || 0));

              if (rawVerts && vCount >= 3) {
                const worldPoly = [];
                let lxMin = Infinity, lxMax = -Infinity, lyMin = Infinity, lyMax = -Infinity;
                for (let i = 0; i < vCount; i++) {
                  const v = rawVerts[i];
                  if (!v) continue;
                  const vx = typeof v.get_x === "function" ? v.get_x() : v.x;
                  const vy = typeof v.get_y === "function" ? v.get_y() : v.y;
                  if (typeof vx !== "number" || typeof vy !== "number") continue;
                  if (vx < lxMin) lxMin = vx;
                  if (vx > lxMax) lxMax = vx;
                  if (vy < lyMin) lyMin = vy;
                  if (vy > lyMax) lyMax = vy;
                  worldPoly.push({
                    x: px + (vx * cosA - vy * sinA),
                    y: py + (vx * sinA + vy * cosA)
                  });
                }
                if (worldPoly.length >= 3) {
                  const span = Math.min(lxMax - lxMin, lyMax - lyMin);
                  if (span > 0 && span < minSpan) minSpan = span;
                  polys.push(worldPoly);
                }
              }
            }
          }
          fix = typeof fix.GetNext === "function" ? fix.GetNext() : fix.m_next;
        }
      }
    } catch (e) {}
  }

  if (polys.length === 0) {
    const rot = typeof tank?.getRotation === "function" ? tank.getRotation() : (tank?.rotation || 0);
    const hw = 1.75;
    const hl = 2.40;
    const cosA = Math.cos(rot);
    const sinA = Math.sin(rot);
    const corners = [
      { x: -hw, y: -hl },
      { x:  hw, y: -hl },
      { x:  hw, y:  hl },
      { x: -hw, y:  hl }
    ];
    polys.push(corners.map((c) => ({
      x: fallbackX + (c.x * cosA - c.y * sinA),
      y: fallbackY + (c.x * sinA + c.y * cosA)
    })));
    minSpan = hw * 2;
  }

  return { polys, body, width: Number.isFinite(minSpan) ? minSpan : 3.5 };
}

function polygonsOverlapSAT(polyA, polyB) {
  const testAxes = (poly) => {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const nx = -(p2.y - p1.y);
      const ny = p2.x - p1.x;
      if (nx === 0 && ny === 0) continue;

      let minA = Infinity, maxA = -Infinity;
      for (let k = 0; k < polyA.length; k++) {
        const pr = polyA[k].x * nx + polyA[k].y * ny;
        if (pr < minA) minA = pr;
        if (pr > maxA) maxA = pr;
      }
      let minB = Infinity, maxB = -Infinity;
      for (let k = 0; k < polyB.length; k++) {
        const pr = polyB[k].x * nx + polyB[k].y * ny;
        if (pr < minB) minB = pr;
        if (pr > maxB) maxB = pr;
      }
      if (maxA < minB || maxB < minA) return false;
    }
    return true;
  };
  return testAxes(polyA) && testAxes(polyB);
}

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  let t = lenSq > 1e-9 ? ((px - ax) * abx + (py - ay) * aby) / lenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

function polygonToPolygonGap(polyA, polyB) {
  if (polygonsOverlapSAT(polyA, polyB)) return 0;
  let minD = Infinity;

  for (let i = 0; i < polyA.length; i++) {
    const p = polyA[i];
    for (let j = 0; j < polyB.length; j++) {
      const b1 = polyB[j];
      const b2 = polyB[(j + 1) % polyB.length];
      const d = pointToSegmentDist(p.x, p.y, b1.x, b1.y, b2.x, b2.y);
      if (d < minD) minD = d;
    }
  }
  for (let i = 0; i < polyB.length; i++) {
    const p = polyB[i];
    for (let j = 0; j < polyA.length; j++) {
      const a1 = polyA[j];
      const a2 = polyA[(j + 1) % polyA.length];
      const d = pointToSegmentDist(p.x, p.y, a1.x, a1.y, a2.x, a2.y);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

function computeTankPairTouch(hullA, hullB) {
  if (areB2DBodiesTouching(hullA.body, hullB.body)) {
    return { gap: 0, touching: true };
  }

  let minGap = Infinity;
  for (let i = 0; i < hullA.polys.length; i++) {
    for (let j = 0; j < hullB.polys.length; j++) {
      const g = polygonToPolygonGap(hullA.polys[i], hullB.polys[j]);
      if (g < minGap) minGap = g;
    }
  }

  const refWidth = Math.min(hullA.width, hullB.width);
  const tolerance = Math.max(0.05, Math.min(0.4, refWidth * 0.11));
  return {
    gap: Number.isFinite(minGap) ? Number(minGap.toFixed(2)) : 999,
    touching: minGap <= tolerance
  };
}

// 5. Phaser Capture + Render-Hooked Smooth Label Sync
const allPhaserGames = new Set();
const BLACK_TINT = 0x181818;
const blackTintedSprites = new Set();

function suppressPhaserInputs(g) {
  if (!g || !g.input) return;
  if (window.__TT_CHAOS_END__ || !useFallbackDOMBlocks()) {
    if (g.input.onDown) g.input.onDown.active = true;
    return;
  }

  const activeMember = window.__TT_IN_MAZE__ && window.__TT_LOCAL_IS_MEMBER__;
  const lockShoot = activeMember && window.__TT_LOCK_GUNS__;
  const lockMouseMove = activeMember && (window.__TT_FROZEN_SLOTS__[2] || window.__TT_FREEZE_ALL_LOCAL__);

  if (g.input.onDown) g.input.onDown.active = !lockShoot;

  const ptrs = [g.input.activePointer, g.input.mousePointer, g.input.pointer1, g.input.pointer2];
  for (let i = 0; i < ptrs.length; i++) {
    const p = ptrs[i];
    if (!p) continue;
    if (lockShoot || lockMouseMove) {
      p.isDown = false;
      p.justPressed = false;
      p.timeDown = 0;
    }
    if (lockMouseMove && p.__ttLockedX !== undefined) {
      p.x = p.__ttLockedX;
      p.y = p.__ttLockedY;
    } else if (lockMouseMove) {
      p.__ttLockedX = p.x;
      p.__ttLockedY = p.y;
    } else {
      delete p.__ttLockedX;
      delete p.__ttLockedY;
    }
  }
}

function installPhaserHooks() {
  if (window.Phaser?.Sprite?.prototype?.preUpdate && !window.Phaser.Sprite.prototype.__ttV67Hooked) {
    const origPre = window.Phaser.Sprite.prototype.preUpdate;
    window.Phaser.Sprite.prototype.preUpdate = function (...args) {
      if (this.game && !allPhaserGames.has(this.game)) allPhaserGames.add(this.game);
      return origPre.apply(this, args);
    };
    window.Phaser.Sprite.prototype.__ttV67Hooked = true;
  }

  if (window.Phaser?.Game?.prototype?.updateRender && !window.Phaser.Game.prototype.__ttV67Render) {
    const origRender = window.Phaser.Game.prototype.updateRender;
    window.Phaser.Game.prototype.updateRender = function () {
      const res = origRender.apply(this, arguments);
      if (this === activeMazeGameRef) {
        try { updateSmoothOverheadLabelsLive(this); } catch (e) {}
      }
      return res;
    };
    window.Phaser.Game.prototype.__ttV67Render = true;
  }

  if (window.Phaser?.Keyboard?.prototype?.processKeyDown && !window.Phaser.Keyboard.prototype.__ttV67KeyDown) {
    const origProcessDown = window.Phaser.Keyboard.prototype.processKeyDown;
    window.Phaser.Keyboard.prototype.processKeyDown = function (event) {
      if (event && shouldBlockKeyCode(event.keyCode)) return;
      return origProcessDown.apply(this, arguments);
    };
    window.Phaser.Keyboard.prototype.__ttV67KeyDown = true;
  }

  if (window.Phaser?.Key?.prototype?.update && !window.Phaser.Key.prototype.__ttV67KeyUpd) {
    const origKeyUpd = window.Phaser.Key.prototype.update;
    window.Phaser.Key.prototype.update = function () {
      const res = origKeyUpd.apply(this, arguments);
      if (shouldBlockKeyCode(this.keyCode)) {
        this.isDown = false;
        this.justDown = false;
      }
      return res;
    };
    window.Phaser.Key.prototype.__ttV67KeyUpd = true;
  }

  if (window.Phaser?.Pointer?.prototype?.start && !window.Phaser.Pointer.prototype.__ttV67Start) {
    const origStart = window.Phaser.Pointer.prototype.start;
    window.Phaser.Pointer.prototype.start = function () {
      if (useFallbackDOMBlocks() && !window.__TT_CHAOS_END__ && window.__TT_IN_MAZE__ && window.__TT_LOCAL_IS_MEMBER__ &&
          (window.__TT_LOCK_GUNS__ || window.__TT_FROZEN_SLOTS__[2] || window.__TT_FREEZE_ALL_LOCAL__)) {
        this.isDown = false;
        this.justPressed = false;
        return this;
      }
      return origStart.apply(this, arguments);
    };
    window.Phaser.Pointer.prototype.__ttV67Start = true;
  }
}
installPhaserHooks();
const phaserTimer = setInterval(() => {
  installPhaserHooks();
  if (
    window.Phaser?.Sprite?.prototype?.__ttV67Hooked &&
    window.Phaser?.Game?.prototype?.__ttV67Render &&
    window.Phaser?.Keyboard?.prototype?.__ttV67KeyDown &&
    window.Phaser?.Key?.prototype?.__ttV67KeyUpd &&
    window.Phaser?.Pointer?.prototype?.__ttV67Start
  ) {
    clearInterval(phaserTimer);
  }
}, 100);

function getActiveMazeGame() {
  for (const g of allPhaserGames) {
    if (g && g.state && g.state.current === "Game" && g.world && g.width >= 600) return g;
  }
  return null;
}

function setBlackTint(node, shouldBeBlack) {
  if (!node || typeof node.tint !== "number") return;
  if (shouldBeBlack) {
    if (node.tint !== BLACK_TINT) {
      node.__ttOrigTint = node.tint;
      node.tint = BLACK_TINT;
    }
    blackTintedSprites.add(node);
  } else if (blackTintedSprites.has(node)) {
    if (node.__ttOrigTint !== undefined) node.tint = node.__ttOrigTint;
    blackTintedSprites.delete(node);
  }
}

function restoreAllBlackTints() {
  for (const node of blackTintedSprites) {
    if (node && node.__ttOrigTint !== undefined) node.tint = node.__ttOrigTint;
  }
  blackTintedSprites.clear();
}

let phaserTankGroups = [];
let activeMazeGameRef = null;
let cachedWorldTransform = { key: "", s: 0, ox: 0, oy: 0 };

function getWorldPos(n, mazeGame) {
  const res = mazeGame.renderer?.resolution || 1;
  let gx = n.worldTransform?.tx;
  let gy = n.worldTransform?.ty;
  if (typeof gx !== "number" || typeof gy !== "number" || (gx === 0 && gy === 0)) {
    gx = n.worldPosition?.x ?? n.world?.x ?? n.x ?? 0;
    gy = n.worldPosition?.y ?? n.world?.y ?? n.y ?? 0;
  }
  if (res > 1 && (gx > mazeGame.width * 1.05 || gy > mazeGame.height * 1.05)) {
    gx /= res;
    gy /= res;
  }
  return { gx, gy };
}

function refreshPhaserCache() {
  const mazeGame = getActiveMazeGame();
  activeMazeGameRef = mazeGame;
  if (!mazeGame) {
    phaserTankGroups = [];
    cachedWorldTransform = { key: "", s: 0, ox: 0, oy: 0 };
    matchedBaseNodeByPid.clear();
    matchedWorldPosByPid.clear();
    if (blackTintedSprites.size > 0) restoreAllBlackTints();
    return;
  }

  const baseSprites = [];
  const partSprites = [];

  const walkWorld = (n, depth = 0) => {
    if (!n || depth > 8) return;
    if (n.visible === false || n.alive === false || n.exists === false) return;
    if (typeof n.alpha === "number" && n.alpha <= 0.05) return;

    const w = Math.abs(n.width || 0);
    const h = Math.abs(n.height || 0);
    const isSmallSprite = (w === 0 && h === 0) || (w <= 120 && h <= 120);

    if (isSmallSprite && n.key === "game" && typeof n.frameName === "string") {
      if (n.frameName === "base") {
        const pos = getWorldPos(n, mazeGame);
        baseSprites.push({ node: n, gx: pos.gx, gy: pos.gy });
      } else if (n.frameName.startsWith("turret") || n.frameName.startsWith("tread")) {
        const pos = getWorldPos(n, mazeGame);
        partSprites.push({ node: n, gx: pos.gx, gy: pos.gy });
      }
    }

    if (Array.isArray(n.children)) {
      for (let i = 0; i < n.children.length; i++) walkWorld(n.children[i], depth + 1);
    }
  };

  walkWorld(mazeGame.world, 0);

  const nextGroups = [];
  for (let i = 0; i < baseSprites.length; i++) {
    const item = baseSprites[i];
    const tankSprites = [item.node];
    if (Array.isArray(item.node.children)) {
      for (let c = 0; c < item.node.children.length; c++) tankSprites.push(item.node.children[c]);
    }
    for (let p = 0; p < partSprites.length; p++) {
      const part = partSprites[p];
      if (Math.hypot(part.gx - item.gx, part.gy - item.gy) < 115) {
        tankSprites.push(part.node);
      }
    }
    nextGroups.push({ baseNode: item.node, sprites: tankSprites });
  }
  phaserTankGroups = nextGroups;
}

setInterval(refreshPhaserCache, 250);

function matchWorldTanksToSprites(worldTanks, liveSprites, transformKey) {
  const matchByPid = new Map();

  const tryMatchWith = (T) => {
    const used = new Set();
    const out = new Map();
    let matchedCount = 0;
    let maxObservedErr = 0;
    const maxErr = Math.max(24, T.s * 2.4);

    for (let i = 0; i < worldTanks.length; i++) {
      const wt = worldTanks[i];
      const px = T.s * wt.x + T.ox;
      const py = T.s * wt.y + T.oy;
      let bestIdx = -1;
      let bestD = maxErr;
      for (let m = 0; m < liveSprites.length; m++) {
        if (used.has(m)) continue;
        const d = Math.hypot(liveSprites[m].gx - px, liveSprites[m].gy - py);
        if (d < bestD) {
          bestD = d;
          bestIdx = m;
        }
      }
      if (bestIdx !== -1) {
        used.add(bestIdx);
        matchedCount++;
        if (bestD > maxObservedErr) maxObservedErr = bestD;
        out.set(wt.pid, { sprite: liveSprites[bestIdx], gx: liveSprites[bestIdx].gx, gy: liveSprites[bestIdx].gy });
      } else {
        out.set(wt.pid, { sprite: null, gx: px, gy: py });
      }
    }
    return { out, matchedCount, maxObservedErr };
  };

  if (cachedWorldTransform.key === transformKey && cachedWorldTransform.s > 0 && liveSprites.length > 0) {
    const check = tryMatchWith(cachedWorldTransform);
    const targetCount = Math.min(worldTanks.length, liveSprites.length);
    if (check.matchedCount >= targetCount && check.maxObservedErr < 18) {
      return { matchByPid: check.out, transform: cachedWorldTransform };
    }
  }

  let bestT = null;
  if (worldTanks.length >= 2 && liveSprites.length >= 2) {
    let bestCount = 0;
    let bestErr = Infinity;

    const evaluateCandidate = (s, ox, oy) => {
      const maxErr = Math.max(22, s * 2.2);
      const used = new Set();
      let count = 0;
      let errSum = 0;
      for (let k = 0; k < worldTanks.length; k++) {
        const px = s * worldTanks[k].x + ox;
        const py = s * worldTanks[k].y + oy;
        let nearIdx = -1;
        let nearD = maxErr;
        for (let m = 0; m < liveSprites.length; m++) {
          if (used.has(m)) continue;
          const d = Math.hypot(liveSprites[m].gx - px, liveSprites[m].gy - py);
          if (d < nearD) {
            nearD = d;
            nearIdx = m;
          }
        }
        if (nearIdx !== -1) {
          used.add(nearIdx);
          count++;
          errSum += nearD;
        }
      }
      if (count > bestCount || (count === bestCount && errSum < bestErr)) {
        bestCount = count;
        bestErr = errSum;
        bestT = { s, ox, oy };
      }
    };

    const wCount = Math.min(worldTanks.length, 6);
    const sCount = Math.min(liveSprites.length, 6);

    for (let i = 0; i < wCount; i++) {
      for (let j = i + 1; j < wCount; j++) {
        const dxW = worldTanks[j].x - worldTanks[i].x;
        const dyW = worldTanks[j].y - worldTanks[i].y;
        const lenW = Math.hypot(dxW, dyW);
        if (lenW < 1.0) continue;

        for (let a = 0; a < sCount; a++) {
          for (let b = 0; b < sCount; b++) {
            if (a === b) continue;
            const dxS = liveSprites[b].gx - liveSprites[a].gx;
            const dyS = liveSprites[b].gy - liveSprites[a].gy;
            const lenS = Math.hypot(dxS, dyS);
            if (lenS < 5) continue;

            const cosTheta = (dxW * dxS + dyW * dyS) / (lenW * lenS);
            if (cosTheta < 0.985) continue;

            const s = lenS / lenW;
            if (s < 0.2 || s > 400) continue;

            const ox = liveSprites[a].gx - s * worldTanks[i].x;
            const oy = liveSprites[a].gy - s * worldTanks[i].y;
            evaluateCandidate(s, ox, oy);
          }
        }
      }
    }

    if (bestT && bestCount >= 2) {
      cachedWorldTransform = { key: transformKey, s: bestT.s, ox: bestT.ox, oy: bestT.oy };
    }
  }

  const T = bestT || (cachedWorldTransform.key === transformKey && cachedWorldTransform.s > 0 ? cachedWorldTransform : null);
  if (!T) return { matchByPid, transform: null };

  return { matchByPid: tryMatchWith(T).out, transform: T };
}

// 6. Universal Controller Discovery
const BFS_SKIP_PROPS = new Set([
  "window", "self", "top", "parent", "frames", "document", "location", "history",
  "navigator", "screen", "localStorage", "sessionStorage", "indexedDB", "caches",
  "crypto", "performance", "console", "chrome", "Phaser", "PIXI", "Box2D", "b2",
  "jQuery", "$", "texture", "baseTexture", "canvas", "context", "renderer", "gl",
  "shader", "_cache", "style", "ownerDocument", "view", "stage", "camera", "cache",
  "sound", "audio", "tweens", "particles", "physics", "b2dBody", "b2dWorld"
]);

let cachedDiscovered = { gc: null, rc: null };
let lastDeepScanAt = 0;

function hasLiveTanks(rc) {
  return Boolean(rc && rc.model && rc.model.tanks && typeof rc.model.tanks === "object" && Object.keys(rc.model.tanks).length > 0);
}

function findControllersDeep(mazeGame, now) {
  if (cachedDiscovered.gc && cachedDiscovered.gc.roundController) {
    cachedDiscovered.rc = cachedDiscovered.gc.roundController;
    if (hasLiveTanks(cachedDiscovered.rc)) return cachedDiscovered;
  } else if (hasLiveTanks(cachedDiscovered.rc)) {
    return cachedDiscovered;
  }

  cachedDiscovered = { gc: null, rc: null };
  if (now - lastDeepScanAt < 400) return cachedDiscovered;
  lastDeepScanAt = now;

  const visited = new WeakSet();
  const queue = [];

  const enqueue = (obj, depth) => {
    if (!obj || (typeof obj !== "object" && typeof obj !== "function")) return;
    if (obj instanceof Node || obj instanceof Window) return;
    if (visited.has(obj)) return;
    visited.add(obj);
    queue.push({ obj, depth });
  };

  for (const g of allPhaserGames) {
    try {
      const cur = g?.state?.getCurrentState?.();
      if (cur) enqueue(cur, 0);
      if (g?.state?.states?.Game) enqueue(g.state.states.Game, 0);
    } catch (e) {}
  }

  for (let i = 0; i < phaserTankGroups.length; i++) {
    enqueue(phaserTankGroups[i].baseNode, 1);
    enqueue(phaserTankGroups[i].baseNode?.parent, 1);
  }

  try {
    const winKeys = Object.getOwnPropertyNames(window);
    for (let i = 0; i < winKeys.length; i++) {
      const k = winKeys[i];
      if (BFS_SKIP_PROPS.has(k) || k.startsWith("webkit") || k.startsWith("on") || k.startsWith("__TT_")) continue;
      let val = null;
      try { val = window[k]; } catch (e) { continue; }
      if (!val || (typeof val !== "object" && typeof val !== "function")) continue;

      try {
        if (typeof val.getClient === "function") {
          const c = val.getClient();
          const cgc = c?.gameManager?.gameController;
          if (cgc && hasLiveTanks(cgc.roundController)) {
            cachedDiscovered = { gc: cgc, rc: cgc.roundController };
            return cachedDiscovered;
          }
          enqueue(c, 1);
        }
        if (typeof val.getInstance === "function") enqueue(val.getInstance(), 2);
      } catch (e) {}

      if (typeof val === "object" && !(val instanceof Node) && !(val instanceof Window)) {
        enqueue(val, 2);
      }
    }
  } catch (e) {}

  let fallbackRc = null;
  let steps = 0;
  const MAX_STEPS = 1400;
  const MAX_DEPTH = 5;

  while (queue.length > 0 && steps < MAX_STEPS) {
    const { obj, depth } = queue.shift();
    steps++;

    try {
      if (obj.roundController && hasLiveTanks(obj.roundController)) {
        cachedDiscovered = { gc: obj, rc: obj.roundController };
        return cachedDiscovered;
      }
      if (obj.gameController && hasLiveTanks(obj.gameController.roundController)) {
        cachedDiscovered = { gc: obj.gameController, rc: obj.gameController.roundController };
        return cachedDiscovered;
      }
      if (!fallbackRc && hasLiveTanks(obj)) fallbackRc = obj;
    } catch (e) {}

    if (depth >= MAX_DEPTH) continue;

    try {
      if (Array.isArray(obj._bindings)) {
        for (let b = 0; b < obj._bindings.length && b < 25; b++) {
          enqueue(obj._bindings[b]?.context, depth + 1);
        }
      }
    } catch (e) {}

    let keys = null;
    try {
      keys = Array.isArray(obj) ? (obj.length <= 40 ? obj : null) : Object.keys(obj);
    } catch (e) { continue; }
    if (!keys) continue;

    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) enqueue(obj[i], depth + 1);
    } else {
      for (let i = 0; i < keys.length && i < 60; i++) {
        const k = keys[i];
        if (BFS_SKIP_PROPS.has(k) || k.startsWith("__tt")) continue;
        let v = null;
        try { v = obj[k]; } catch (e) { continue; }
        if (v && (typeof v === "object" || typeof v === "function")) {
          enqueue(v, depth + 1);
        }
      }
    }
  }

  if (fallbackRc) cachedDiscovered = { gc: null, rc: fallbackRc };
  return cachedDiscovered;
}

function resolvePlayerState(gc, pid) {
  try {
    return gc?.model?.getPlayerState?.(pid) || gc?.model?.playerStates?.[pid] || null;
  } catch (e) {
    return null;
  }
}

function resolveUsernameFromGameModel(gc, pid, playerState, idx) {
  if (knownUsers.has(pid)) return knownUsers.get(pid);
  try {
    const uname = playerState?.getUsername?.() || playerState?.username || playerState?.name;
    if (typeof uname === "string" && uname.length > 0) {
      knownUsers.set(pid, uname);
      return uname;
    }
  } catch (e) {}
  return pid.startsWith("local_") ? `Player ${idx + 1}` : `Player_${pid.slice(-4)}`;
}

// 7. Main 60fps Loop
let lastBroadcastAt = 0;
let lastKnownTankCount = 0;
let lastSpriteRetryAt = 0;

function engineLoop(now) {
  const mazeGame = activeMazeGameRef;
  if (!mazeGame) {
    cachedDiscovered = { gc: null, rc: null };
    stopAutopilotChaos(lastLocalTankInstances, null);
    stopAntiAfkKeys(null);
  }

  const canvas = mazeGame?.canvas || document.querySelector("canvas");
  if (canvas) cachedRect = canvas.getBoundingClientRect();

  const scaleX = (mazeGame && mazeGame.width) ? (cachedRect.width / mazeGame.width) : 1;
  const scaleY = (mazeGame && mazeGame.height) ? (cachedRect.height / mazeGame.height) : 1;

  const liveSprites = [];
  if (mazeGame && phaserTankGroups.length > 0) {
    for (let i = 0; i < phaserTankGroups.length; i++) {
      const grp = phaserTankGroups[i];
      const n = grp.baseNode;
      if (n && n.visible !== false && n.alive !== false && n.exists !== false) {
        const pos = getWorldPos(n, mazeGame);
        liveSprites.push({ baseNode: n, sprites: grp.sprites, gx: pos.gx, gy: pos.gy });
      }
    }
  }

  const client = getTTClient(now);
  const cmGc = client?.gameManager?.gameController || null;
  const cmRc = cmGc?.roundController || null;
  const cmHasTanks = hasLiveTanks(cmRc);

  let gc = null;
  let rc = null;
  if (cmHasTanks) {
    gc = cmGc;
    rc = cmRc;
  } else if (mazeGame) {
    const found = findControllersDeep(mazeGame, now);
    gc = found.gc;
    rc = found.rc;
  }

  const tanksMap = rc?.model?.tanks;
  const tankPids = (tanksMap && typeof tanksMap === "object") ? Object.keys(tanksMap) : [];
  const hasTanks = tankPids.length > 0;

  if (tankPids.length !== lastKnownTankCount || (hasTanks && liveSprites.length < tankPids.length && now - lastSpriteRetryAt > 250)) {
    lastKnownTankCount = tankPids.length;
    lastSpriteRetryAt = now;
    refreshPhaserCache();
  }

  const activeGcId = String(gc?.getId?.() ?? gc?.id ?? "");
  const activeRoundId = String(rc?.getId?.() ?? rc?.id ?? "");
  lastKnownRoundId = activeRoundId;

  const cmLocalIds = [
    ...extractIdList(gc?.localPlayerIds),
    ...extractIdList(rc?.localPlayerIds)
  ];

  const hasOnlineGcId = hasTanks && /^gc-/i.test(activeGcId);
  const isOnlineMatch = hasOnlineGcId && (cmLocalIds.length > 0 || wsLocalPlayerIds.size > 0);
  const gameId = isOnlineMatch ? activeGcId : "";
  const inGameSession = Boolean(mazeGame || cmGc || gc);

  const localIdSet = new Set(cmLocalIds.length > 0 ? cmLocalIds : Array.from(wsLocalPlayerIds));

  let liveTanks = [];
  let coordMode = "SCREEN";
  const hullByPid = new Map();
  const pairGaps = {};
  const localTankInstances = [];
  const localTankByPid = new Map();

  matchedBaseNodeByPid.clear();
  matchedWorldPosByPid.clear();

  if (hasTanks) {
    coordMode = "WORLD";
    const worldEntries = [];

    for (let i = 0; i < tankPids.length; i++) {
      const pid = String(tankPids[i]);
      const tank = tanksMap[pid];
      if (!tank) continue;
      const ps = resolvePlayerState(gc, pid);
      const username = resolveUsernameFromGameModel(gc, pid, ps, i);
      const bot = isBotOrLaika(pid, username, tank, ps);
      const isLocal = !bot && (!isOnlineMatch || localIdSet.has(pid));
      if (isLocal) {
        localTankInstances.push(tank);
        localTankByPid.set(pid, tank);
      }
    }

    stepAntiAfkWiggle(localTankByPid, mazeGame);

    for (let i = 0; i < tankPids.length; i++) {
      const pid = String(tankPids[i]);
      const tank = tanksMap[pid];
      if (!tank) continue;

      hookTankPrototype(tank);

      const x = typeof tank.getX === "function" ? tank.getX() : tank.x;
      const y = typeof tank.getY === "function" ? tank.getY() : tank.y;
      if (typeof x !== "number" || typeof y !== "number" || Number.isNaN(x) || Number.isNaN(y)) continue;

      const ps = resolvePlayerState(gc, pid);
      const username = resolveUsernameFromGameModel(gc, pid, ps, i);
      const bot = isBotOrLaika(pid, username, tank, ps);
      const isLocal = !bot && (!isOnlineMatch || localIdSet.has(pid));

      const shouldGunLock = window.__TT_IN_MAZE__ && !window.__TT_CHAOS_END__ &&
        window.__TT_LOCK_GUNS__ && window.__TT_LOCAL_GUN_LOCK_PIDS__.has(pid);
      const shouldFreeze = window.__TT_IN_MAZE__ && !window.__TT_CHAOS_END__ &&
        window.__TT_LOCAL_FROZEN_PIDS__.has(pid);
      const afkDir = getAntiAfkDir(pid);

      if (shouldGunLock) {
        if (typeof tank.setFireDown === "function") tank.setFireDown(false);
        else tank.fireDown = false;
      }

      if (afkDir !== 0) {
        if (typeof tank.setLocked === "function") tank.setLocked(false);
        else tank.locked = false;
        if (typeof tank.setForward === "function") tank.setForward(false);
        if (typeof tank.setBack === "function") tank.setBack(false);
        if (typeof tank.setLeft === "function") tank.setLeft(afkDir < 0);
        if (typeof tank.setRight === "function") tank.setRight(afkDir > 0);
        tank.speed = 0;
        weLockedTanks.add(tank);
      } else if (shouldFreeze) {
        if (typeof tank.setLocked === "function") tank.setLocked(true);
        else tank.locked = true;
        if (typeof tank.setForward === "function") tank.setForward(false);
        if (typeof tank.setBack === "function") tank.setBack(false);
        if (typeof tank.setLeft === "function") tank.setLeft(false);
        if (typeof tank.setRight === "function") tank.setRight(false);
        tank.speed = 0;
        tank.rotationSpeed = 0;
        weLockedTanks.add(tank);
      } else if (weLockedTanks.has(tank)) {
        if (typeof tank.setLocked === "function") tank.setLocked(false);
        else tank.locked = false;
        weLockedTanks.delete(tank);
      }

      hullByPid.set(pid, getWorldPolygonsFromTank(tank, x, y));
      matchedWorldPosByPid.set(pid, { x, y });
      worldEntries.push({ pid, username, isLocal, isBot: bot, x, y });
    }

    const transformKey = `${gameId || "loc"}|${activeRoundId}|${mazeGame?.width || 0}x${mazeGame?.height || 0}`;
    const { matchByPid } = matchWorldTanksToSprites(worldEntries, liveSprites, transformKey);

    const outSpriteNodes = new Set();
    for (let i = 0; i < worldEntries.length; i++) {
      const e = worldEntries[i];
      const matched = matchByPid.get(e.pid);
      const role = window.__TT_TANK_ROLES__[e.pid] || "RUN";
      const isOut = window.__TT_IN_MAZE__ && !window.__TT_CHAOS_END__ && role === "OUT";

      if (matched?.sprite?.baseNode) {
        matchedBaseNodeByPid.set(e.pid, matched.sprite.baseNode);
      }

      if (isOut && matched?.sprite) {
        for (let s = 0; s < matched.sprite.sprites.length; s++) {
          outSpriteNodes.add(matched.sprite.sprites[s]);
        }
      }

      liveTanks.push({
        playerId: e.pid,
        username: e.username,
        isLocal: e.isLocal,
        isBot: e.isBot,
        x: e.x,
        y: e.y
      });
    }

    for (let i = 0; i < liveSprites.length; i++) {
      const sprs = liveSprites[i].sprites;
      for (let j = 0; j < sprs.length; j++) {
        setBlackTint(sprs[j], outSpriteNodes.has(sprs[j]));
      }
    }

    for (let i = 0; i < liveTanks.length; i++) {
      for (let j = i + 1; j < liveTanks.length; j++) {
        const pA = String(liveTanks[i].playerId);
        const pB = String(liveTanks[j].playerId);
        const hA = hullByPid.get(pA);
        const hB = hullByPid.get(pB);
        if (!hA || !hB) continue;
        const key = pA < pB ? `${pA}|${pB}` : `${pB}|${pA}`;
        pairGaps[key] = computeTankPairTouch(hA, hB);
      }
    }
  } else {
    stopAntiAfkKeys(mazeGame);
    if (blackTintedSprites.size > 0) restoreAllBlackTints();
    for (let i = 0; i < liveSprites.length; i++) {
      const sp = liveSprites[i];
      const pid = `local_tank_${i + 1}`;
      const lx = sp.gx * scaleX;
      const ly = sp.gy * scaleY;
      matchedBaseNodeByPid.set(pid, sp.baseNode);
      liveTanks.push({
        playerId: pid,
        username: `Player ${i + 1}`,
        isLocal: true,
        isBot: false,
        x: lx,
        y: ly
      });
    }
  }

  lastLocalTankInstances = localTankInstances;
  window.__TT_COORD_MODE__ = coordMode;
  const inMaze = liveTanks.length >= 2;
  window.__TT_IN_MAZE__ = inMaze;

  // Clean 60 FPS cutoff for round-end Autopilot: ONLY stops when <=1 tank survives or roundId switches
  if (window.__TT_CHAOS_END__) {
    const roundSwitched = Boolean(activeRoundId && chaosOriginRoundId && activeRoundId !== chaosOriginRoundId);
    if (!inMaze || roundSwitched) {
      markChaosEventFinished(activeChaosEventId);
      activeChaosEventId = "";
      window.__TT_CHAOS_END__ = false;
      stopAutopilotChaos(localTankInstances, mazeGame);
    } else if (!autopilotInterval) {
      startAutopilotChaos();
    }
  } else if (autopilotInterval) {
    stopAutopilotChaos(localTankInstances, mazeGame);
  }

  updateSmoothOverheadLabelsLive(mazeGame);

  if (mazeGame && window.__TT_IN_MAZE__) {
    suppressPhaserInputs(mazeGame);
  } else if (mazeGame && mazeGame.input && mazeGame.input.onDown) {
    mazeGame.input.onDown.active = true;
  }

  if (!lastBroadcastAt || now - lastBroadcastAt >= 33) {
    lastBroadcastAt = now;
    const allPlayers = Array.from(knownUsers.entries()).map(([pid, username]) => {
      const bot = isBotOrLaika(pid, username, null, null);
      return {
        playerId: pid,
        username,
        isLocal: !bot && (!isOnlineMatch || localIdSet.has(pid)),
        isBot: bot
      };
    });
    const localPlayers = liveTanks.filter((t) => t.isLocal && !t.isBot);

    window.postMessage({
      type: "TT_COMBINED_DATA",
      stateName: inMaze ? "IN_MAZE" : "LOBBY",
      inGameSession,
      coordMode,
      isOnlineMatch,
      gameId,
      roundId: activeRoundId,
      tanks: liveTanks,
      pairGaps,
      localPlayers,
      allPlayers
    }, "*");
  }

  requestAnimationFrame(engineLoop);
}
requestAnimationFrame(engineLoop);