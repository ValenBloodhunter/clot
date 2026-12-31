// Thin host Canvas renderer for Clot WASM (zero Raft or simulation logic in JS).

const CANVAS = document.getElementById("raft-canvas");
const CTX = CANVAS.getContext("2d");

const COLORS = {
  leader: "#f5b942",
  follower: "#38bdf8",
  candidate: "#a78bfa",
  crashed: "#f43f5e",
  linkUp: "#2a354a",
  linkCut: "#ef4444",
  pktRV: "#a78bfa",
  pktRVR: "#c084fc",
  pktAE: "#38bdf8",
  pktAER: "#22c55e",
  pktSnap: "#f59e0b",
  pktHB: "#64748b",
  pktDrop: "#f43f5e",
};

const NODE_RADIUS = 38;
const STATE_BUF_CAP = 8192;

let wasm = null;
let simHandle = 0n;
let statePtr = 0;
let playing = true;
let speedTicksPerFrame = 1;
let frameAccum = 0;
let writeSeq = 1;
let chaosOn = false;
let latestFrame = null;

function nodePos(i, n) {
  const cx = CANVAS.width / 2;
  const cy = CANVAS.height / 2 - 12;
  const r = 185;
  const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
  return { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
}

function decodeFrame(bytes) {
  if (bytes.length < 40) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;
  const tick = dv.getBigUint64(off, true); off += 8;
  const nowNs = dv.getBigUint64(off, true); off += 8;
  const totalCommits = dv.getBigUint64(off, true); off += 8;
  const traceHash = dv.getBigUint64(off, true); off += 8;
  const invOk = dv.getUint8(off++);
  const nodeCount = dv.getUint8(off++);
  const packetCount = dv.getUint16(off, true); off += 2;
  const dropPct = dv.getUint8(off++);
  const chaos = dv.getUint8(off++);
  off += 2; // pad

  const links = [];
  for (let i = 0; i < nodeCount * nodeCount; i++) {
    links.push(dv.getUint8(off++) !== 0);
  }

  const nodes = [];
  for (let i = 0; i < nodeCount; i++) {
    const id = dv.getUint8(off++);
    const role = dv.getUint8(off++);
    const alive = dv.getUint8(off++) !== 0;
    const recentLen = dv.getUint8(off++);
    const term = dv.getBigUint64(off, true); off += 8;
    const commitIndex = dv.getBigUint64(off, true); off += 8;
    const lastApplied = dv.getBigUint64(off, true); off += 8;
    const snapshotIndex = dv.getBigUint64(off, true); off += 8;
    const lastLogIndex = dv.getBigUint64(off, true); off += 8;
    const electionPermille = dv.getUint32(off, true); off += 4;
    const recentLogBase = dv.getBigUint64(off, true); off += 8;
    const kvHash = dv.getBigUint64(off, true); off += 8;
    const recentTerms = [];
    for (let j = 0; j < recentLen; j++) {
      recentTerms.push(dv.getUint32(off, true));
      off += 4;
    }
    nodes.push({
      id, role, alive, term, commitIndex, lastApplied, snapshotIndex,
      lastLogIndex, electionPermille, recentLogBase, kvHash, recentTerms,
    });
  }

  const packets = [];
  for (let i = 0; i < packetCount; i++) {
    const from = dv.getUint8(off++);
    const to = dv.getUint8(off++);
    const kind = dv.getUint8(off++);
    const dropped = dv.getUint8(off++) !== 0;
    const progressPermille = dv.getUint32(off, true); off += 4;
    const id = dv.getUint32(off, true); off += 4;
    packets.push({ from, to, kind, dropped, progressPermille, id });
  }

  return { tick, nowNs, totalCommits, traceHash, invOk, nodeCount, dropPct, chaos, links, nodes, packets };
}

function readState() {
  if (!wasm || simHandle === 0n) return null;
  const n = wasm.clot_get_state(simHandle, statePtr, STATE_BUF_CAP) >>> 0;
  const view = new Uint8Array(wasm.memory.buffer, statePtr, n);
  return decodeFrame(view);
}

function packetColor(kind, dropped) {
  if (dropped) return COLORS.pktDrop;
  switch (kind) {
    case 0: return COLORS.pktRV;
    case 1: return COLORS.pktRVR;
    case 2: return COLORS.pktAE;
    case 3: return COLORS.pktAER;
    case 4: case 6: return COLORS.pktSnap;
    default: return COLORS.pktHB;
  }
}

function render(frame) {
  CTX.clearRect(0, 0, CANVAS.width, CANVAS.height);
  if (!frame) return;

  const n = frame.nodeCount;
  const pts = Array.from({ length: n }, (_, i) => nodePos(i, n));

  // 1. Edges (partition matrix)
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const ab = frame.links[a * n + b];
      const ba = frame.links[b * n + a];
      const up = ab && ba;
      CTX.save();
      CTX.beginPath();
      CTX.moveTo(pts[a].x, pts[a].y);
      CTX.lineTo(pts[b].x, pts[b].y);
      CTX.strokeStyle = up ? COLORS.linkUp : COLORS.linkCut;
      CTX.lineWidth = up ? 2 : 2.5;
      if (!up) CTX.setLineDash([7, 6]);
      CTX.stroke();
      CTX.restore();
    }
  }

  // 2. Animated in-flight packets
  for (const p of frame.packets) {
    const a = pts[p.from];
    const b = pts[p.to];
    if (!a || !b) continue;
    const t = Math.min(1, p.progressPermille / 1000);
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    CTX.beginPath();
    CTX.arc(x, y, p.dropped ? 6.5 : 5, 0, Math.PI * 2);
    CTX.fillStyle = packetColor(p.kind, p.dropped);
    CTX.fill();
    if (p.dropped) {
      CTX.strokeStyle = "#fff";
      CTX.lineWidth = 1.5;
      CTX.stroke();
    }
  }

  // 3. 5 Nodes + radial election timer + live log strips
  for (let i = 0; i < n; i++) {
    const nd = frame.nodes[i];
    const { x, y } = pts[i];
    const color = !nd.alive
      ? COLORS.crashed
      : nd.role === 2 ? COLORS.leader : nd.role === 1 ? COLORS.candidate : COLORS.follower;

    // Outer node disc
    CTX.beginPath();
    CTX.arc(x, y, NODE_RADIUS, 0, Math.PI * 2);
    CTX.fillStyle = nd.alive ? "#141c2b" : "#1a1116";
    CTX.fill();
    CTX.lineWidth = 3.5;
    CTX.strokeStyle = color;
    CTX.stroke();

    // Radial election countdown arc
    if (nd.alive && nd.role !== 2 && nd.electionPermille > 0) {
      const frac = nd.electionPermille / 1000;
      CTX.beginPath();
      CTX.arc(x, y, NODE_RADIUS + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
      CTX.strokeStyle = color;
      CTX.lineWidth = 3;
      CTX.stroke();
    }

    // Labels
    CTX.fillStyle = nd.alive ? "#f8fafc" : "#fda4af";
    CTX.font = "bold 13px monospace";
    CTX.textAlign = "center";
    CTX.fillText(`N${nd.id}`, x, y - 5);
    CTX.font = "11px monospace";
    CTX.fillStyle = color;
    const roleLabel = !nd.alive ? "CRASHED" : nd.role === 2 ? "LEADER" : nd.role === 1 ? "CAND" : "FOLLOW";
    CTX.fillText(`${roleLabel} T${nd.term}`, x, y + 11);

    // Compact live log strip under each node (solid = committed, outlined = uncommitted)
    const terms = nd.recentTerms;
    const boxW = 10;
    const boxH = 10;
    const gap = 3;
    const count = Math.min(terms.length, 10);
    const totalW = count * (boxW + gap) - gap;
    const sx = x - totalW / 2;
    const sy = y + NODE_RADIUS + 14;
    for (let j = 0; j < count; j++) {
      const idx = nd.recentLogBase + BigInt(j);
      const committed = idx <= nd.commitIndex;
      const bx = sx + j * (boxW + gap);
      CTX.fillStyle = committed ? "#22c55e" : "transparent";
      CTX.strokeStyle = committed ? "#22c55e" : "#94a3b8";
      CTX.lineWidth = 1.5;
      CTX.fillRect(bx, sy, boxW, boxH);
      CTX.strokeRect(bx, sy, boxW, boxH);
    }
  }

  // Telemetry & Invariant Pill
  document.getElementById("st-tick").textContent = frame.tick.toString();
  document.getElementById("st-time").textContent = `${(frame.nowNs / 1_000_000n).toString()} ms`;
  document.getElementById("st-commits").textContent = frame.totalCommits.toString();
  document.getElementById("st-hash").textContent = `0x${(frame.traceHash & 0xffffffffn).toString(16)}`;

  const pill = document.getElementById("inv-pill");
  if (frame.invOk) {
    pill.className = "pill ok";
    pill.textContent = "ALL INVARIANTS HOLDING";
  } else {
    pill.className = "pill fail";
    pill.textContent = "INVARIANT VIOLATION DETECTED";
  }
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

CANVAS.addEventListener("click", (ev) => {
  if (!latestFrame || !wasm) return;
  const rect = CANVAS.getBoundingClientRect();
  const x = ((ev.clientX - rect.left) * CANVAS.width) / rect.width;
  const y = ((ev.clientY - rect.top) * CANVAS.height) / rect.height;
  const n = latestFrame.nodeCount;
  const pts = Array.from({ length: n }, (_, i) => nodePos(i, n));

  // Check node click first
  for (let i = 0; i < n; i++) {
    if (Math.hypot(x - pts[i].x, y - pts[i].y) <= NODE_RADIUS + 8) {
      wasm.clot_toggle_node(simHandle, i);
      latestFrame = readState();
      render(latestFrame);
      return;
    }
  }
  // Check edge click (partition toggle)
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      if (distToSegment(x, y, pts[a].x, pts[a].y, pts[b].x, pts[b].y) <= 10) {
        wasm.clot_toggle_link(simHandle, a, b);
        latestFrame = readState();
        render(latestFrame);
        return;
      }
    }
  }
});

