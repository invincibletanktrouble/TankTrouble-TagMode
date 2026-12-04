const DB_URL = "https://tank-tag-default-rtdb.asia-southeast1.firebasedatabase.app";
const SCREEN_TOUCH_DISTANCE = 36;
const TAG_FREEZE_MS = 3000;
const IT_TIME_LIMIT_MS = 30000;
const CHAOS_MAX_MS = 20000;
const MEMBER_TTL_MS = 10000;
const ENABLED_STORAGE_KEY = "tt_touch_tag_enabled_v55";

let tagModeEnabled = localStorage.getItem(ENABLED_STORAGE_KEY) === "1";

let phaserStateName = "LOBBY";
let inGameSession = false;
let coordMode = "SCREEN";
let isOnlineMatch = false;
let activeGameId = "";
let activeRoundId = "";
let lastRoomKey = "";
let roomJoinedAt = 0;
let hasFetchedInitialState = false;
let liveTanks = [];
let pairGaps = {};
let localPlayers = [];
let allPlayers = [];
let activeMemberPids = [];
let memberNames = {};
let closestDist = null;
let lastHeartbeatAt = 0;
let lastLocalPushAt = 0;
let registeredRoom = "";
let registeredPids = new Set();
let isSyncing = false;

let stateStream = null;
let streamRoomKey = "";

let serverTimeOffset = 0;
let clockSynced = false;
let lastSeenEventId = "";
let localFreezeAnchorUntil = 0;
let localItAnchorEnd = 0;
let chaosSawRoundDrop = false;

let state = {
  seq: 0,
  eventId: "",
  it: "",
  frozenTarget: "",
  itAssignedAt: 0,
  frozenUntil: 0,
  eliminated: {},
  winner: "",
  winnerAt: 0,
  roundActive: false,
  chaosEnd: false,
  chaosRoundId: "",
  wins: {},
  playerNames: {}
};

async function syncServerClock() {
  try {
    const id = "c_" + Math.random().toString(36).slice(2, 10);
    const t0 = Date.now();
    const res = await fetch(`${DB_URL}/_clock/${id}.json`, {
      method: "PUT",
      body: JSON.stringify({ ".sv": "timestamp" })
    });
    const serverTs = await res.json();
    const t1 = Date.now();
    if (typeof serverTs === "number") {
      serverTimeOffset = serverTs - Math.round((t0 + t1) / 2);
      clockSynced = true;
    }
    fetch(`${DB_URL}/_clock/${id}.json`, { method: "DELETE" }).catch(() => {});
  } catch (e) {}
}
syncServerClock();
setInterval(() => { if (!clockSynced) syncServerClock(); }, 8000);

function nowMs() {
  return isOnlineMatch ? (Date.now() + serverTimeOffset) : Date.now();
}

function makeEventId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function isBotName(name) {
  const u = String(name || "").trim().toLowerCase();
  return u === "laika" || /^laika[\s_\-\d]*$/i.test(u);
}

function getDisplayName(pid) {
  if (!pid) return "";
  const id = String(pid);
  if (memberNames[id] && !memberNames[id].startsWith("Player_")) return memberNames[id];
  if (state.playerNames && state.playerNames[id] && !state.playerNames[id].startsWith("Player_")) {
    return state.playerNames[id];
  }
  const tank = liveTanks.find((t) => String(t.playerId) === id);
  if (tank && tank.username && !tank.username.startsWith("Player_")) return tank.username;
  const ap = allPlayers.find((p) => String(p.playerId) === id);
  if (ap && ap.username) return ap.username;
  return memberNames[id] || state.playerNames?.[id] || tank?.username || `Player_${id.slice(-4)}`;
}

function getWinCount(pid) {
  return Number(state.wins?.[String(pid)] || 0);
}

