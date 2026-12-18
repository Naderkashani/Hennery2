import assert from "node:assert/strict";
import test from "node:test";
import {
  applyAction,
  buildDeck,
  createRoom,
  addOrReconnectPlayer,
  publicState,
  resolvePending,
  startGame,
  validActions,
} from "./game.js";

function roomWithPlayers(names = ["الف", "ب"]) {
  const room = createRoom("TEST12");
  names.forEach((name, i) =>
    addOrReconnectPlayer(room, { id: `player-${i + 1}`, name })
  );
  startGame(room, () => 0.5);
  return room;
}

// Put the game into a known state for a scenario.
function rig(room, { hands, eggs = [0, 0], chicks = [0, 0], turn = 0 }) {
  room.players.forEach((p, i) => {
    p.hand = [...hands[i]];
    p.eggs = eggs[i] ?? 0;
    p.chicks = chicks[i] ?? 0;
  });
  room.deck = ["hen", "rooster", "nest", "hen", "rooster", "nest", "hen", "hen"];
  room.discard = [];
  room.eggSupply = 18 - eggs.reduce((a, b) => a + b, 0);
  room.turnIndex = turn;
  room.pending = null;
  room.status = "playing";
}

test("deck has the tabletop composition (66 cards)", () => {
  const deck = buildDeck();
  assert.equal(deck.length, 66);
  const count = (c) => deck.filter((x) => x === c).length;
  assert.equal(count("hen"), 21);
  assert.equal(count("rooster"), 21);
  assert.equal(count("nest"), 12);
  assert.equal(count("fox"), 7);
  assert.equal(count("trap"), 3);
  assert.equal(count("snake"), 2);
});

test("start deals 4 cards each and host begins", () => {
  const room = roomWithPlayers(["الف", "ب", "ج"]);
  assert.equal(room.status, "playing");
  assert.ok(room.players.every((p) => p.hand.length === 4));
  assert.equal(room.players[room.turnIndex].id, room.hostId);
  assert.equal(room.deck.length, 66 - 12);
});

test("lay an egg with rooster + hen + nest, then draw back to 4", () => {
  const room = roomWithPlayers();
  rig(room, { hands: [["rooster", "hen", "nest", "fox"], ["hen", "hen", "hen", "hen"]] });
  applyAction(room, "player-1", { kind: "lay" });
  assert.equal(room.players[0].eggs, 1);
  assert.equal(room.players[0].hand.length, 4);
  assert.equal(room.turnIndex, 1);
});

test("hatch with two hens; third chick wins", () => {
  const room = roomWithPlayers();
  rig(room, {
    hands: [["hen", "hen", "fox", "nest"], ["hen", "hen", "hen", "hen"]],
    eggs: [1, 0],
    chicks: [2, 0],
  });
  applyAction(room, "player-1", { kind: "hatch" });
  assert.equal(room.players[0].chicks, 3);
  assert.equal(room.status, "finished");
  assert.equal(room.winnerId, "player-1");
});

test("fox steals an egg when target cannot defend", () => {
  const room = roomWithPlayers();
  rig(room, {
    hands: [["fox", "hen", "nest", "snake"], ["hen", "hen", "nest", "trap"]],
    eggs: [0, 2],
  });
  applyAction(room, "player-1", { kind: "fox", targetId: "player-2" });
  assert.equal(room.players[0].eggs, 1);
  assert.equal(room.players[1].eggs, 1);
  assert.equal(room.turnIndex, 1);
});

test("fox attack can be defended with two roosters", () => {
  const room = roomWithPlayers();
  rig(room, {
    hands: [["fox", "hen", "nest", "snake"], ["rooster", "rooster", "nest", "trap"]],
    eggs: [0, 1],
  });
  applyAction(room, "player-1", { kind: "fox", targetId: "player-2" });
  assert.equal(room.pending.kind, "fox-defense");
  assert.equal(room.players[1].eggs, 1); // not stolen yet

  resolvePending(room, "player-2", { defend: true });
  assert.equal(room.players[0].eggs, 0);
  assert.equal(room.players[1].eggs, 1);
  assert.equal(room.players[1].hand.length, 2); // roosters discarded
  assert.equal(room.players[0].hand.length, 4); // attacker drew back up
  assert.equal(room.turnIndex, 1);
});