function resetSeed(seedNum) {
  if (!wasm) return;
  if (simHandle !== 0n) wasm.clot_destroy(simHandle);
  simHandle = wasm.clot_create(BigInt(seedNum));
  writeSeq = 1;
  wasm.clot_set_drop_pct(simHandle, Number(document.getElementById("rng-loss").value));
  wasm.clot_set_chaos(simHandle, chaosOn ? 1 : 0);
  latestFrame = readState();
  render(latestFrame);
}

function loop() {
  if (wasm && playing) {
    frameAccum += speedTicksPerFrame;
    const stepNow = Math.floor(frameAccum);
    if (stepNow >= 1) {
      frameAccum -= stepNow;
      wasm.clot_step(simHandle, stepNow);
      latestFrame = readState();
      render(latestFrame);
    }
  }
  requestAnimationFrame(loop);
}

async function init() {
  const resp = await fetch("clot.wasm");
  const bytes = await resp.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  wasm = instance.exports;
  if (typeof wasm.__wasm_call_ctors === "function") {
    wasm.__wasm_call_ctors();
  }
  statePtr = wasm.blood_alloc(STATE_BUF_CAP, 16) >>> 0;
  resetSeed(Number(document.getElementById("inp-seed").value) || 42);
  requestAnimationFrame(loop);
}

