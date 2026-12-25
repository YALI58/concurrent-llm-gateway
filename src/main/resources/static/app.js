/* app.js — 血管实验室（批 5：真数据驱动）
 * 数据源：/gateway/stats 轮询（2s 兜底）+ /gateway/stream SSE（事件即时推送）
 * 诚实契约：SSE 断 → STALE 徽章亮；首帧 stats 成功 → DEMO 徽章切 LIVE；reduced-motion 静态快照 */
"use strict";

const CHANNELS = ["fast", "slow", "flaky", "stall", "dead"];
const QUEUE_CAP = 64;
const P99_TARGET = 200;

let state = { budget: 0, budgetCap: 100000, channels: {} };
CHANNELS.forEach((c) => (state.channels[c] = { st: "CLOSED", queue: 0, count: 0, p99: 0 }));

let live = false;
let stale = false;
let lastEventTs = 0;

const $ = (id) => document.getElementById(id);
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- 数据层 ---------- */
async function refreshStats() {
  try {
    const r = await fetch("/gateway/stats");
    const d = await r.json();
    state.budget = d.budgetRemaining;
    state.budgetCap = d.budgetCap || 100000;
    for (const ch of d.channels) {
      state.channels[ch.name] = {
        st: ch.breakerState,
        queue: ch.queueDepth,
        count: ch.count,
        p99: ch.p99Ms,
      };
    }
    if (!live) {
      live = true;
      const badge = $("demo-badge");
      badge.textContent = "LIVE · 真数据";
      badge.classList.remove("demo");
    }
    stale = false;
    setStaleBadge();
    renderAll();
    if (reduced) drawFrame();
  } catch (e) {
    setStale(true);
  }
}

function setStale(on) {
  stale = on;
  setStaleBadge();
}

function setStaleBadge() {
  $("stale-badge").classList.toggle("on", stale);
}

function connectSSE() {
  const es = new EventSource("/gateway/stream");
  es.onopen = () => setStale(false);
  es.onmessage = () => {
    lastEventTs = Date.now();
    setStale(false);
    debouncedRefresh();
  };
  es.onerror = () => setStale(true);
}

let refreshTimer = null;
function debouncedRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshStats, 300);
}

/* ---------- DOM 渲染 ---------- */
function stateClass(st) { return st === "OPEN" ? "open" : st === "HALF_OPEN" ? "half" : "closed"; }

function renderAlarmStrip() {
  const el = $("alarm-strip");
  el.innerHTML = "";
  for (const c of CHANNELS) {
    const st = state.channels[c].st;
    const lamp = document.createElement("span");
    lamp.className = "lamp " + stateClass(st);
    lamp.dataset.channel = c;
    lamp.title = st === "OPEN" ? "这条通道被停，请求弹回" : st === "HALF_OPEN" ? "试探能否恢复" : "这条通道正常";
    lamp.innerHTML = `<span class="dot"></span><span class="txt">${c}</span><span class="st">${st}</span>`;
    el.appendChild(lamp);
  }
  const budget = document.createElement("span");
  budget.className = "lamp " + (state.budget < state.budgetCap * 0.2 ? "open" : "closed");
  budget.innerHTML = `<span class="dot"></span><span class="txt">budget</span><span class="st">${state.budget}</span>`;
  el.appendChild(budget);
}

function renderTelemetryStrips() {
  const el = $("telemetry-strips");
  el.innerHTML = "";
  for (const c of CHANNELS) {
    const ch = state.channels[c];
    const row = document.createElement("div");
    row.className = "tstrip";
    row.dataset.channel = c;
    // explain-plain-first：人话 gloss 放最前，mono 三元组（signature）放后面
    const glossSt = ch.st === "OPEN" ? "被停·请求弹回" : ch.st === "HALF_OPEN" ? "试探能否恢复" : "正常放行";
    const glossQ = ch.queue > 0 ? `堵了 ${ch.queue} 个` : "没排队";
    row.innerHTML =
      `<span class="name">${c}</span>` +
      `<span class="gloss ${ch.st === "OPEN" ? "bad" : ""}">${glossSt} · ${glossQ}</span>` +
      `<span><span class="k">breaker=</span>${ch.st}</span>` +
      `<span><span class="k">budget=</span>${state.budget}</span>` +
      `<span><span class="k">bulkhead=</span>${ch.queue}</span>` +
      `<span><span class="k">p99=</span>${ch.p99}ms</span>`;
    el.appendChild(row);
  }
}

function bullet(label, value, cap, target, cls) {
  const pct = Math.min(100, Math.max(0, (value / cap) * 100));
  const tpct = Math.min(100, Math.max(0, (target / cap) * 100));
  const targetStyle = tpct >= 99 ? "left:auto;right:0;" : `left:${tpct}%;`;
  return `<div class="bullet"><div class="label"><span>${label}</span><span>${value}</span></div>` +
    `<div class="track"><div class="fill ${cls}" style="width:${pct}%"></div>` +
    `<div class="target" style="${targetStyle}"></div></div></div>`;
}

