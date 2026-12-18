// Morgh Doni mobile web client. Vanilla JS, no build step.
// The server (Durable Object) is authoritative: this file only renders
// state and sends intentions (join / action / chat / ...).

const $ = (id) => document.getElementById(id);
const faNum = (n) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));

const CARDS = {
  hen: { emoji: "🐔", label: "مرغ", cls: "" },
  rooster: { emoji: "🐓", label: "خروس", cls: "" },
  nest: { emoji: "🪺", label: "لانه", cls: "" },
  fox: { emoji: "🦊", label: "روباه", cls: "danger" },
  trap: { emoji: "🪤", label: "تله", cls: "special" },
  snake: { emoji: "🐍", label: "مار", cls: "danger" },
};
const CARD_ORDER = ["hen", "rooster", "nest", "fox", "trap", "snake"];
const AVATARS = ["🐔", "🦆", "🦉", "🐦", "🦢", "🦩"];

let ws = null;
let state = null;
let roomCode = null;
let selecting = null; // {kind: 'fox'|'trap'|'snake'} while choosing a target
let intentionalClose = false;
let reconnectTimer = null;
let reconnectDelay = 1000;
let unreadChat = 0;
let lastPendingKey = null;
let lastWinnerKey = null;
let wasMyTurn = false;
let prevHand = null; // hand as of the previous game state (null = not seen yet)
let prevStatus = null;
let newCardFlags = []; // parallel to state.yourHand: which cards just arrived
let lastHandKey = null;

const playerId =
  localStorage.getItem("morgh:playerId") ||
  (() => {
    const id = crypto.randomUUID();
    localStorage.setItem("morgh:playerId", id);
    return id;
  })();

function myName() {
  return $("nameInput").value.trim().slice(0, 24);
}

let toastTimer = null;
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
}

/* ---------------- connection ---------------- */

function setConn(status) {
  $("connDot").className = `conn-dot ${status}`;
}