test("trap reveals target hand only to the setter and discards an animal", () => {
  const room = roomWithPlayers();
  rig(room, {
    hands: [["trap", "hen", "nest", "snake"], ["fox", "nest", "trap", "hen"]],
  });
  applyAction(room, "player-1", { kind: "trap", targetId: "player-2" });
  assert.equal(room.pending.kind, "trap-choice");

  const setterView = publicState(room, "player-1");
  assert.deepEqual(setterView.pending.targetHand, ["fox", "nest", "trap", "hen"]);
  const victimView = publicState(room, "player-2");
  assert.equal(victimView.pending.targetHand, undefined);
  // Nobody else ever sees another player's hand.
  assert.equal(victimView.players[0].hand, undefined);

  assert.throws(() => resolvePending(room, "player-1", { card: "nest" }));
  resolvePending(room, "player-1", { card: "fox" });
  assert.ok(!room.players[1].hand.includes("fox"));
  assert.equal(room.turnIndex, 1);
});

test("snake breaks up to two eggs back to the supply", () => {
  const room = roomWithPlayers();
  rig(room, {
    hands: [["snake", "hen", "nest", "fox"], ["hen", "hen", "hen", "hen"]],
    eggs: [0, 3],
  });
  const supplyBefore = room.eggSupply;
  applyAction(room, "player-1", { kind: "snake", targetId: "player-2", count: 2 });
  assert.equal(room.players[1].eggs, 1);
  assert.equal(room.eggSupply, supplyBefore + 2);
});

test("discard-and-draw is always allowed, even with another move", () => {
  const room = roomWithPlayers();
  rig(room, {
    hands: [["nest", "nest", "nest", "nest"], ["hen", "hen", "hen", "hen"]],
  });
  assert.equal(validActions(room, "player-1").pass, true);
  applyAction(room, "player-1", { kind: "pass", card: "nest" });
  assert.equal(room.players[0].hand.length, 4);
  assert.equal(room.turnIndex, 1);

  // Laying an egg is possible here, but passing is still allowed.
  rig(room, {
    hands: [["rooster", "hen", "nest", "fox"], ["hen", "hen", "hen", "hen"]],
  });
  assert.equal(validActions(room, "player-1").lay, true);
  assert.equal(validActions(room, "player-1").pass, true);
  applyAction(room, "player-1", { kind: "pass", card: "fox" });
  assert.equal(room.players[0].hand.length, 4);
  assert.equal(room.players[0].eggs, 0);

  // Short hand: discarding is optional, hand refills to four either way.
  rig(room, { hands: [["nest"], ["hen", "hen", "hen", "hen"]] });
  applyAction(room, "player-1", { kind: "pass" });
  assert.equal(room.players[0].hand.length, 4);

  rig(room, { hands: [["nest"], ["hen", "hen", "hen", "hen"]] });
  applyAction(room, "player-1", { kind: "pass", card: "nest" });
  assert.equal(room.players[0].hand.length, 4);
  assert.ok(!room.players[0].hand.includes("nest") || room.discard.includes("nest"));
});

test("only the current player may act", () => {
  const room = roomWithPlayers();
  rig(room, {
    hands: [["hen", "hen", "hen", "hen"], ["rooster", "hen", "nest", "fox"]],
    eggs: [0, 0],
    turn: 0,
  });
  assert.throws(() => applyAction(room, "player-2", { kind: "lay" }));
});

test("empty deck reshuffles the discard pile", () => {
  const room = roomWithPlayers();
  rig(room, {
    hands: [["rooster", "hen", "nest", "fox"], ["hen", "hen", "hen", "hen"]],
  });
  room.deck = [];
  applyAction(room, "player-1", { kind: "lay" }, () => 0.5);
  assert.equal(room.players[0].hand.length, 4);
});