function renderRail() {
  const el = $("rail-kpis");
  const budgetCls = state.budget < state.budgetCap * 0.2 ? "alarm" : state.budget < state.budgetCap * 0.5 ? "warn" : "";
  let html = bullet(`budget ${state.budget}/${state.budgetCap}`, state.budget, state.budgetCap, state.budgetCap * 0.2, budgetCls);
  for (const c of CHANNELS) {
    const ch = state.channels[c];
    html += bullet(`queue ${c} /${QUEUE_CAP}`, ch.queue, QUEUE_CAP, QUEUE_CAP, ch.queue > QUEUE_CAP * 0.75 ? "alarm" : "");
  }
  html += bullet(`p99 fast /${P99_TARGET}ms`, state.channels.fast.p99, P99_TARGET * 2, P99_TARGET,
    state.channels.fast.p99 > P99_TARGET ? "warn" : "");
  el.innerHTML = html;
}

function renderAll() { renderAlarmStrip(); renderTelemetryStrips(); renderRail(); }

/* ---------- canvas 舞台（视觉层：状态驱动，非装饰） ---------- */
const canvas = $("stage");
const ctx = canvas.getContext("2d");
const particles = CHANNELS.map(() => []);
let sparks = [];

function drawFrame() {
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const laneH = H / CHANNELS.length;
  CHANNELS.forEach((ch, i) => {
    const cy = laneH * i + laneH / 2;
    const s = state.channels[ch];
    const ringX = 90;
    ctx.strokeStyle = "#1E293B"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ringX, cy - 14); ctx.lineTo(W - 20, cy - 14);
    ctx.moveTo(ringX, cy + 14); ctx.lineTo(W - 20, cy + 14); ctx.stroke();
    if (s.queue > 0) {
      ctx.fillStyle = "rgba(217,119,6,0.25)";
      ctx.beginPath(); ctx.ellipse(ringX - 20, cy, 26 + Math.min(s.queue, 40), 16, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = s.st === "OPEN" ? "#EF4444" : s.st === "HALF_OPEN" ? "#D97706" : "#22C55E";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(ringX, cy, 18, 0, Math.PI * 2); ctx.stroke();
    if (s.st === "OPEN") { ctx.beginPath(); ctx.moveTo(ringX - 12, cy); ctx.lineTo(ringX + 12, cy); ctx.stroke(); }
    const ps = particles[i];
    if (s.st !== "OPEN" && ps.length < 14 && Math.random() < 0.4) {
      ps.push({ x: 0, y: (Math.random() - 0.5) * 8, v: 1.5 + Math.random() * 2 });
    }
    for (const p of ps) {
      const blocked = s.st === "OPEN";
      if (!blocked) p.x += p.v;
      const px = ringX + p.x * 3;
      if (px > W - 20) { p.x = 0; continue; }
      ctx.fillStyle = blocked ? "#EF4444" : "#22C55E";
      ctx.beginPath(); ctx.arc(blocked ? ringX - 6 - Math.random() * 4 : px, cy + p.y, 2.5, 0, Math.PI * 2); ctx.fill();
      if (blocked && Math.random() < 0.1) sparks.push({ x: ringX - 6, y: cy, life: 12 });
    }
    // 画布标注（explain-plain-first：人话在前，术语不进画布）
    const plain = s.st === "OPEN" ? "被停" : s.st === "HALF_OPEN" ? "试探中" : "正常";
    ctx.fillStyle = s.st === "OPEN" ? "#EF4444" : s.st === "HALF_OPEN" ? "#D97706" : "#94A3B8";
    ctx.font = "10px monospace";
    ctx.fillText(`${ch} ${plain}${s.queue > 0 ? " · 堵了" + s.queue : ""}`, 12, cy + 4);
  });
  sparks = sparks.filter((sp) => sp.life-- > 0);
  for (const sp of sparks) {
    ctx.fillStyle = `rgba(239,68,68,${sp.life / 12})`;
    ctx.fillRect(sp.x + (Math.random() - 0.5) * 8, sp.y + (Math.random() - 0.5) * 8, 2, 2);
  }
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 300);
  ctx.strokeStyle = `rgba(34,197,94,${0.3 + 0.4 * pulse})`;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(40, 20); ctx.lineTo(40, H - 20); ctx.stroke();
}

function loop() {
  drawFrame();
  if (!reduced) requestAnimationFrame(loop);
}

/* ---------- 新手引导（首访显示，localStorage 记住） ---------- */
const onboard = $("onboard");
if (localStorage.getItem("gw-onboard-done") === "1") {
  onboard.classList.add("hidden");
}
$("btn-ob").addEventListener("click", () => {
  localStorage.setItem("gw-onboard-done", "1");
  onboard.classList.add("hidden");
});

/* ---------- 启动 ---------- */
refreshStats();
connectSSE();
setInterval(refreshStats, 2000);
loop();