function connect(code) {
  roomCode = code.toUpperCase();
  intentionalClose = false;
  localStorage.setItem("morgh:session", JSON.stringify({ code: roomCode }));
  history.replaceState(null, "", `/?room=${roomCode}`);

  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/api/rooms/${roomCode}/ws`);

  ws.addEventListener("open", () => {
    setConn("on");
    reconnectDelay = 1000;
    send({ type: "join", playerId, name: myName() || "بازیکن" });
  });

  ws.addEventListener("message", (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === "state") {
      state = msg.state;
      render();
    } else if (msg.type === "chat") {
      // Every chat message pops up at the bottom of the screen.
      showChatPopup(msg.message);
      if (msg.message.playerId !== playerId && $("chatSheet").classList.contains("hidden")) {
        unreadChat += 1;
        renderChatBadge();
      }
    } else if (msg.type === "error") {
      toast(msg.message);
    }
  });

  ws.addEventListener("close", () => {
    setConn("off");
    if (!intentionalClose && roomCode) {
      reconnectTimer = setTimeout(() => connect(roomCode), reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 8000);
    }
  });

  ws.addEventListener("error", () => setConn("off"));
}

function send(data) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

function leaveRoom() {
  intentionalClose = true;
  clearTimeout(reconnectTimer);
  send({ type: "leave" });
  ws?.close();
  ws = null;
  state = null;
  prevHand = null;
  prevStatus = null;
  lastHandKey = null;
  roomCode = null;
  selecting = null;
  localStorage.removeItem("morgh:session");
  history.replaceState(null, "", "/");
  setConn("");
  showScreen("home");
  $("chatBar").classList.add("hidden");
  $("chatSheet").classList.add("hidden");
  $("leaveBtn").classList.add("hidden");
}

/* ---------------- screens & rendering ---------------- */

function showScreen(name) {
  for (const screen of ["home", "lobby", "game"]) {
    $(`${screen}Screen`).classList.toggle("hidden", screen !== name);
  }
}

function me() {
  return state?.players.find((p) => p.id === state.youId) || null;
}
function playerName(id) {
  return state?.players.find((p) => p.id === id)?.name || "بازیکن";
}

function render() {
  if (!state) return;
  $("chatBar").classList.remove("hidden");
  $("leaveBtn").classList.remove("hidden");
  renderChatHistory();

  if (state.status === "lobby") {
    lastWinnerKey = null;
    showScreen("lobby");
    renderLobby();
  } else {
    showScreen("game");
    renderGame();
  }
}

function renderLobby() {
  $("lobbyCode").textContent = state.code;
  $("inviteLink").value = `${location.origin}/?room=${state.code}`;
  $("playerCount").textContent = `(${faNum(state.players.length)} از ۶ نفر)`;
  $("lobbyPlayers").innerHTML = state.players
    .map(
      (p, i) => `<li>
        <span class="dot ${p.connected ? "on" : ""}"></span>
        <span>${AVATARS[i % AVATARS.length]} ${esc(p.name)}${p.id === state.youId ? " (تو)" : ""}</span>
        ${p.isHost ? '<span class="host-tag">👑 سازنده اتاق</span>' : ""}
      </li>`
    )
    .join("");

  const isHost = state.hostId === state.youId;
  const startBtn = $("startBtn");
  startBtn.classList.toggle("hidden", !isHost);
  startBtn.disabled = state.players.length < 2;
  $("lobbyHint").textContent = isHost
    ? state.players.length < 2
      ? "منتظر حداقل یک بازیکن دیگه‌ایم؛ لینک دعوت رو بفرست."
      : "همه آماده‌ان؟ بازی رو شروع کن!"
    : `منتظر ${playerName(state.hostId)} هستیم تا بازی رو شروع کنه…`;
}

function cardHtml(card, asButton = false, disabled = false, isNew = false) {
  const meta = CARDS[card];
  const badge = isNew ? '<span class="new-badge">جدید</span>' : "";
  const inner = `${badge}<span class="emoji">${meta.emoji}</span><span>${meta.label}</span>`;
  const cls = `card ${meta.cls}${isNew ? " new" : ""}`;
  return asButton
    ? `<button type="button" class="${cls}" data-card="${card}" ${disabled ? "disabled" : ""}>${inner}</button>`
    : `<div class="${cls}">${inner}</div>`;
}

// Work out which cards in my hand just arrived (drawn) since the last
// state, so they can be highlighted and announced. Re-renders of the
// same state keep the previous highlight.
function updateNewCards() {
  const handKey = `${state.status}:${state.log.length}:${state.yourHand.join(",")}`;
  if (handKey === lastHandKey) return;
  lastHandKey = handKey;

  if (prevHand === null) {
    // First state after (re)joining: nothing counts as "new".
    newCardFlags = state.yourHand.map(() => false);
  } else {
    const before = prevStatus === "playing" ? prevHand : [];
    const counts = {};
    for (const card of before) counts[card] = (counts[card] || 0) + 1;
    newCardFlags = state.yourHand.map((card) => {
      if (counts[card] > 0) {
        counts[card] -= 1;
        return false;
      }
      return true;
    });
    const arrived = state.yourHand.filter((_, i) => newCardFlags[i]);
    if (arrived.length > 0 && state.status === "playing") {
      const names = arrived.map((c) => `${CARDS[c].emoji} ${CARDS[c].label}`).join("، ");
      toast(`🃏 کارت جدید گرفتی: ${names}`);
      navigator.vibrate?.(40);
    }
  }
  prevHand = [...state.yourHand];
  prevStatus = state.status;
}

function renderGame() {
  const myTurn = state.turnPlayerId === state.youId && !state.pending;
  if (myTurn && !wasMyTurn) navigator.vibrate?.(80);
  wasMyTurn = myTurn;
  if (!myTurn) selecting = null;

  // Turn / pending banner
  const banner = $("turnBanner");
  banner.classList.toggle("mine", myTurn);
  if (state.status === "finished") {
    banner.textContent = `🎉 ${playerName(state.winnerId)} برنده شد!`;
  } else if (state.pending?.kind === "fox-defense") {
    banner.textContent =
      state.pending.targetId === state.youId
        ? "🦊 روباه به تخمت حمله کرده! دفاع می‌کنی؟"
        : `🦊 ${playerName(state.pending.actorId)} به ${playerName(state.pending.targetId)} حمله کرده…`;
  } else if (state.pending?.kind === "trap-choice") {
    banner.textContent =
      state.pending.actorId === state.youId
        ? "🪤 یک کارت حیوان از دست حریف انتخاب کن."
        : `🪤 ${playerName(state.pending.actorId)} تله گذاشته…`;
  } else {
    banner.textContent = myTurn
      ? "✨ نوبت توئه! یک حرکت انجام بده."
      : `⏳ نوبت ${playerName(state.turnPlayerId)} است…`;
  }

  // Scoreboard: everyone's eggs and chicks at a glance.
  $("scoreboard").innerHTML = state.players
    .map(
      (p) => `<span class="score-chip ${state.turnPlayerId === p.id ? "turn" : ""} ${p.id === state.youId ? "me" : ""}">
        ${esc(p.name)}${p.id === state.youId ? " (تو)" : ""} · 🥚 ${faNum(p.eggs)} · 🐣 ${faNum(p.chicks)}/۳
      </span>`
    )
    .join("");

  // Opponents
  const targets = selecting ? state.validActions[`${selecting.kind}Targets`] || [] : [];
  $("opponents").innerHTML = state.players
    .filter((p) => p.id !== state.youId)
    .map((p) => {
      const idx = state.players.findIndex((x) => x.id === p.id);
      const selectable = targets.includes(p.id);
      return `<div class="opponent ${state.turnPlayerId === p.id ? "turn" : ""} ${p.connected ? "" : "offline"} ${selectable ? "selectable" : ""}"
                   data-player="${p.id}" ${selectable ? 'role="button"' : ""}>
        <div class="avatar">${AVATARS[idx % AVATARS.length]}</div>
        <div class="name">${esc(p.name)}${p.isHost ? " 👑" : ""}</div>
        <div class="stats">
          <div class="stat-row">
            <span>🥚 تخم</span>
            <strong>${"🥚".repeat(Math.min(p.eggs, 6))} ${faNum(p.eggs)}</strong>
          </div>
          <div class="stat-row">
            <span>🐣 جوجه</span>
            <strong>${"🐣".repeat(p.chicks)} ${faNum(p.chicks)}/۳</strong>
          </div>
          <div class="stat-hand">🂠 ${faNum(p.handCount)} کارت در دست ${p.connected ? "" : "· آفلاین"}</div>
        </div>
      </div>`;
    })
    .join("");
  document.querySelectorAll(".opponent.selectable").forEach((el) => {
    el.addEventListener("click", () => chooseTarget(el.dataset.player));
  });

  // Table
  $("deckCount").textContent = faNum(state.deckCount);
  $("eggSupply").textContent = faNum(state.eggSupply);
  $("discardCount").textContent = faNum(state.discardCount);

  // Select-target banner
  const selectBanner = $("selectBanner");
  if (selecting) {
    const labels = { fox: "روباه 🦊", trap: "تله 🪤", snake: "مار 🐍" };
    selectBanner.innerHTML = `هدف ${labels[selecting.kind]} رو انتخاب کن <button type="button" id="cancelSelect">لغو</button>`;
    selectBanner.classList.remove("hidden");
    $("cancelSelect").addEventListener("click", () => { selecting = null; renderGame(); });
  } else {
    selectBanner.classList.add("hidden");
  }

  // My area
  const mine = me();
  $("myName").textContent = mine ? `${mine.name} (تو)` : "";
  $("myEggs").textContent = mine
    ? `${"🥚".repeat(mine.eggs) || "🥚 ۰"}  ${"🐣".repeat(mine.chicks)}${mine.chicks ? "" : "🐣 ۰/۳"}`
    : "";
  updateNewCards();
  const sortedHand = state.yourHand
    .map((card, i) => ({ card, isNew: Boolean(newCardFlags[i]) }))
    .sort((a, b) => CARD_ORDER.indexOf(a.card) - CARD_ORDER.indexOf(b.card));
  $("myHand").innerHTML =
    sortedHand.map(({ card, isNew }) => cardHtml(card, false, false, isNew)).join("") ||
    '<p class="hint">کارتی در دست نداری.</p>';

  renderActions(myTurn);

  // Log (newest last, like a story)
  $("gameLog").innerHTML = state.log.map((entry) => `<li>${esc(entry.text)}</li>`).join("");

  handlePendingModal();
  handleWinnerModal();
}

function renderActions(myTurn) {
  const box = $("actions");

  if (state.status === "finished") {
    const isHost = state.hostId === state.youId;
    box.innerHTML = isHost
      ? `<button class="action-btn" id="rematchBtn">🔁 بازی دوباره</button>
         <button class="action-btn" id="lobbyBtn">🏠 برگشت به لابی</button>`
      : `<p class="hint">منتظر سازنده اتاق برای بازی بعدی…</p>`;
    $("rematchBtn")?.addEventListener("click", () => send({ type: "rematch" }));
    $("lobbyBtn")?.addEventListener("click", () => send({ type: "backToLobby" }));
    return;
  }

  const v = state.validActions;
  const defs = [
    { kind: "lay", label: "🥚 تخم بذار", sub: "خروس + مرغ + لانه", enabled: v.lay },
    { kind: "hatch", label: "🐣 جوجه بیار", sub: "دو کارت مرغ", enabled: v.hatch },
    { kind: "fox", label: "🦊 روباه", sub: "تخم حریف رو بدزد", enabled: v.foxTargets.length > 0 },
    { kind: "trap", label: "🪤 تله", sub: "حیوان حریف رو باطل کن", enabled: v.trapTargets.length > 0 },
    { kind: "snake", label: "🐍 مار", sub: "تخم حریف رو بشکن", enabled: v.snakeTargets.length > 0 },
  ];
  // Always available, even when another move is possible.
  defs.push({
    kind: "pass",
    label: "🂠 کارت باطل کن و بکش",
    sub: "همیشه می‌تونی این کار رو بکنی",
    enabled: v.pass,
  });

  box.innerHTML = defs
    .map(
      (d) => `<button type="button" class="action-btn" data-action="${d.kind}"
                ${myTurn && d.enabled ? "" : "disabled"}>${d.label}<small>${d.sub}</small></button>`
    )
    .join("");

  box.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => onAction(btn.dataset.action));
  });
}

function onAction(kind) {
  if (kind === "lay" || kind === "hatch") {
    send({ type: "action", action: { kind } });
  } else if (kind === "pass") {
    if (state.yourHand.length === 0) {
      send({ type: "action", action: { kind: "pass" } });
      return;
    }
    const shortHand = state.yourHand.length < 4;
    openModal(`
      <h3>🂠 کدوم کارت رو باطل می‌کنی؟</h3>
      <div class="hand">${state.yourHand.map((c) => cardHtml(c, true)).join("")}</div>
      ${shortHand ? '<div class="modal-actions"><button class="primary-btn" id="passNoDiscard">بدون باطل کردن، دستم رو کامل کن</button></div>' : ""}
      <div class="modal-actions"><button class="secondary-btn" data-close>لغو</button></div>
    `);
    document.querySelectorAll("#modalContent [data-card]").forEach((el) => {
      el.addEventListener("click", () => {
        closeModal();
        send({ type: "action", action: { kind: "pass", card: el.dataset.card } });
      });
    });
    $("passNoDiscard")?.addEventListener("click", () => {
      closeModal();
      send({ type: "action", action: { kind: "pass" } });
    });
  } else {
    selecting = { kind };
    renderGame();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function chooseTarget(targetId) {
  const kind = selecting?.kind;
  selecting = null;
  if (!kind) return;
  const target = state.players.find((p) => p.id === targetId);

  if (kind === "snake" && target && target.eggs >= 2) {
    openModal(`
      <h3>🐍 چند تخم ${esc(target.name)} رو می‌شکنی؟</h3>
      <div class="modal-actions">
        <button class="primary-btn" data-count="1">۱ تخم 🥚</button>
        <button class="primary-btn" data-count="2">۲ تخم 🥚🥚</button>
      </div>
      <div class="modal-actions"><button class="secondary-btn" data-close>لغو</button></div>
    `);
    document.querySelectorAll("#modalContent [data-count]").forEach((el) => {
      el.addEventListener("click", () => {
        closeModal();
        send({ type: "action", action: { kind, targetId, count: Number(el.dataset.count) } });
      });
    });
    return;
  }
  send({ type: "action", action: { kind, targetId } });
}

/* ---------------- pending moves & winner ---------------- */

function handlePendingModal() {
  const pending = state.pending;
  const key = pending ? `${pending.kind}:${pending.actorId}:${pending.targetId}` : null;
  if (key === lastPendingKey) return;
  lastPendingKey = key;
  if (!pending) { closeModal(); return; }

  if (pending.kind === "fox-defense" && pending.targetId === state.youId) {
    navigator.vibrate?.([80, 60, 80]);
    openModal(`
      <h3>🦊 حمله روباه!</h3>
      <p>${esc(playerName(pending.actorId))} می‌خواد یک تخمت رو بدزده.<br />
         با باطل کردن دو کارت خروس می‌تونی دفاع کنی.</p>
      <div class="modal-actions">
        <button class="primary-btn" id="defendBtn">🐓🐓 دفاع می‌کنم</button>
        <button class="secondary-btn" id="allowBtn">بذار ببره 🥚</button>
      </div>
    `, { dismissible: false });
    $("defendBtn").addEventListener("click", () => {
      closeModal();
      send({ type: "pending", response: { defend: true } });
    });
    $("allowBtn").addEventListener("click", () => {
      closeModal();
      send({ type: "pending", response: { defend: false } });
    });
  }

  if (pending.kind === "trap-choice" && pending.actorId === state.youId) {
    const hand = pending.targetHand || [];
    openModal(`
      <h3>🪤 تله عمل کرد!</h3>
      <p>کارت‌های ${esc(playerName(pending.targetId))} این‌هاست؛ یک کارت حیوان رو باطل کن:</p>
      <div class="hand">
        ${hand.map((c) => cardHtml(c, true, !["hen", "rooster", "fox", "snake"].includes(c))).join("")}
      </div>
    `, { dismissible: false });
    document.querySelectorAll("#modalContent [data-card]:not(:disabled)").forEach((el) => {
      el.addEventListener("click", () => {
        closeModal();
        send({ type: "pending", response: { card: el.dataset.card } });
      });
    });
  }
}

function handleWinnerModal() {
  if (state.status !== "finished") return;
  const key = `${state.winnerId}:${state.log.length}`;
  if (key === lastWinnerKey) return;
  lastWinnerKey = key;
  const iWon = state.winnerId === state.youId;
  const isHost = state.hostId === state.youId;
  if (iWon) navigator.vibrate?.([100, 60, 100, 60, 200]);
  openModal(`
    <div class="winner-emoji">${iWon ? "🏆🐣" : "🐣"}</div>
    <h3>${iWon ? "تو بردی! 🎉" : `${esc(playerName(state.winnerId))} برنده شد!`}</h3>
    <p>${state.players.map((p) => `${esc(p.name)}: 🐣 ${faNum(p.chicks)}`).join(" · ")}</p>
    <div class="modal-actions">
      ${isHost ? '<button class="primary-btn" id="modalRematch">🔁 بازی دوباره</button>' : ""}
      <button class="secondary-btn" data-close>دیدن زمین بازی</button>
    </div>
  `);
  $("modalRematch")?.addEventListener("click", () => {
    closeModal();
    send({ type: "rematch" });
  });
}

/* ---------------- modal ---------------- */

let modalDismissible = true;
function openModal(html, { dismissible = true } = {}) {
  modalDismissible = dismissible;
  $("modalContent").innerHTML = html;
  $("modalBackdrop").classList.remove("hidden");
  document.querySelectorAll("#modalContent [data-close]").forEach((el) =>
    el.addEventListener("click", closeModal)
  );
}
function closeModal() {
  $("modalBackdrop").classList.add("hidden");
  $("modalContent").innerHTML = "";
}
$("modalBackdrop").addEventListener("click", (e) => {
  if (e.target === $("modalBackdrop") && modalDismissible) closeModal();
});

/* ---------------- chat ---------------- */

function showChatPopup(message) {
  const box = $("chatPopups");
  // Keep at most 3 popups stacked at the bottom.
  while (box.children.length >= 3) box.firstElementChild.remove();

  const el = document.createElement("div");
  el.className = `chat-popup ${message.playerId === state?.youId ? "mine" : ""}`;
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = `${message.name}: `;
  el.append(who, document.createTextNode(message.text));
  el.title = "برای دیدن همه پیام‌ها بزن";
  el.addEventListener("click", () => {
    el.remove();
    openChatSheet();
  });
  box.appendChild(el);

  setTimeout(() => {
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 320);
  }, 4500);
}

function renderChatHistory() {
  const box = $("chatMessages");
  const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = (state?.chat || [])
    .map(
      (m) => `<div class="chat-msg ${m.playerId === state.youId ? "mine" : ""}">
                <span class="who">${esc(m.name)}</span>${esc(m.text)}
              </div>`
    )
    .join("") || '<p class="hint">هنوز پیامی نیست؛ اولین نفر باش! 💬</p>';
  if (wasNearBottom || !$("chatSheet").classList.contains("hidden")) {
    box.scrollTop = box.scrollHeight;
  }
}

function renderChatBadge() {
  const badge = $("chatBadge");
  badge.textContent = faNum(unreadChat);
  badge.classList.toggle("hidden", unreadChat === 0);
}

function openChatSheet() {
  $("chatSheet").classList.remove("hidden");
  unreadChat = 0;
  renderChatBadge();
  renderChatHistory();
}

function sendChat(text) {
  const clean = String(text || "").trim().slice(0, 240);
  if (!clean) return;
  send({ type: "chat", text: clean });
}

$("chatSend").addEventListener("click", () => {
  sendChat($("chatInput").value);
  $("chatInput").value = "";
  $("chatInput").focus();
});
$("chatInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("chatSend").click();
});
$("chatToggle").addEventListener("click", () => {
  $("chatSheet").classList.contains("hidden")
    ? openChatSheet()
    : $("chatSheet").classList.add("hidden");
});
$("chatClose").addEventListener("click", () => $("chatSheet").classList.add("hidden"));
document.querySelectorAll(".quick-btn").forEach((btn) =>
  btn.addEventListener("click", () => sendChat(btn.textContent))
);

/* ---------------- home / lobby actions ---------------- */

function requireName() {
  const name = myName();
  if (!name) {
    toast("اول اسمت رو بنویس 🙂");
    $("nameInput").focus();
    return null;
  }
  localStorage.setItem("morgh:name", name);
  return name;
}

$("createBtn").addEventListener("click", async () => {
  if (!requireName()) return;
  $("createBtn").disabled = true;
  try {
    const res = await fetch("/api/rooms", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "ساخت اتاق ممکن نشد.");
    connect(data.code);
  } catch (err) {
    toast(err.message);
  } finally {
    $("createBtn").disabled = false;
  }
});

$("joinBtn").addEventListener("click", async () => {
  if (!requireName()) return;
  const code = $("codeInput").value.trim().toUpperCase();
  if (!code) return toast("کد اتاق رو وارد کن.");
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(code)}`);
    if (!res.ok) return toast("اتاقی با این کد پیدا نشد.");
    const data = await res.json();
    if (data.status !== "lobby") return toast("بازی این اتاق شروع شده است.");
    connect(code);
  } catch {
    toast("اتصال به سرور ممکن نشد.");
  }
});
$("codeInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("joinBtn").click();
});
$("nameInput").addEventListener("change", () => {
  if (myName()) localStorage.setItem("morgh:name", myName());
});