document.getElementById("btn-play").onclick = (e) => {
  playing = !playing;
  e.target.textContent = playing ? "Pause" : "Resume";
};
document.getElementById("btn-step").onclick = () => {
  if (!wasm) return;
  playing = false;
  document.getElementById("btn-play").textContent = "Resume";
  wasm.clot_step(simHandle, 1);
  latestFrame = readState();
  render(latestFrame);
};
document.getElementById("btn-write").onclick = () => {
  if (!wasm) return;
  wasm.clot_submit_put(simHandle, writeSeq % 5, writeSeq);
  writeSeq++;
  latestFrame = readState();
  render(latestFrame);
};
document.getElementById("btn-heal").onclick = () => {
  if (!wasm) return;
  wasm.clot_heal_all(simHandle);
  latestFrame = readState();
  render(latestFrame);
};
document.getElementById("btn-chaos").onclick = (e) => {
  chaosOn = !chaosOn;
  e.target.textContent = chaosOn ? "Chaos: ON" : "Chaos: OFF";
  e.target.className = chaosOn ? "danger" : "";
  if (wasm) wasm.clot_set_chaos(simHandle, chaosOn ? 1 : 0);
};
document.getElementById("rng-speed").oninput = (e) => {
  const v = Number(e.target.value) / 10;
  speedTicksPerFrame = v;
  document.getElementById("lbl-speed").textContent = `${v.toFixed(1)}x`;
};
document.getElementById("rng-loss").oninput = (e) => {
  const v = Number(e.target.value);
  document.getElementById("lbl-loss").textContent = `${v}%`;
  if (wasm) wasm.clot_set_drop_pct(simHandle, v);
};
document.getElementById("btn-seed").onclick = () => {
  const s = Math.max(1, Number(document.getElementById("inp-seed").value) || 42);
  resetSeed(s);
};

init().catch((err) => {
  const pill = document.getElementById("inv-pill");
  pill.className = "pill fail";
  pill.textContent = `WASM LOAD ERROR: ${err.message}`;
  console.error(err);
});