function injectGameStyles() {
  if (document.getElementById("tt-tag-sidebar-css")) return;
  const style = document.createElement("style");
  style.id = "tt-tag-sidebar-css";
  style.textContent = `
    .tt-font {
      font-family: 'TankTrouble', 'Arial Black', 'Trebuchet MS', sans-serif !important;
      letter-spacing: 0.2px;
    }
    .tt-outline-sm {
      color: #ffffff;
      text-shadow:
        -1.2px -1.2px 0 #000,
         1.2px -1.2px 0 #000,
        -1.2px  1.2px 0 #000,
         1.2px  1.2px 0 #000,
         0px    1.2px 0 #000;
    }
    #tt-tag-panel {
      box-sizing: border-box;
      width: 100%;
      max-width: 158px;
      margin: 10px auto 6px;
      background: #f5f5f5;
      border: 2.5px solid #444;
      border-radius: 9px;
      box-shadow: 0 3px 0 #333;
      overflow: hidden;
      pointer-events: auto;
      text-align: left;
      z-index: 2147483640;
    }
    #tt-tag-panel.tt-fixed-fallback {
      position: fixed;
      right: 10px;
      top: 325px;
      width: 146px;
      margin: 0;
    }
    #tt-tag-panel * {
      box-sizing: border-box;
    }
    #tt-panel-title {
      padding: 5px 6px;
      background: #2c58d1;
      border-bottom: 2px solid #1a398f;
      text-align: center;
      font-size: 11px;
      font-weight: 900;
      line-height: 1.1;
      transition: background 0.15s ease;
    }
    #tt-switch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 5px 7px;
      background: #e9ecf2;
      border-bottom: 1.5px solid #cfd5e0;
    }
    #tt-switch-label {
      font-size: 9.5px;
      font-weight: 900;
      color: #333;
    }
    .tt-switch {
      position: relative;
      display: inline-block;
      width: 36px;
      height: 18px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .tt-switch input {
      opacity: 0;
      width: 0;
      height: 0;
    }
    .tt-slider {
      position: absolute;
      inset: 0;
      background: #9aa2b1;
      border: 1.5px solid #222;
      border-radius: 18px;
      transition: background 0.18s ease;
    }
    .tt-slider::before {
      content: "";
      position: absolute;
      height: 12px;
      width: 12px;
      left: 1.5px;
      top: 1.5px;
      background: #fff;
      border: 1.5px solid #222;
      border-radius: 50%;
      transition: transform 0.18s ease;
    }
    .tt-switch input:checked + .tt-slider {
      background: #28a745;
    }
    .tt-switch input:checked + .tt-slider::before {
      transform: translateX(17px);
    }
    #tt-panel-body {
      padding: 5px 6px 6px;
      color: #222;
    }
    #tt-status-banner {
      padding: 3px 5px;
      border-radius: 5px;
      background: #2c58d1;
      border: 1.5px solid #000;
      font-size: 9.5px;
      font-weight: 900;
      text-align: center;
      line-height: 1.2;
      word-break: break-word;
    }
    #tt-sub-meta {
      margin-top: 3px;
      font-size: 8.5px;
      font-weight: 800;
      color: #555;
      text-align: center;
      line-height: 1.2;
    }
    #tt-players-list {
      margin-top: 5px;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .tt-p-row {
      display: flex;
      align-items: center;
      gap: 3px;
      padding: 2px 4px;
      border-radius: 4px;
      background: #ffffff;
      border: 1px solid #d2d6de;
      font-size: 9px;
      font-weight: 800;
      line-height: 1.15;
    }
    .tt-p-tag {
      flex-shrink: 0;
      padding: 1px 3px;
      border-radius: 3px;
      font-size: 7.5px;
      font-weight: 900;
      color: #fff;
      border: 1px solid #000;
      text-transform: uppercase;
    }
    .tt-tag-it { background: #e52521; }
    .tt-tag-frz { background: #0095e8; }
    .tt-tag-out { background: #222222; }
    .tt-tag-win { background: #d9a400; color: #111; }
    .tt-tag-run { background: #2c58d1; }
    .tt-p-name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: #1a1a1a;
      font-size: 9px;
    }
    .tt-p-wins {
      flex-shrink: 0;
      font-size: 8.5px;
      font-weight: 900;
      color: #444;
      background: #eef1f6;
      padding: 0 3px;
      border-radius: 3px;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

function findRightSidebarAnchor() {
  const minRightX = Math.max(400, window.innerWidth * 0.62);
  const candidates = document.querySelectorAll("button, a, div");

  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (el.id === "tt-tag-panel" || el.closest("#tt-tag-panel")) continue;
    const txt = (el.textContent || "").trim().toLowerCase();
    if (txt === "join game" && el.children.length <= 2) {
      const r = el.getBoundingClientRect();
      if (r.width >= 60 && r.width <= 260 && r.height >= 16 && r.height <= 80 && r.left >= minRightX) {
        return { el, type: "join" };
      }
    }
  }

  let bestLab = null;
  let bestArea = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (el.id === "tt-tag-panel" || el.closest("#tt-tag-panel")) continue;
    const txt = (el.textContent || "").trim().toLowerCase();
    if (txt.includes("message the laboratory") && txt.includes("got ideas")) {
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.width >= 90 && r.width <= 260 && r.height >= 50 && r.height <= 260 && r.left >= minRightX && area < bestArea) {
        bestArea = area;
        bestLab = el;
      }
    }
  }
  if (bestLab) return { el: bestLab, type: "lab" };
  return null;
}

let mountedAnchorType = "";

function mountSidebarPanel() {
  injectGameStyles();
  if (!document.body) return;

  const oldPill = document.getElementById("tt-tag-pill");
  if (oldPill) oldPill.remove();
  const oldBar = document.getElementById("tt-player-badges-bar");
  if (oldBar) oldBar.remove();

  let panel = document.getElementById("tt-tag-panel");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "tt-tag-panel";
    panel.className = "tt-font";
    panel.innerHTML = `
      <div id="tt-panel-title" class="tt-outline-sm">TAG MODE</div>
      <div id="tt-switch-row">
        <span id="tt-switch-label">OFF</span>
        <label class="tt-switch" title="Turn Tag Mode ON / OFF">
          <input type="checkbox" id="tt-mode-toggle" />
          <span class="tt-slider"></span>
        </label>
      </div>
      <div id="tt-panel-body">
        <div id="tt-status-banner" class="tt-outline-sm">OFF</div>
        <div id="tt-sub-meta">Turn ON to play</div>
        <div id="tt-players-list"></div>
      </div>
    `;

    panel.addEventListener("mousedown", (e) => e.stopPropagation());
    panel.addEventListener("click", (e) => e.stopPropagation());

    const toggleInput = panel.querySelector("#tt-mode-toggle");
    toggleInput.checked = tagModeEnabled;
    toggleInput.addEventListener("change", () => {
      tagModeEnabled = toggleInput.checked;
      localStorage.setItem(ENABLED_STORAGE_KEY, tagModeEnabled ? "1" : "0");
      if (!tagModeEnabled) {
        disableTagModeNow();
      } else {
        lastHeartbeatAt = 0;
        hasFetchedInitialState = false;
        roomJoinedAt = Date.now();
        updateUI();
        gameLoop();
      }
    });
  }

  const anchor = findRightSidebarAnchor();
  if (anchor) {
    if (panel.previousElementSibling !== anchor.el || mountedAnchorType !== anchor.type) {
      panel.classList.remove("tt-fixed-fallback");
      anchor.el.insertAdjacentElement("afterend", panel);
      mountedAnchorType = anchor.type;
    }
  } else if (!panel.isConnected) {
    panel.classList.add("tt-fixed-fallback");
    document.body.appendChild(panel);
    mountedAnchorType = "fixed";
  }
}

function closeStateStream() {
  if (stateStream) {
    try { stateStream.close(); } catch (e) {}
    stateStream = null;
  }
  streamRoomKey = "";
}

function applyServerState(remoteState, fromStream = false, fetchStartedAt = 0) {
  if (!remoteState || typeof remoteState !== "object") return;
  if (!fromStream && fetchStartedAt && fetchStartedAt < lastLocalPushAt + 300) return;

  state = {
    seq: Number(remoteState.seq || 0),
    eventId: String(remoteState.eventId || ""),
    it: String(remoteState.it || ""),
    frozenTarget: String(remoteState.frozenTarget || ""),
    itAssignedAt: Number(remoteState.itAssignedAt || 0),
    frozenUntil: Number(remoteState.frozenUntil || 0),
    eliminated: remoteState.eliminated || {},
    winner: String(remoteState.winner || ""),
    winnerAt: Number(remoteState.winnerAt || 0),
    roundActive: Boolean(remoteState.roundActive),
    chaosEnd: Boolean(remoteState.chaosEnd),
    chaosRoundId: String(remoteState.chaosRoundId || ""),
    wins: remoteState.wins || {},
    playerNames: remoteState.playerNames || {}
  };
  hasFetchedInitialState = true;
  syncLocalAnchorsForState(state);
  pushControlsNow();
  updateUI();
}

function ensureStateStream(room) {
  if (!isOnlineMatch || !tagModeEnabled || !room || room === "local_match") {
    closeStateStream();
    return;
  }
  if (stateStream && streamRoomKey === room) return;

  closeStateStream();
  streamRoomKey = room;

  try {
    const es = new EventSource(`${DB_URL}/rooms/${room}/state.json`);
    es.addEventListener("put", (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg && msg.path === "/" && msg.data) {
          applyServerState(msg.data, true);
        }
      } catch (e) {}
    });
    es.addEventListener("patch", (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg && msg.path === "/" && msg.data && typeof msg.data === "object") {
          applyServerState({ ...state, ...msg.data }, true);
        }
      } catch (e) {}
    });
    es.onerror = () => {
      if (stateStream === es) {
        try { es.close(); } catch (e) {}
        stateStream = null;
        streamRoomKey = "";
      }
    };
    stateStream = es;
  } catch (e) {
    stateStream = null;
    streamRoomKey = "";
  }
}

function disableTagModeNow() {
  closeStateStream();
  unregisterLocalMembers();
  activeMemberPids = [];
  state.roundActive = false;
  state.chaosEnd = false;
  chaosSawRoundDrop = false;
  window.postMessage({
    type: "TT_SYNC_CONTROLS",
    lockGuns: false,
    localIsMember: false,
    localPlayerCount: 0,
    singleLocalFrozen: false,
    frozenSlots: [false, false, false],
    freezeAllLocal: false,
    localFrozenPids: [],
    localOutPids: [],
    localGunLockPids: [],
    chaosEnd: false,
    chaosEventId: "",
    tankRoles: {},
    overheadLabels: {}
  }, "*");
  updateUI();
}

function getActiveRoom() {
  if (!isOnlineMatch) return "local_match";
  if (activeGameId) {
    return "game_" + activeGameId.replace(/[^a-zA-Z0-9_-]/g, "");
  }
  return "rm_solo_default";
}

function getMyLocalHumanPlayers() {
  if (!isOnlineMatch) {
    return liveTanks.filter((t) => !t.isBot && !isBotName(t.username));
  }
  const fromLive = liveTanks.filter((t) => t.isLocal && !t.isBot && !isBotName(t.username));
  if (fromLive.length > 0) return fromLive;
  return localPlayers.filter((p) => !p.isBot && !isBotName(p.username));
}

function getMyPids() {
  return getMyLocalHumanPlayers().map((p) => String(p.playerId));
}

function isActivelyInGame() {
  return phaserStateName === "IN_MAZE" && liveTanks.length >= 2;
}

function syncLocalAnchorsForState(nextState) {
  const ev = String(nextState.eventId || "");
  if (!ev || ev === lastSeenEventId) return;
  lastSeenEventId = ev;

  const now = nowMs();
  const localNow = Date.now();

  if (nextState.roundActive && nextState.frozenTarget && nextState.frozenUntil > 0) {
    const serverRem = nextState.frozenUntil - now;
    const clampedRem = (clockSynced && serverRem > 400 && serverRem <= TAG_FREEZE_MS + 500)
      ? serverRem
      : TAG_FREEZE_MS;
    localFreezeAnchorUntil = localNow + clampedRem;
  } else {
    localFreezeAnchorUntil = 0;
  }

  if (nextState.roundActive && nextState.itAssignedAt > 0) {
    const serverItRem = IT_TIME_LIMIT_MS - (now - nextState.itAssignedAt);
    const clampedItRem = (clockSynced && serverItRem > 1000 && serverItRem <= IT_TIME_LIMIT_MS + 1000)
      ? serverItRem
      : IT_TIME_LIMIT_MS;
    localItAnchorEnd = localNow + clampedItRem;
  } else {
    localItAnchorEnd = 0;
  }

  if (nextState.chaosEnd) {
    chaosSawRoundDrop = false;
  }
}

function getFreezeRemainingMs() {
  if (!state.roundActive || !state.frozenTarget || state.chaosEnd) return 0;
  if (localFreezeAnchorUntil > 0) return Math.max(0, localFreezeAnchorUntil - Date.now());
  return state.frozenUntil > 0 ? Math.max(0, state.frozenUntil - nowMs()) : 0;
}

function getItRemainingMs() {
  if (!state.roundActive || !state.it || state.chaosEnd) return 0;
  if (localItAnchorEnd > 0) return Math.max(0, localItAnchorEnd - Date.now());
  return Math.max(0, IT_TIME_LIMIT_MS - (nowMs() - state.itAssignedAt));
}

function isPidCurrentlyFrozen(pid) {
  return Boolean(
    state.roundActive &&
    !state.chaosEnd &&
    state.frozenTarget &&
    String(state.frozenTarget) === String(pid) &&
    getFreezeRemainingMs() > 0
  );
}

function buildUpdatedWinsAndNames(activePids, winnerPidToIncrement = null) {
  const updatedWins = { ...(state.wins || {}) };
  const updatedNames = { ...(state.playerNames || {}) };

  for (let i = 0; i < activePids.length; i++) {
    const pid = String(activePids[i]);
    if (typeof updatedWins[pid] !== "number") updatedWins[pid] = 0;
    const nm = getDisplayName(pid);
    if (nm) updatedNames[pid] = nm;
  }

  if (winnerPidToIncrement) {
    const wPid = String(winnerPidToIncrement);
    updatedWins[wPid] = (typeof updatedWins[wPid] === "number" ? updatedWins[wPid] : 0) + 1;
    const wNm = getDisplayName(wPid);
    if (wNm) updatedNames[wPid] = wNm;
  }

  return { updatedWins, updatedNames };
}

function pushControlsNow() {
  if (!tagModeEnabled) {
    window.postMessage({
      type: "TT_SYNC_CONTROLS",
      lockGuns: false,
      localIsMember: false,
      localPlayerCount: 0,
      singleLocalFrozen: false,
      frozenSlots: [false, false, false],
      freezeAllLocal: false,
      localFrozenPids: [],
      localOutPids: [],
      localGunLockPids: [],
      chaosEnd: false,
      chaosEventId: "",
      tankRoles: {},
      overheadLabels: {}
    }, "*");
    return;
  }

  const hasEnoughMembers = activeMemberPids.length >= 2;
  const memberSet = new Set(activeMemberPids);
  const myPidSet = new Set(getMyPids());
  const myPids = Array.from(myPidSet);
  const localIsMember = hasEnoughMembers && myPids.some((id) => memberSet.has(id));

  const roundSwitched = Boolean(activeRoundId && state.chaosRoundId && activeRoundId !== state.chaosRoundId);
  const inChaos = Boolean(state.chaosEnd && !chaosSawRoundDrop && !roundSwitched && localIsMember && isActivelyInGame());

  const timeLeft = Math.max(0, Math.ceil(getItRemainingMs() / 1000));
  const freezeLeft = Math.max(0, Math.ceil(getFreezeRemainingMs() / 1000));

  const localFrozenPids = [];
  const localOutPids = [];
  const localGunLockPids = [];
  const tankRoles = {};
  const overheadLabels = {};

  for (let i = 0; i < liveTanks.length; i++) {
    const t = liveTanks[i];
    const pid = String(t.playerId);
    if (t.isBot || isBotName(t.username) || !memberSet.has(pid)) {
      tankRoles[pid] = "RUN";
      continue;
    }

    const isOut = !inChaos && Boolean(state.eliminated && state.eliminated[pid]);
    const isIt = !inChaos && hasEnoughMembers && state.roundActive && String(state.it) === pid;
    const isFrozen = !inChaos && hasEnoughMembers && isPidCurrentlyFrozen(pid);

    if (hasEnoughMembers && myPidSet.has(pid) && !inChaos) {
      if (state.roundActive) localGunLockPids.push(pid);
      if (isOut || isFrozen) localFrozenPids.push(pid);
      if (isOut) localOutPids.push(pid);
    }

    if (!hasEnoughMembers || !state.roundActive || inChaos) {
      tankRoles[pid] = "RUN";
    } else if (isOut) {
      tankRoles[pid] = "OUT";
      overheadLabels[pid] = { text: "OUT", color: "#b0b0b0" };
    } else if (isIt) {
      tankRoles[pid] = "IT";
      overheadLabels[pid] = isFrozen
        ? { text: `FROZEN ${freezeLeft}s`, color: "#4fd1ff" }
        : { text: `IT ${timeLeft}s`, color: "#ff3b30" };
    } else {
      tankRoles[pid] = "RUN";
    }
  }

  const singleLocalFrozen = Boolean(!inChaos && localIsMember && myPids.length === 1 && localFrozenPids.includes(myPids[0]));

  const frozenSlots = [false, false, false];
  let freezeAllLocal = false;
  if (localIsMember && !inChaos && coordMode !== "WORLD") {
    if (myPids.length === 1) {
      freezeAllLocal = localFrozenPids.includes(myPids[0]);
    } else if (myPids.length > 1) {
      for (let idx = 0; idx < Math.min(3, myPids.length); idx++) {
        frozenSlots[idx] = localFrozenPids.includes(myPids[idx]);
      }
    }
  }

  window.postMessage({
    type: "TT_SYNC_CONTROLS",
    lockGuns: hasEnoughMembers && state.roundActive && localIsMember && !inChaos,
    localIsMember,
    localPlayerCount: myPids.length,
    singleLocalFrozen,
    frozenSlots,
    freezeAllLocal,
    localFrozenPids,
    localOutPids,
    localGunLockPids,
    chaosEnd: inChaos,
    chaosEventId: inChaos ? String(state.eventId || "") : "",
    tankRoles,
    overheadLabels
  }, "*");
}

function unregisterLocalMembers() {
  if (!registeredRoom || registeredPids.size === 0) return;
  const room = registeredRoom;
  const pids = Array.from(registeredPids);
  registeredPids.clear();
  pids.forEach((pid) => {
    fetch(`${DB_URL}/rooms/${room}/members/${encodeURIComponent(pid)}.json`, {
      method: "DELETE"
    }).catch(() => {});
  });
}

window.addEventListener("beforeunload", () => {
  closeStateStream();
  unregisterLocalMembers();
});

mountSidebarPanel();
setInterval(mountSidebarPanel, 1200);

window.addEventListener("message", (event) => {
  if (event.data?.type === "TT_COMBINED_DATA") {
    phaserStateName = event.data.stateName || "LOBBY";
    inGameSession = Boolean(event.data.inGameSession);
    if (event.data.coordMode) coordMode = event.data.coordMode;
    isOnlineMatch = Boolean(event.data.isOnlineMatch);
    activeGameId = event.data.gameId || "";
    activeRoundId = event.data.roundId || "";
    liveTanks = event.data.tanks || [];
    pairGaps = event.data.pairGaps || {};
    localPlayers = event.data.localPlayers || [];
    allPlayers = event.data.allPlayers || [];

    for (let i = 0; i < liveTanks.length; i++) {
      const t = liveTanks[i];
      if (t.username && !t.username.startsWith("Player_")) {
        memberNames[String(t.playerId)] = t.username;
      }
    }

    // Only mark chaos round drop when <=1 tank survives OR roundId actually switched
    if (state.chaosEnd) {
      if (liveTanks.length <= 1) {
        chaosSawRoundDrop = true;
      }
      if (activeRoundId && state.chaosRoundId && activeRoundId !== state.chaosRoundId) {
        chaosSawRoundDrop = true;
      }
    }

    if (!tagModeEnabled) {
      pushControlsNow();
      return;
    }

    if (!isOnlineMatch && isActivelyInGame()) {
      activeMemberPids = liveTanks
        .filter((t) => !t.isBot && !isBotName(t.username))
        .map((t) => String(t.playerId));
    }

    checkTouchCollision();
    pushControlsNow();
  }
});

function getPairCheck(tankA, tankB) {
  const pA = String(tankA.playerId);
  const pB = String(tankB.playerId);
  if (coordMode === "WORLD") {
    const key = pA < pB ? `${pA}|${pB}` : `${pB}|${pA}`;
    const info = pairGaps[key];
    if (info && typeof info.gap === "number") {
      return { gap: info.gap, touching: Boolean(info.touching) };
    }
  }
  const dist = Math.hypot(tankA.x - tankB.x, tankA.y - tankB.y);
  return {
    gap: coordMode === "WORLD" ? Number(dist.toFixed(1)) : Math.round(dist),
    touching: dist <= (coordMode === "WORLD" ? 3.8 : SCREEN_TOUCH_DISTANCE)
  };
}

let tagLock = false;
function checkTouchCollision() {
  closestDist = null;
  if (!tagModeEnabled || !isActivelyInGame() || activeMemberPids.length < 2 || state.chaosEnd) return;

  const memberSet = new Set(activeMemberPids);
  const memberTanks = liveTanks.filter((t) => !t.isBot && !isBotName(t.username) && memberSet.has(String(t.playerId)));
  const itTank = memberTanks.find((t) => String(t.playerId) === String(state.it));

  let minGap = Infinity;
  let touchedPid = null;
  let isTouchingNow = false;

  if (itTank) {
    for (let i = 0; i < memberTanks.length; i++) {
      const other = memberTanks[i];
      const otherPid = String(other.playerId);
      if (otherPid === String(itTank.playerId)) continue;
      if (state.eliminated && state.eliminated[otherPid]) continue;

      const check = getPairCheck(itTank, other);
      if (check.touching && !isTouchingNow) {
        isTouchingNow = true;
        touchedPid = otherPid;
        minGap = check.gap;
      } else if (check.gap < minGap) {
        minGap = check.gap;
        if (!isTouchingNow) touchedPid = otherPid;
      }
    }
  } else {
    for (let i = 0; i < memberTanks.length; i++) {
      for (let j = i + 1; j < memberTanks.length; j++) {
        const check = getPairCheck(memberTanks[i], memberTanks[j]);
        if (check.gap < minGap) minGap = check.gap;
      }
    }
  }

  if (minGap !== Infinity) {
    closestDist = coordMode === "WORLD" ? Number(minGap.toFixed(1)) : Math.round(minGap);
  }

  if (!state.roundActive || tagLock || !itTank) return;
  if (isPidCurrentlyFrozen(state.it)) return;

  const myPids = getMyPids();
  if (!myPids.includes(String(state.it))) return;

  if (isTouchingNow && touchedPid) {
    tagLock = true;
    transferTag(false, false, touchedPid).finally(() => {
      setTimeout(() => (tagLock = false), 350);
    });
  }
}

async function sendMemberHeartbeat(room) {
  const now = nowMs();
  if (registeredRoom && registeredRoom !== room) {
    unregisterLocalMembers();
  }
  if (now - lastHeartbeatAt < 2000 && registeredRoom === room) return;
  lastHeartbeatAt = now;
  registeredRoom = room;

  const myHumans = getMyLocalHumanPlayers();
  await Promise.all(
    myHumans.map((p) => {
      const pid = String(p.playerId);
      registeredPids.add(pid);
      return fetch(`${DB_URL}/rooms/${room}/members/${encodeURIComponent(pid)}.json`, {
        method: "PUT",
        body: JSON.stringify({
          pid,
          username: getDisplayName(pid),
          lastSeen: now
        })
      }).catch(() => {});
    })
  );
}

async function declareWinner(winnerPid, eliminatedMap) {
  const activePids = [...activeMemberPids];
  const shouldIncrement = !state.winner;
  const { updatedWins, updatedNames } = buildUpdatedWinsAndNames(
    activePids,
    shouldIncrement ? winnerPid : null
  );
  chaosSawRoundDrop = false;
  await pushState({
    eventId: makeEventId(),
    it: "",
    frozenTarget: "",
    itAssignedAt: 0,
    frozenUntil: 0,
    eliminated: eliminatedMap || {},
    winner: String(winnerPid),
    winnerAt: nowMs(),
    roundActive: false,
    chaosEnd: true,
    chaosRoundId: activeRoundId,
    wins: updatedWins,
    playerNames: updatedNames
  });
}

async function transferTag(eliminateCurrentIt = false, freshStart = false, touchedTargetPid = null) {
  if (!tagModeEnabled) return;
  const activePids = [...activeMemberPids];
  if (activePids.length < 2) return;

  const updatedEliminated = freshStart ? {} : { ...(state.eliminated || {}) };
  if (eliminateCurrentIt && state.it) {
    updatedEliminated[String(state.it)] = true;
  }

  const alive = activePids.filter((pid) => !updatedEliminated[pid]);

  if (alive.length === 1 && activePids.length >= 2) {
    await declareWinner(alive[0], updatedEliminated);
    return;
  }

  if (alive.length === 0) {
    if (!freshStart) await transferTag(false, true);
    return;
  }

  let nextIt = touchedTargetPid && alive.includes(String(touchedTargetPid)) && String(touchedTargetPid) !== String(state.it)
    ? String(touchedTargetPid)
    : null;

  if (!nextIt) {
    const candidates = (!freshStart && alive.length > 1) ? alive.filter((p) => p !== String(state.it)) : alive;
    nextIt = candidates[Math.floor(Math.random() * candidates.length)];
  }

  const wasTaggedByTouch = Boolean(touchedTargetPid && !eliminateCurrentIt && !freshStart);
  const now = nowMs();
  const { updatedWins, updatedNames } = buildUpdatedWinsAndNames(activePids, null);
  chaosSawRoundDrop = false;

  await pushState({
    eventId: makeEventId(),
    it: nextIt,
    frozenTarget: wasTaggedByTouch ? nextIt : "",
    itAssignedAt: now,
    frozenUntil: wasTaggedByTouch ? (now + TAG_FREEZE_MS) : 0,
    eliminated: updatedEliminated,
    winner: "",
    winnerAt: 0,
    roundActive: true,
    chaosEnd: false,
    chaosRoundId: "",
    wins: updatedWins,
    playerNames: updatedNames
  });
}

async function pushState(partialState) {
  const nextSeq = (Number(state.seq) || 0) + 1;
  const newState = { ...partialState, seq: nextSeq };
  lastLocalPushAt = Date.now();
  state = newState;
  syncLocalAnchorsForState(state);
  pushControlsNow();
  updateUI();
  if (!isOnlineMatch) return;

  const room = getActiveRoom();
  await fetch(`${DB_URL}/rooms/${room}/state.json`, {
    method: "PUT",
    body: JSON.stringify(newState)
  }).catch(() => {});
}

async function gameLoop() {
  if (isSyncing) return;
  isSyncing = true;

  try {
    mountSidebarPanel();

    if (!tagModeEnabled) {
      disableTagModeNow();
      return;
    }

    if (!isActivelyInGame()) {
      if (inGameSession && state.chaosEnd) {
        chaosSawRoundDrop = true;
        pushControlsNow();
        updateUI();
        return;
      }
      if (!inGameSession) {
        closeStateStream();
        unregisterLocalMembers();
        activeMemberPids = [];
        hasFetchedInitialState = false;
        state.roundActive = false;
        state.chaosEnd = false;
        chaosSawRoundDrop = false;
      }
      pushControlsNow();
      updateUI();
      return;
    }

    const room = getActiveRoom();
    if (lastRoomKey !== room) {
      closeStateStream();
      hasFetchedInitialState = false;
      roomJoinedAt = Date.now();
      lastSeenEventId = "";
      localFreezeAnchorUntil = 0;
      localItAnchorEnd = 0;
      chaosSawRoundDrop = false;
      state = {
        seq: 0,
        eventId: "",
        it: "",
        frozenTarget: "",
        itAssignedAt: 0,
        frozenUntil: 0,
        eliminated: {},
        winner: "",
        winnerAt: 0,
        roundActive: false,
        chaosEnd: false,
        chaosRoundId: "",
        wins: {},
        playerNames: {}
      };
    }
    lastRoomKey = room;

    const now = nowMs();
    const myPids = getMyPids();

    if (isOnlineMatch) {
      ensureStateStream(room);
      await sendMemberHeartbeat(room);

      const fetchStartedAt = Date.now();
      const [res, mRes] = await Promise.all([
        fetch(`${DB_URL}/rooms/${room}/state.json`),
        fetch(`${DB_URL}/rooms/${room}/members.json`)
      ]);
      const [remoteState, membersData] = await Promise.all([res.json(), mRes.json()]);

      const liveHumanPids = new Set(
        liveTanks
          .filter((t) => !t.isBot && !isBotName(t.username))
          .map((t) => String(t.playerId))
      );

      const syncedPids = [];
      for (const [pidKey, m] of Object.entries(membersData || {})) {
        const pid = String(m?.pid || pidKey);
        if (m && (now - m.lastSeen < MEMBER_TTL_MS) && liveHumanPids.has(pid) && !isBotName(m.username)) {
          syncedPids.push(pid);
          if (m.username && !m.username.startsWith("Player_")) {
            memberNames[pid] = m.username;
          }
        }
      }

      for (let i = 0; i < myPids.length; i++) {
        if (liveHumanPids.has(myPids[i]) && !syncedPids.includes(myPids[i])) {
          syncedPids.push(myPids[i]);
        }
      }
      activeMemberPids = [...new Set(syncedPids)].sort();

      if (remoteState) {
        applyServerState(remoteState, false, fetchStartedAt);
      } else {
        hasFetchedInitialState = true;
      }
    } else {
      closeStateStream();
      hasFetchedInitialState = true;
      activeMemberPids = liveTanks
        .filter((t) => !t.isBot && !isBotName(t.username))
        .map((t) => String(t.playerId));
    }

    if (activeMemberPids.length >= 2 && hasFetchedInitialState) {
      const isHost = !isOnlineMatch || myPids.includes(activeMemberPids[0]);
      const settled = !isOnlineMatch || (Date.now() - roomJoinedAt >= 700);

      if (isHost && state.chaosEnd) {
        const roundChanged = Boolean(activeRoundId && state.chaosRoundId && activeRoundId !== state.chaosRoundId);
        const timedOut = state.winnerAt > 0 && (now - state.winnerAt >= CHAOS_MAX_MS);
        if (chaosSawRoundDrop || roundChanged || timedOut) {
          await transferTag(false, true);
          return;
        }
      }

      if (isHost && settled && state.roundActive && !state.chaosEnd) {
        const alivePids = activeMemberPids.filter((pid) => !(state.eliminated && state.eliminated[pid]));

        if (alivePids.length === 1) {
          await declareWinner(alivePids[0], state.eliminated || {});
          return;
        }
        if (alivePids.length === 0) {
          await transferTag(false, true);
          return;
        }
        if (!state.it || !alivePids.includes(String(state.it))) {
          await transferTag(false, false);
          return;
        }
      }

      if (isHost && settled && state.roundActive && !state.chaosEnd && state.itAssignedAt > 0 && now - state.itAssignedAt > IT_TIME_LIMIT_MS + 5000) {
        await transferTag(false, true);
        return;
      }

      if (isHost && settled && !state.roundActive && !state.winner && !state.chaosEnd) {
        await transferTag(false, true);
        return;
      }

      if (state.roundActive && !state.chaosEnd && getItRemainingMs() <= 0 && state.itAssignedAt > 0) {
        const isItLocal = myPids.includes(String(state.it));
        const hostBackup = isHost && (now - state.itAssignedAt >= IT_TIME_LIMIT_MS + 1500);
        if (!isOnlineMatch || isItLocal || hostBackup) {
          await transferTag(true, false);
        }
      }
    } else if (activeMemberPids.length < 2 && hasFetchedInitialState) {
      if (state.roundActive || state.chaosEnd || state.winner) {
        const cleanState = {
          eventId: makeEventId(),
          it: "",
          frozenTarget: "",
          itAssignedAt: 0,
          frozenUntil: 0,
          eliminated: {},
          winner: "",
          winnerAt: 0,
          roundActive: false,
          chaosEnd: false,
          chaosRoundId: "",
          wins: { ...(state.wins || {}) },
          playerNames: { ...(state.playerNames || {}) }
        };
        if (isOnlineMatch && activeMemberPids.length === 1 && myPids.includes(activeMemberPids[0])) {
          await pushState(cleanState);
        } else {
          state = { ...cleanState, seq: state.seq };
        }
      }
    }

    pushControlsNow();
    updateUI();
  } catch (e) {
  } finally {
    isSyncing = false;
  }
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function updateUI() {
  const titleEl = document.getElementById("tt-panel-title");
  const swLabel = document.getElementById("tt-switch-label");
  const swInput = document.getElementById("tt-mode-toggle");
  const bannerEl = document.getElementById("tt-status-banner");
  const metaEl = document.getElementById("tt-sub-meta");
  const listEl = document.getElementById("tt-players-list");
  if (!titleEl || !bannerEl || !metaEl || !listEl) return;

  if (swInput && swInput.checked !== tagModeEnabled) swInput.checked = tagModeEnabled;
  if (swLabel) {
    swLabel.textContent = tagModeEnabled ? "ON" : "OFF";
    swLabel.style.color = tagModeEnabled ? "#1e7e34" : "#666";
  }

  if (!tagModeEnabled) {
    titleEl.style.background = "#5a6270";
    titleEl.style.borderBottomColor = "#3d434d";
    bannerEl.style.background = "#6c757d";
    bannerEl.textContent = "MODE OFF";
    metaEl.textContent = "Switch ON to play";
    listEl.innerHTML = "";
    return;
  }

  if (!isActivelyInGame()) {
    if (inGameSession && state.chaosEnd) {
      titleEl.style.background = "#d9a400";
      titleEl.style.borderBottomColor = "#9c7500";
      bannerEl.style.background = "#e0a800";
      bannerEl.textContent = "NEXT MAZE...";
      metaEl.textContent = `${getDisplayName(state.winner)} won!`;
      return;
    }
    titleEl.style.background = "#2c58d1";
    titleEl.style.borderBottomColor = "#1a398f";
    bannerEl.style.background = "#2c58d1";
    bannerEl.textContent = "LOBBY";
    metaEl.textContent = "Join a match to start";
    listEl.innerHTML = "";
    return;
  }

  const shortRoom = activeGameId ? activeGameId.replace(/^gc-/, "") : (isOnlineMatch ? "ON" : "LOCAL");
  const unit = coordMode === "WORLD" ? "u" : "px";
  const distTxt = closestDist !== null ? ` · ${closestDist}${unit}` : "";

  if (activeMemberPids.length < 2) {
    titleEl.style.background = "#2c58d1";
    titleEl.style.borderBottomColor = "#1a398f";
    bannerEl.style.background = "#2c58d1";
    bannerEl.textContent = isOnlineMatch
      ? `MOD USERS (${activeMemberPids.length}/2)`
      : `LOCAL (${activeMemberPids.length}/2)`;
    metaEl.textContent = isOnlineMatch
      ? `Room ${shortRoom} · Need 2+ ON`
      : `Need 2+ humans`;
  } else if (state.winner || state.chaosEnd) {
    titleEl.style.background = "#d9a400";
    titleEl.style.borderBottomColor = "#9c7500";
    bannerEl.style.background = "#e0a800";
    bannerEl.textContent = `${getDisplayName(state.winner)} WINS!`;
    metaEl.textContent = chaosSawRoundDrop ? `STARTING NEXT...` : `AUTO-SHOOT · ${shortRoom}`;
  } else if (!state.roundActive || !state.it) {
    titleEl.style.background = "#2c58d1";
    titleEl.style.borderBottomColor = "#1a398f";
    bannerEl.style.background = "#2c58d1";
    bannerEl.textContent = `SYNCING (${activeMemberPids.length}P)`;
    metaEl.textContent = `${shortRoom}${distTxt}`;
  } else {
    const timeLeft = Math.max(0, Math.ceil(getItRemainingMs() / 1000));
    const freezeLeft = Math.max(0, Math.ceil(getFreezeRemainingMs() / 1000));
    const isFrozenActive = isPidCurrentlyFrozen(state.it);

    if (isFrozenActive) {
      titleEl.style.background = "#0095e8";
      titleEl.style.borderBottomColor = "#00669e";
      bannerEl.style.background = "#0095e8";
      bannerEl.textContent = `FROZEN ${freezeLeft}s`;
      metaEl.textContent = `${getDisplayName(state.frozenTarget)} · ${shortRoom}`;
    } else {
      titleEl.style.background = "#e52521";
      titleEl.style.borderBottomColor = "#92120f";
      bannerEl.style.background = "#e52521";
      bannerEl.textContent = `IT (${timeLeft}s)`;
      metaEl.textContent = `${shortRoom}${distTxt}`;
    }
  }

  const sortedPids = [...activeMemberPids].sort((a, b) => {
    const score = (pid) => {
      if (String(state.winner) === pid) return 0;
      if (state.roundActive && String(state.it) === pid) return 1;
      if (state.eliminated && state.eliminated[pid]) return 3;
      return 2;
    };
    return score(a) - score(b) || getWinCount(b) - getWinCount(a) || getDisplayName(a).localeCompare(getDisplayName(b));
  });

  const rowsHtml = sortedPids.map((pid) => {
    const name = escapeHtml(getDisplayName(pid));
    const w = getWinCount(pid);
    const isWinner = String(state.winner) === pid;
    const isOut = !state.chaosEnd && Boolean(state.eliminated && state.eliminated[pid]);
    const isIt = !state.chaosEnd && state.roundActive && String(state.it) === pid;
    const isFrozen = isPidCurrentlyFrozen(pid);

    let tagCls = "tt-tag-run";
    let tagTxt = "RUN";
    if (isWinner) { tagCls = "tt-tag-win"; tagTxt = "WIN"; }
    else if (isOut) { tagCls = "tt-tag-out"; tagTxt = "OUT"; }
    else if (isFrozen) { tagCls = "tt-tag-frz"; tagTxt = "FRZ"; }
    else if (isIt) { tagCls = "tt-tag-it"; tagTxt = "IT"; }

    return `
      <div class="tt-p-row" title="${name} (${w} wins)">
        <span class="tt-p-tag ${tagCls}">${tagTxt}</span>
        <span class="tt-p-name">${name}</span>
        <span class="tt-p-wins">${w}W</span>
      </div>
    `;
  }).join("");

  if (listEl.__lastHtml !== rowsHtml) {
    listEl.innerHTML = rowsHtml;
    listEl.__lastHtml = rowsHtml;
  }
}

setInterval(gameLoop, 300);