$("startBtn").addEventListener("click", () => send({ type: "start" }));
$("leaveBtn").addEventListener("click", leaveRoom);

$("copyBtn").addEventListener("click", async () => {
  const link = $("inviteLink").value;
  try {
    await navigator.clipboard.writeText(link);
    toast("لینک دعوت کپی شد ✅");
  } catch {
    $("inviteLink").select();
    document.execCommand("copy");
    toast("لینک دعوت کپی شد ✅");
  }
});
$("shareBtn").addEventListener("click", async () => {
  const link = $("inviteLink").value;
  if (navigator.share) {
    try {
      await navigator.share({
        title: "مرغ‌دونی 🐣",
        text: "بیا با هم مرغ‌دونی بازی کنیم!",
        url: link,
      });
    } catch { /* user cancelled */ }
  } else {
    $("copyBtn").click();
  }
});

$("rulesBtn").addEventListener("click", () => {
  openModal(`
    <h3>🐔 قوانین مرغ‌دونی</h3>
    <ol class="rules-list">
      <li>هر بازیکن ۴ کارت دارد. در هر نوبت فقط <b>یک</b> حرکت انجام می‌دهی و آخر نوبت دستت دوباره ۴ کارت می‌شود.</li>
      <li>🥚 <b>تخم بذار:</b> خروس + مرغ + لانه</li>
      <li>🐣 <b>جوجه بیار:</b> دو کارت مرغ روی یک تخمت</li>
      <li>🦊 <b>روباه:</b> یک تخم حریف را بدزد؛ اگر دو خروس داشته باشد می‌تواند دفاع کند.</li>
      <li>🪤 <b>تله:</b> کارت‌های حریف را ببین و یک حیوانش را باطل کن.</li>
      <li>🐍 <b>مار:</b> یک یا دو تخم حریف را بشکن.</li>
      <li>🂠 در هر نوبت، حتی اگر حرکت دیگری داری، می‌توانی یک کارت باطل کنی و کارت بکشی.</li>
      <li>🏆 اولین کسی که <b>۳ جوجه</b> بیاورد برنده است.</li>
    </ol>
    <div class="modal-actions"><button class="primary-btn" data-close>فهمیدم!</button></div>
  `);
});

/* ---------------- boot ---------------- */

$("nameInput").value = localStorage.getItem("morgh:name") || "";
const urlRoom = new URLSearchParams(location.search).get("room");
const savedSession = (() => {
  try { return JSON.parse(localStorage.getItem("morgh:session") || "null"); }
  catch { return null; }
})();

if (urlRoom) $("codeInput").value = urlRoom.toUpperCase();

if ((urlRoom || savedSession?.code) && myName()) {
  // Invite link or a refresh mid-game: jump straight back in.
  connect((urlRoom || savedSession.code).toUpperCase());
} else if (urlRoom) {
  toast("اسمت رو بنویس و «ورود» رو بزن تا وارد اتاق بشی 🐣");
  $("nameInput").focus();
}
