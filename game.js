// ===== Dungeon Roguelike (Web) — MULTI-FLOOR + RANGED =====
// Floors: stairs down '>' • Final floor has KEY (K) + EXIT (E)
// Ranged: I/J/K/L shoot up/left/down/right (uses arrows)
// Move: WASD / Arrow keys • Wait: Space • Restart: R

(() => {
  // ---------- constants ----------
  const WALL = "#";
  const FLOOR = ".";
  const PLAYER = "@";
  const MONSTER = "M";
  const POTION = "!";
  const KEY = "K";
  const EXIT = "E";
  const GOLD = "$";
  const STAIRS_DOWN = ">";
  const AMMO = "^";

  const MAP_W = 80;
  const MAP_H = 40;

  // Visible viewport (camera) size in tiles
  const VIEW_W = 60;
  const VIEW_H = 30;

  // Fog radius
  const FOV = 9;

  // Floors
  const FLOORS_TOTAL = 4; // feel free to bump this

  // ---------- helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const randInt = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
  const choice = (arr) => arr[randInt(0, arr.length - 1)];
  const manhattan = (ax, ay, bx, by) => Math.abs(ax - bx) + Math.abs(ay - by);

  // ---------- canvas ----------
  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d");

  const CELL = 16;
  canvas.width = VIEW_W * CELL;
  canvas.height = (VIEW_H + 7) * CELL; // HUD + log

  ctx.font = `${CELL}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace`;
  ctx.textBaseline = "top";

  // ---------- game state ----------
  let grid, seen, visible;
  let player, exitPos, stairsPos;
  let monsters, items;
  let stats;
  let log;
  let gameOver = false;
  let win = false;

  // floors
  let floor = 1;

  // ---------- dungeon generation ----------
  function makeGrid(w, h, fill) {
    return Array.from({ length: h }, () => Array.from({ length: w }, () => fill));
  }

  function carveRoom(g, x, y, w, h) {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (xx > 0 && xx < MAP_W - 1 && yy > 0 && yy < MAP_H - 1) g[yy][xx] = FLOOR;
      }
    }
  }

  function carveHTunnel(g, x1, x2, y) {
    const a = Math.min(x1, x2), b = Math.max(x1, x2);
    for (let x = a; x <= b; x++) g[y][x] = FLOOR;
  }

  function carveVTunnel(g, y1, y2, x) {
    const a = Math.min(y1, y2), b = Math.max(y1, y2);
    for (let y = a; y <= b; y++) g[y][x] = FLOOR;
  }

  function overlaps(r, rooms) {
    for (const o of rooms) {
      if (
        r.x < o.x + o.w + 2 &&
        r.x + r.w + 2 > o.x &&
        r.y < o.y + o.h + 2 &&
        r.y + r.h + 2 > o.y
      ) return true;
    }
    return false;
  }

  function generateDungeon() {
    const g = makeGrid(MAP_W, MAP_H, WALL);
    const rooms = [];
    const attempts = 42;

    for (let i = 0; i < attempts; i++) {
      const rw = randInt(6, 14);
      const rh = randInt(5, 11);
      const rx = randInt(1, MAP_W - rw - 2);
      const ry = randInt(1, MAP_H - rh - 2);
      const room = { x: rx, y: ry, w: rw, h: rh };

      if (overlaps(room, rooms)) continue;

      carveRoom(g, rx, ry, rw, rh);

      const cx = rx + (rw >> 1);
      const cy = ry + (rh >> 1);

      if (rooms.length) {
        const prev = rooms[rooms.length - 1];
        const pcx = prev.x + (prev.w >> 1);
        const pcy = prev.y + (prev.h >> 1);

        if (Math.random() < 0.5) {
          carveHTunnel(g, pcx, cx, pcy);
          carveVTunnel(g, pcy, cy, cx);
        } else {
          carveVTunnel(g, pcy, cy, pcx);
          carveHTunnel(g, pcx, cx, cy);
        }
      }

      rooms.push(room);
    }

    if (!rooms.length) {
      carveRoom(g, 2, 2, MAP_W - 4, MAP_H - 4);
      rooms.push({ x: 2, y: 2, w: MAP_W - 4, h: MAP_H - 4 });
    }

    const startRoom = rooms[0];
    const endRoom = rooms[rooms.length - 1];

    const start = {
      x: startRoom.x + (startRoom.w >> 1),
      y: startRoom.y + (startRoom.h >> 1),
    };

    const end = {
      x: endRoom.x + (endRoom.w >> 1),
      y: endRoom.y + (endRoom.h >> 1),
    };

    return { g, start, end };
  }

  function randomFloorCell(g) {
    while (true) {
      const x = randInt(1, MAP_W - 2);
      const y = randInt(1, MAP_H - 2);
      if (g[y][x] === FLOOR) return { x, y };
    }
  }

  // ---------- FOV / fog ----------
  function hasLineOfSight(x0, y0, x1, y1) {
    let dx = Math.abs(x1 - x0);
    let dy = Math.abs(y1 - y0);
    let sx = x0 < x1 ? 1 : -1;
    let sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;

    let x = x0, y = y0;
    while (!(x === x1 && y === y1)) {
      if (!(x === x0 && y === y0) && grid[y][x] === WALL) return false;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx)  { err += dx; y += sy; }
    }
    return true;
  }

  function recomputeFOV() {
    visible = makeGrid(MAP_W, MAP_H, false);

    for (let dy = -FOV; dy <= FOV; dy++) {
      for (let dx = -FOV; dx <= FOV; dx++) {
        const x = player.x + dx;
        const y = player.y + dy;
        if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H) continue;
        if (dx*dx + dy*dy > FOV*FOV) continue;

        if (hasLineOfSight(player.x, player.y, x, y)) {
          visible[y][x] = true;
          seen[y][x] = true;
        }
      }
    }
  }

  // ---------- entities ----------
  function monsterAt(x, y) {
    return monsters.find(m => m.hp > 0 && m.x === x && m.y === y) || null;
  }
  function itemAt(x, y) {
    return items.find(it => it.x === x && it.y === y) || null;
  }
  function removeItem(it) {
    const idx = items.indexOf(it);
    if (idx >= 0) items.splice(idx, 1);
  }

  // ---------- logging ----------
  function pushLog(s) {
    log.unshift(s);
    if (log.length > 4) log.pop();
  }

  // ---------- floor setup ----------
  function setupFloor(newFloor) {
    floor = newFloor;

    const gen = generateDungeon();
    grid = gen.g;

    // if player exists, keep stats; otherwise new run
    if (!stats) {
      stats = { hp: 20, atk: 5, gold: 0, key: false, arrows: 8 };
    } else {
      // small heal between floors + ammo drip
      stats.hp += 3;
      stats.arrows += 2;
    }

    player = { x: gen.start.x, y: gen.start.y };

    // exit only on final floor
    exitPos = { x: gen.end.x, y: gen.end.y };

    // stairs down only if not final floor
    stairsPos = null;
    if (floor < FLOORS_TOTAL) {
      // put stairs far from start
      let p = gen.end;
      stairsPos = { x: p.x, y: p.y };
    }

    // entities
    monsters = [];
    items = [];

    // difficulty scaling
    const mCount = clamp(8 + floor * 3, 10, 28);
    for (let i = 0; i < mCount; i++) {
      const p = randomFloorCell(grid);
      if ((p.x === player.x && p.y === player.y)) continue;
      if (stairsPos && p.x === stairsPos.x && p.y === stairsPos.y) continue;
      if (floor === FLOORS_TOTAL && p.x === exitPos.x && p.y === exitPos.y) continue;

      monsters.push({
        x: p.x,
        y: p.y,
        hp: randInt(6 + floor, 12 + floor * 2),
      });
    }

    // items
    const potionCount = clamp(8 - floor, 3, 8);
    for (let i = 0; i < potionCount; i++) {
      const p = randomFloorCell(grid);
      if (p.x === player.x && p.y === player.y) continue;
      items.push({ x: p.x, y: p.y, t: POTION });
    }

    const goldCount = clamp(12, 10, 16);
    for (let i = 0; i < goldCount; i++) {
      const p = randomFloorCell(grid);
      if (p.x === player.x && p.y === player.y) continue;
      items.push({ x: p.x, y: p.y, t: GOLD });
    }

    // ammo pickups
    const ammoCount = clamp(6, 4, 10);
    for (let i = 0; i < ammoCount; i++) {
      const p = randomFloorCell(grid);
      if (p.x === player.x && p.y === player.y) continue;
      items.push({ x: p.x, y: p.y, t: AMMO });
    }

    // key only on final floor (so floors matter)
    if (floor === FLOORS_TOTAL) {
      while (true) {
        const p = randomFloorCell(grid);
        if ((p.x === player.x && p.y === player.y)) continue;
        if (p.x === exitPos.x && p.y === exitPos.y) continue;
        items.push({ x: p.x, y: p.y, t: KEY });
        break;
      }
    }

    // fog
    seen = makeGrid(MAP_W, MAP_H, false);
    visible = makeGrid(MAP_W, MAP_H, false);
    recomputeFOV();

    pushLog(`Floor ${floor}/${FLOORS_TOTAL}.`);
    if (floor < FLOORS_TOTAL) pushLog(`Find '>' to go deeper.`);
    else pushLog(`Final floor: get K then reach E.`);
  }

  function resetRun() {
    stats = null;
    log = [];
    gameOver = false;
    win = false;
    pushLog("New run.");
    setupFloor(1);
  }

  // ---------- mechanics ----------
  function isWall(x, y) {
    return grid[y]?.[x] === WALL;
  }

  function autoPickup() {
    const it = itemAt(player.x, player.y);
    if (!it) return;

    if (it.t === GOLD) {
      const g = randInt(1, 9);
      stats.gold += g;
      pushLog(`+${g} gold.`);
      removeItem(it);
    } else if (it.t === POTION) {
      const heal = randInt(6, 12);
      stats.hp += heal;
      pushLog(`Potion +${heal} HP.`);
      removeItem(it);
    } else if (it.t === AMMO) {
      const a = randInt(3, 7);
      stats.arrows += a;
      pushLog(`+${a} arrows.`);
      removeItem(it);
    } else if (it.t === KEY) {
      stats.key = true;
      pushLog("You got the KEY.");
      removeItem(it);
    }
  }

  function checkSpecialTiles() {
    // stairs down
    if (stairsPos && player.x === stairsPos.x && player.y === stairsPos.y) {
      pushLog("You descend...");
      setupFloor(floor + 1);
      return;
    }

    // exit on final floor
    if (floor === FLOORS_TOTAL && player.x === exitPos.x && player.y === exitPos.y) {
      if (stats.key) {
        win = true;
        pushLog("✅ YOU ESCAPED. Press R to restart.");
      } else {
        pushLog("Locked. Need KEY (K).");
      }
    }
  }

  function tryMovePlayer(dx, dy) {
    if (gameOver || win) return;

    const nx = player.x + dx;
    const ny = player.y + dy;
    if (nx < 0 || nx >= MAP_W || ny < 0 || ny >= MAP_H) return;
    if (isWall(nx, ny)) { pushLog("Wall."); return; }

    const m = monsterAt(nx, ny);
    if (m) {
      // melee attack
      const dmg = randInt(1, stats.atk);
      m.hp -= dmg;
      if (m.hp <= 0) {
        pushLog(`You slash for ${dmg}. Monster down.`);
        if (Math.random() < 0.22) items.push({ x: nx, y: ny, t: POTION });
        if (Math.random() < 0.18) items.push({ x: nx, y: ny, t: AMMO });
      } else {
        pushLog(`You slash for ${dmg}. (M HP ${m.hp})`);
      }
    } else {
      player.x = nx; player.y = ny;
      autoPickup();
      checkSpecialTiles();
    }

    monsterTurn();
    recomputeFOV();
  }

  function waitTurn() {
    if (gameOver || win) return;
    pushLog("You wait...");
    monsterTurn();
    recomputeFOV();
  }

  function shoot(dx, dy) {
    if (gameOver || win) return;

    if (stats.arrows <= 0) {
      pushLog("No arrows.");
      // still counts as a turn? Nah. But we will not move monsters to be fair.
      return;
    }

    stats.arrows -= 1;

    let x = player.x;
    let y = player.y;

    // projectile travels until wall or hits monster
    for (let step = 0; step < 18; step++) {
      x += dx; y += dy;
      if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H) break;
      if (isWall(x, y)) break;

      const m = monsterAt(x, y);
      if (m) {
        const dmg = randInt(3, 6) + Math.floor(floor / 2);
        m.hp -= dmg;
        if (m.hp <= 0) {
          pushLog(`Arrow hits for ${dmg}. Monster deleted.`);
          if (Math.random() < 0.20) items.push({ x, y, t: GOLD });
          if (Math.random() < 0.20) items.push({ x, y, t: AMMO });
        } else {
          pushLog(`Arrow hits for ${dmg}. (M HP ${m.hp})`);
        }

        // shooting uses a turn
        monsterTurn();
        recomputeFOV();
        return;
      }
    }

    pushLog("Arrow misses.");
    monsterTurn();
    recomputeFOV();
  }

  function monsterTurn() {
    if (gameOver || win) return;

    for (const m of monsters) {
      if (m.hp <= 0) continue;

      const dist = manhattan(m.x, m.y, player.x, player.y);

      // attack if adjacent
      if (dist === 1) {
        const dmg = randInt(1, 4) + Math.floor(floor / 2);
        stats.hp -= dmg;
        pushLog(`Monster hits you for ${dmg}.`);
        if (stats.hp <= 0) {
          gameOver = true;
          pushLog("💀 You died. Press R to restart.");
        }
        return; // one hit per turn (fair)
      }

      const noticed = dist <= 10 || (visible[m.y]?.[m.x] && visible[player.y]?.[player.x]);

      let moved = false;
      if (noticed) {
        const dx = m.x === player.x ? 0 : (player.x > m.x ? 1 : -1);
        const dy = m.y === player.y ? 0 : (player.y > m.y ? 1 : -1);
        const opts = Math.random() < 0.5
          ? [{ x: m.x + dx, y: m.y }, { x: m.x, y: m.y + dy }]
          : [{ x: m.x, y: m.y + dy }, { x: m.x + dx, y: m.y }];

        for (const o of opts) {
          if (!isWall(o.x, o.y) && !monsterAt(o.x, o.y) && !(o.x === player.x && o.y === player.y)) {
            m.x = o.x; m.y = o.y;
            moved = true;
            break;
          }
        }
      }

      if (!moved) {
        const nx = m.x + choice([-1, 0, 1]);
        const ny = m.y + choice([-1, 0, 1]);
        if (!isWall(nx, ny) && !monsterAt(nx, ny) && !(nx === player.x && ny === player.y)) {
          m.x = nx; m.y = ny;
        }
      }
    }
  }

  // ---------- rendering ----------
  function drawText(s, x, y) { ctx.fillText(s, x, y); }
  function drawChar(ch, gx, gy) { ctx.fillText(ch, gx * CELL, gy * CELL); }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const camX = clamp(player.x - (VIEW_W >> 1), 0, MAP_W - VIEW_W);
    const camY = clamp(player.y - (VIEW_H >> 1), 0, MAP_H - VIEW_H);

    // HUD
    drawText(
      `FLOOR:${floor}/${FLOORS_TOTAL}  HP:${stats.hp}  ATK:${stats.atk}  ARROWS:${stats.arrows}  GOLD:${stats.gold}  KEY:${stats.key ? "YES" : "NO"}`,
      0, 0
    );
    drawText(`Move: WASD/Arrows • Shoot: IJKL • Wait: Space • Restart: R`, 0, CELL);
    if (win) drawText(`✅ WIN — Press R`, 0, CELL * 2);
    else if (gameOver) drawText(`💀 DEAD — Press R`, 0, CELL * 2);

    const topOffset = 3;

    for (let vy = 0; vy < VIEW_H; vy++) {
      for (let vx = 0; vx < VIEW_W; vx++) {
        const mx = camX + vx;
        const my = camY + vy;

        let ch = " ";
        const isSeen = seen[my][mx];
        const isVis = visible[my][mx];

        if (!isSeen) {
          ch = " ";
        } else {
          ch = grid[my][mx];

          // stairs / exit (always show if seen)
          if (stairsPos && mx === stairsPos.x && my === stairsPos.y) ch = STAIRS_DOWN;
          if (floor === FLOORS_TOTAL && mx === exitPos.x && my === exitPos.y) ch = EXIT;

          // items/monsters only if visible
          if (isVis) {
            const it = itemAt(mx, my);
            if (it) ch = it.t;
            const m = monsterAt(mx, my);
            if (m) ch = MONSTER;
          }

          if (mx === player.x && my === player.y) ch = PLAYER;

          if (!isVis) {
            if (ch === FLOOR) ch = "·";
            if (ch === WALL) ch = "░";
            if (ch === EXIT) ch = "e";
            if (ch === STAIRS_DOWN) ch = ">";
          }
        }

        drawChar(ch, vx, vy + topOffset);
      }
    }

    // LOG
    const logY = (topOffset + VIEW_H + 1) * CELL;
    drawText("LOG:", 0, logY);
    for (let i = 0; i < log.length; i++) {
      drawText(log[i], 0, logY + (i + 1) * CELL);
    }
  }

  function loop() {
    render();
    requestAnimationFrame(loop);
  }

  // ---------- input ----------
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();

    if (k === "r") { resetRun(); return; }
    if (k === " ") { e.preventDefault(); waitTurn(); return; }

    // move
    if (k === "w") tryMovePlayer(0, -1);
    if (k === "s") tryMovePlayer(0, 1);
    if (k === "a") tryMovePlayer(-1, 0);
    if (k === "d") tryMovePlayer(1, 0);

    if (e.key === "ArrowUp")    { e.preventDefault(); tryMovePlayer(0, -1); }
    if (e.key === "ArrowDown")  { e.preventDefault(); tryMovePlayer(0, 1); }
    if (e.key === "ArrowLeft")  { e.preventDefault(); tryMovePlayer(-1, 0); }
    if (e.key === "ArrowRight") { e.preventDefault(); tryMovePlayer(1, 0); }

    // shoot (IJKL)
    if (k === "i") shoot(0, -1);
    if (k === "k") shoot(0, 1);
    if (k === "j") shoot(-1, 0);
    if (k === "l") shoot(1, 0);
  });

  // start
  resetRun();
  loop();
})();