// Pure game engine for Morgh Doni (Hennery).
// The Durable Object in index.js owns networking/persistence; everything
// rule-related lives here so it can be unit-tested with plain Node.

export const CARD_COUNTS = {
  hen: 21, // مرغ
  rooster: 21, // خروس
  nest: 12, // لانه
  fox: 7, // روباه
  trap: 3, // تله
  snake: 2, // مار
};

export const ANIMAL_CARDS = ["hen", "rooster", "fox", "snake"];
export const HAND_SIZE = 4;
export const EGG_SUPPLY = 18;
export const CHICKS_TO_WIN = 3;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

export class GameError extends Error {}

export function buildDeck() {
  const deck = [];
  for (const [card, count] of Object.entries(CARD_COUNTS)) {
    for (let i = 0; i < count; i++) deck.push(card);
  }
  return deck;
}

export function shuffle(cards, random = Math.random) {
  const out = [...cards];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function createRoom(code) {
  return {
    code,
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    hostId: null,
    status: "lobby", // lobby | playing | finished
    players: [], // {id,name,connected,left,hand,eggs,chicks}
    deck: [],
    discard: [],
    eggSupply: EGG_SUPPLY,
    turnIndex: 0,
    pending: null, // fox-defense | trap-choice
    winnerId: null,
    log: [],
    chat: [],
  };
}

function log(room, text) {
  room.log.push({ id: `${Date.now()}-${room.log.length}`, text, at: Date.now() });
  if (room.log.length > 60) room.log = room.log.slice(-60);
}

export function playerById(room, id) {
  return room.players.find((p) => p.id === id) || null;
}

export function addOrReconnectPlayer(room, { id, name }) {
  const existing = playerById(room, id);
  if (existing) {
    existing.name = name || existing.name;
    existing.connected = true;
    existing.left = false;
    return existing;
  }
  if (room.status !== "lobby") {
    throw new GameError("بازی شروع شده و دیگر نمی‌توان به این اتاق پیوست.");
  }
  const active = room.players.filter((p) => !p.left);
  if (active.length >= MAX_PLAYERS) {
    throw new GameError("این اتاق پر است (حداکثر ۶ بازیکن).");
  }
  const player = {
    id,
    name,
    connected: true,
    left: false,
    hand: [],
    eggs: 0,
    chicks: 0,
  };
  room.players.push(player);
  if (!room.hostId) room.hostId = id;
  log(room, `${name} وارد اتاق شد.`);
  return player;
}

export function startGame(room, random = Math.random) {
  const active = room.players.filter((p) => !p.left);
  if (active.length < MIN_PLAYERS) {
    throw new GameError("برای شروع بازی حداقل ۲ بازیکن لازم است.");
  }
  room.players = active;
  room.deck = shuffle(buildDeck(), random);
  room.discard = [];
  room.eggSupply = EGG_SUPPLY;
  room.pending = null;
  room.winnerId = null;
  room.status = "playing";
  for (const player of room.players) {
    player.hand = room.deck.splice(0, HAND_SIZE);
    player.eggs = 0;
    player.chicks = 0;
  }
  // Youngest starts in the tabletop rules; online, the host starts the
  // first game and the winner starts a rematch (handled by caller order).
  const hostIndex = room.players.findIndex((p) => p.id === room.hostId);
  room.turnIndex = hostIndex >= 0 ? hostIndex : 0;
  log(room, "بازی شروع شد. اولین بازیکنی که ۳ جوجه بیاورد برنده است!");
}

export function backToLobby(room) {
  room.status = "lobby";
  room.deck = [];
  room.discard = [];
  room.eggSupply = EGG_SUPPLY;
  room.pending = null;
  room.winnerId = null;
  for (const player of room.players) {
    player.hand = [];
    player.eggs = 0;
    player.chicks = 0;
  }
  log(room, "اتاق به لابی برگشت.");
}

function count(hand, card) {
  return hand.filter((c) => c === card).length;
}

function removeCards(room, player, cards) {
  for (const card of cards) {
    const idx = player.hand.indexOf(card);
    if (idx === -1) throw new GameError("کارت‌های لازم را در دست نداری.");
    player.hand.splice(idx, 1);
    room.discard.push(card);
  }
}

function drawUpToHandSize(room, player, random = Math.random) {
  while (player.hand.length < HAND_SIZE) {
    if (room.deck.length === 0) {
      if (room.discard.length === 0) break;
      room.deck = shuffle(room.discard, random);
      room.discard = [];
      log(room, "دسته کارت‌ها تمام شد؛ کارت‌های باطل‌شده دوباره بُر خوردند.");
    }
    player.hand.push(room.deck.pop());
  }
}

export function currentPlayer(room) {
  return room.players[room.turnIndex] || null;
}

export function validActions(room, playerId) {
  const none = {
    lay: false,
    hatch: false,
    foxTargets: [],
    trapTargets: [],
    snakeTargets: [],
    pass: false,
  };
  if (room.status !== "playing" || room.pending) return none;
  const player = currentPlayer(room);
  if (!player || player.id !== playerId) return none;

  const others = room.players.filter((p) => p.id !== playerId && !p.left);
  const actions = {
    lay:
      count(player.hand, "rooster") >= 1 &&
      count(player.hand, "hen") >= 1 &&
      count(player.hand, "nest") >= 1 &&
      room.eggSupply > 0,
    hatch: player.eggs > 0 && count(player.hand, "hen") >= 2,
    foxTargets:
      count(player.hand, "fox") >= 1
        ? others.filter((p) => p.eggs > 0).map((p) => p.id)
        : [],
    trapTargets:
      count(player.hand, "trap") >= 1
        ? others
            .filter((p) => p.hand.some((c) => ANIMAL_CARDS.includes(c)))
            .map((p) => p.id)
        : [],
    snakeTargets:
      count(player.hand, "snake") >= 1
        ? others.filter((p) => p.eggs > 0).map((p) => p.id)
        : [],
    pass: false,
  };
  // House rule (Nader's request): discarding a card and drawing is
  // always an option on your turn, even if another move is available.
  actions.pass = true;
  return actions;
}

function requireTurn(room, playerId) {
  if (room.status !== "playing") throw new GameError("بازی در جریان نیست.");
  if (room.pending) throw new GameError("اول باید حرکت قبلی کامل شود.");
  const player = currentPlayer(room);
  if (!player || player.id !== playerId) {
    throw new GameError("الان نوبت تو نیست.");
  }
  return player;
}

function finishTurn(room, player, random) {
  if (player.chicks >= CHICKS_TO_WIN) {
    room.status = "finished";
    room.winnerId = player.id;
    room.pending = null;
    log(room, `🎉 ${player.name} با ۳ جوجه برنده بازی شد!`);
    return;
  }
  drawUpToHandSize(room, player, random);
  // Advance, skipping anyone who explicitly left.
  for (let step = 0; step < room.players.length; step++) {
    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    if (!room.players[room.turnIndex].left) break;
  }
}

export function applyAction(room, playerId, action, random = Math.random) {
  const player = requireTurn(room, playerId);
  const valid = validActions(room, playerId);
  const target = action.targetId ? playerById(room, action.targetId) : null;

  switch (action.kind) {
    case "lay": {
      if (!valid.lay) throw new GameError("برای تخم گذاشتن خروس + مرغ + لانه لازم است.");
      removeCards(room, player, ["rooster", "hen", "nest"]);
      room.eggSupply -= 1;
      player.eggs += 1;
      log(room, `${player.name} تخم گذاشت. 🥚`);
      finishTurn(room, player, random);
      break;
    }
    case "hatch": {
      if (!valid.hatch) throw new GameError("برای جوجه آوردن یک تخم و دو کارت مرغ لازم است.");
      removeCards(room, player, ["hen", "hen"]);
      player.eggs -= 1;
      player.chicks += 1;
      log(room, `${player.name} یک جوجه آورد! 🐣 (${player.chicks}/۳)`);
      finishTurn(room, player, random);
      break;
    }
    case "fox": {
      if (!target || !valid.foxTargets.includes(target.id)) {
        throw new GameError("هدف روباه باید تخم‌مرغ داشته باشد.");
      }
      removeCards(room, player, ["fox"]);
      if (count(target.hand, "rooster") >= 2) {
        // Target may discard two roosters to defend; egg stays put
        // until they decide.
        room.pending = { kind: "fox-defense", actorId: player.id, targetId: target.id };
        log(room, `${player.name} با روباه به ${target.name} حمله کرد! 🦊`);
      } else {
        target.eggs -= 1;
        player.eggs += 1;
        log(room, `${player.name} با روباه یک تخم از ${target.name} گرفت. 🦊`);
        finishTurn(room, player, random);
      }
      break;
    }
    case "trap": {
      if (!target || !valid.trapTargets.includes(target.id)) {
        throw new GameError("هدف تله باید کارت حیوان داشته باشد.");
      }
      removeCards(room, player, ["trap"]);
      room.pending = { kind: "trap-choice", actorId: player.id, targetId: target.id };
      log(room, `${player.name} برای ${target.name} تله گذاشت. 🪤`);
      break;
    }
    case "snake": {
      if (!target || !valid.snakeTargets.includes(target.id)) {
        throw new GameError("هدف مار باید تخم‌مرغ داشته باشد.");
      }
      const broken = Math.min(2, target.eggs, Math.max(1, Number(action.count) || 1));
      removeCards(room, player, ["snake"]);
      target.eggs -= broken;
      room.eggSupply += broken;
      log(room, `${player.name} با مار ${broken} تخم ${target.name} را شکست. 🐍`);
      finishTurn(room, player, random);
      break;
    }
    case "pass": {
      // Always allowed (house rule). With a full hand a card must be
      // discarded; with a short hand discarding is optional, then the
      // hand is refilled to four either way.
      const card = action.card;
      if (card) {
        if (!player.hand.includes(card)) {
          throw new GameError("یک کارت برای باطل کردن انتخاب کن.");
        }
        removeCards(room, player, [card]);
        log(room, `${player.name} یک کارت باطل کرد و کارت کشید.`);
      } else if (player.hand.length >= HAND_SIZE) {
        throw new GameError("یک کارت برای باطل کردن انتخاب کن.");
      } else {
        log(room, `${player.name} دستش را کامل کرد.`);
      }
      finishTurn(room, player, random);
      break;
    }
    default:
      throw new GameError("حرکت نامعتبر است.");
  }
}

export function resolvePending(room, playerId, response, random = Math.random) {
  const pending = room.pending;
  if (!pending) throw new GameError("حرکت ناتمامی وجود ندارد.");
  const actor = playerById(room, pending.actorId);
  const target = playerById(room, pending.targetId);
  if (!actor || !target) throw new GameError("بازیکن این حرکت پیدا نشد.");

  if (pending.kind === "fox-defense") {
    if (playerId !== target.id) throw new GameError("فقط بازیکن مورد حمله می‌تواند دفاع کند.");
    if (response.defend) {
      if (count(target.hand, "rooster") < 2) {
        throw new GameError("برای دفاع دو کارت خروس لازم است.");
      }
      removeCards(room, target, ["rooster", "rooster"]);
      log(room, `${target.name} با دو خروس از تخمش دفاع کرد! 🐓🐓`);
    } else {
      target.eggs -= 1;
      actor.eggs += 1;
      log(room, `${actor.name} یک تخم از ${target.name} گرفت. 🦊`);
    }
    room.pending = null;
    finishTurn(room, actor, random);
    return;
  }

  if (pending.kind === "trap-choice") {
    if (playerId !== actor.id) throw new GameError("فقط بازیکنی که تله گذاشته انتخاب می‌کند.");
    const card = response.card;
    if (!ANIMAL_CARDS.includes(card) || !target.hand.includes(card)) {
      throw new GameError("یک کارت حیوان از دست حریف انتخاب کن.");
    }
    removeCards(room, target, [card]);
    log(room, `${actor.name} با تله یک کارت حیوان از ${target.name} باطل کرد. 🪤`);
    room.pending = null;
    finishTurn(room, actor, random);
    return;
  }

  throw new GameError("وضعیت نامعتبر است.");
}

export function publicState(room, viewerId) {
  const viewer = playerById(room, viewerId);
  const turn = currentPlayer(room);
  const pending = room.pending
    ? {
        kind: room.pending.kind,
        actorId: room.pending.actorId,
        targetId: room.pending.targetId,
        // Only the trap setter sees the victim's hand.
        targetHand:
          room.pending.kind === "trap-choice" && viewerId === room.pending.actorId
            ? [...(playerById(room, room.pending.targetId)?.hand || [])]
            : undefined,
        canDefend:
          room.pending.kind === "fox-defense" && viewerId === room.pending.targetId
            ? count(viewer?.hand || [], "rooster") >= 2
            : undefined,
      }
    : null;

  return {
    code: room.code,
    status: room.status,
    hostId: room.hostId,
    youId: viewerId,
    yourHand: viewer ? [...viewer.hand] : [],
    players: room.players
      .filter((p) => !p.left)
      .map((p) => ({
        id: p.id,
        name: p.name,
        connected: p.connected,
        isHost: p.id === room.hostId,
        handCount: p.hand.length,
        eggs: p.eggs,
        chicks: p.chicks,
      })),
    deckCount: room.deck.length,
    discardCount: room.discard.length,
    eggSupply: room.eggSupply,
    turnPlayerId: room.status === "playing" && turn ? turn.id : null,
    pending,
    winnerId: room.winnerId,
    validActions: validActions(room, viewerId),
    log: room.log.slice(-30),
    chat: room.chat.slice(-50),
  };
}
