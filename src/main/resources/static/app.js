/* app.js — 血管实验室静态屏（批 4：fake data；批 5 换 SSE 真数据，渲染层不变）
 * 诚实契约：DEMO 徽章常显；reduced-motion 只渲染一帧；状态文字+颜色双通道 */
"use strict";

const CHANNELS = ["fast", "slow", "flaky", "stall", "dead"];
const BUDGET_CAP = 100000;
const QUEUE_CAP = 64;
const P99_TARGET = 200;

let state = {
  budget: 99321,
  channels: {
    fast:  { st: "CLOSED", queue: 0,  throughput: 42, p99: 85 },
    slow:  { st: "CLOSED", queue: 0,  throughput: 3,  p99: 2050 },
    flaky: { st: "CLOSED", queue: 0,  throughput: 30, p99: 120 },
    stall: { st: "CLOSED", queue: 0,  throughput: 0,  p99: 0 },
    dead:  { st: "OPEN",   queue: 0,  throughput: 0,  p99: 0 },
  },
};

const $ = (id) => document.getElementById(id);
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- DOM 渲染：告警灯排 / 遥测条 / bullet 侧栏 ---------- */
function stateClass(st) { return st === "OPEN" ? "open" : st === "HALF_OPEN" ? "half" : "closed"; }

function renderAlarmStrip() {
  const el = $("alarm-strip");
  el.innerHTML = "";
  for (const c of CHANNELS) {
    const st = state.channels[c].st;
    const lamp = document.createElement("span");
    lamp.className = "lamp " + stateClass(st);
    lamp.dataset.channel = c;
    lamp.innerHTML = `<span class="dot"></span><span class="txt">${c}</span><span class="st">${st}</span>`;
    el.appendChild(lamp);
  }
  const budget = document.createElement("span");
  budget.className = "lamp " + (state.budget < BUDGET_CAP * 0.2 ? "open" : "closed");
  budget.innerHTML = `<span class="dot"></span><span class="txt">budget</span><span class="st" id="alarm-budget">${state.budget}</span>`;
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
    row.innerHTML =
      `<span class="name">${c}</span>` +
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
  // target 贴边（=cap）时右对齐，避免 absolute 标记超出 track 3px 造成横向溢出
  const targetStyle = tpct >= 99 ? "left:auto;right:0;" : `left:${tpct}%;`;
  return `<div class="bullet"><div class="label"><span>${label}</span><span>${value}</span></div>` +
    `<div class="track"><div class="fill ${cls}" style="width:${pct}%"></div>` +
    `<div class="target" style="${targetStyle}"></div></div></div>`;
}

function renderRail() {
  const el = $("rail-kpis");
  const budgetCls = state.budget < BUDGET_CAP * 0.2 ? "alarm" : state.budget < BUDGET_CAP * 0.5 ? "warn" : "";
  let html = bullet(`budget ${state.budget}/${BUDGET_CAP}`, state.budget, BUDGET_CAP, BUDGET_CAP * 0.2, budgetCls);
  for (const c of CHANNELS) {
    const ch = state.channels[c];
    html += bullet(`queue ${c} /${QUEUE_CAP}`, ch.queue, QUEUE_CAP, QUEUE_CAP, ch.queue > QUEUE_CAP * 0.75 ? "alarm" : "");
  }
  html += bullet(`p99 fast /${P99_TARGET}ms`, state.channels.fast.p99, P99_TARGET * 2, P99_TARGET,
    state.channels.fast.p99 > P99_TARGET ? "warn" : "");
  el.innerHTML = html;
}

function renderAll() { renderAlarmStrip(); renderTelemetryStrips(); renderRail(); }

/* ---------- canvas 舞台：粒子流 + 熔断环 + 舱壁鼓胀 ---------- */
const canvas = $("stage");
const ctx = canvas.getContext("2d");
const particles = CHANNELS.map(() => []);
let sparks = [];

function spawn(channelIdx) {
  const ch = CHANNELS[channelIdx];
  const s = state.channels[ch];
  if (s.throughput <= 0 || s.st === "OPEN") return;
  if (particles[channelIdx].length < s.throughput * 2) {
    particles[channelIdx].push({ x: 0, y: (Math.random() - 0.5) * 8, v: 1.5 + Math.random() * 2 });
  }
}

function drawFrame() {
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const laneH = H / CHANNELS.length;
  CHANNELS.forEach((ch, i) => {
    const cy = laneH * i + laneH / 2;
    const s = state.channels[ch];
    const ringX = 90;
    // 血管壁
    ctx.strokeStyle = "#1E293B"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ringX, cy - 14); ctx.lineTo(W - 20, cy - 14);
    ctx.moveTo(ringX, cy + 14); ctx.lineTo(W - 20, cy + 14); ctx.stroke();
    // 舱壁鼓胀：队列>0 时在环前堆粒子密度
    if (s.queue > 0) {
      ctx.fillStyle = "rgba(217,119,6,0.25)";
      ctx.beginPath(); ctx.ellipse(ringX - 20, cy, 26 + s.queue, 16, 0, 0, Math.PI * 2); ctx.fill();
    }
    // 熔断环：颜色=状态；OPEN 时环闭合（画满圆环+红）
    ctx.strokeStyle = s.st === "OPEN" ? "#EF4444" : s.st === "HALF_OPEN" ? "#D97706" : "#22C55E";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(ringX, cy, 18, 0, Math.PI * 2); ctx.stroke();
    if (s.st === "OPEN") { ctx.beginPath(); ctx.moveTo(ringX - 12, cy); ctx.lineTo(ringX + 12, cy); ctx.stroke(); }
    // 粒子
    const ps = particles[i];
    for (const p of ps) {
      const blocked = s.st === "OPEN";
      if (!blocked) p.x += p.v;
      const px = ringX + p.x * 3;
      if (px > W - 20) { p.x = 0; continue; }
      ctx.fillStyle = blocked ? "#EF4444" : "#22C55E";
      ctx.beginPath(); ctx.arc(blocked ? ringX - 6 - Math.random() * 4 : px, cy + p.y, 2.5, 0, Math.PI * 2); ctx.fill();
      if (blocked && Math.random() < 0.1) sparks.push({ x: ringX - 6, y: cy, life: 12 });
    }
    // 通道名
    ctx.fillStyle = "#94A3B8"; ctx.font = "11px monospace";
    ctx.fillText(ch, 12, cy + 4);
  });
  // 火花
  sparks = sparks.filter((sp) => sp.life-- > 0);
  for (const sp of sparks) {
    ctx.fillStyle = `rgba(239,68,68,${sp.life / 12})`;
    ctx.fillRect(sp.x + (Math.random() - 0.5) * 8, sp.y + (Math.random() - 0.5) * 8, 2, 2);
  }
  // 入口瓣膜脉冲（限流视觉）
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 300);
  ctx.strokeStyle = `rgba(34,197,94,${0.3 + 0.4 * pulse})`;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(40, 20); ctx.lineTo(40, H - 20); ctx.stroke();
}

function loop() {
  CHANNELS.forEach((_, i) => spawn(i));
  drawFrame();
  if (!reduced) requestAnimationFrame(loop);
}

/* ---------- demo 触发（静态屏状态可验证） ---------- */
$("btn-trip").addEventListener("click", () => {
  state.channels.flaky.st = "OPEN"; renderAll(); if (reduced) drawFrame();
});
$("btn-drain").addEventListener("click", () => {
  state.budget = Math.max(0, state.budget - 20000); renderAll(); if (reduced) drawFrame();
});
$("btn-stall").addEventListener("click", () => {
  state.channels.slow.queue = 48; state.channels.slow.throughput = 0; renderAll(); if (reduced) drawFrame();
});
$("btn-reset").addEventListener("click", () => {
  state.budget = 99321;
  state.channels.flaky.st = "CLOSED";
  state.channels.slow.queue = 0; state.channels.slow.throughput = 3;
  renderAll(); if (reduced) drawFrame();
});

renderAll();
loop();
