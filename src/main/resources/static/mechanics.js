/* mechanics.js — 并发机制检视器（数据源 /gateway/mechanics，1s 轮询） */
"use strict";
const CHANNELS = ["fast", "slow", "flaky", "stall", "dead"];
const $ = (id) => document.getElementById(id);

function esc(s) { return String(s).replace(/[<>&]/g, (c) => ({"<":"&lt;",">":"&gt;","&":"&amp;"}[c])); }

function renderPool(pool) {
  $("pool-grid").innerHTML = CHANNELS.map((c) => {
    const m = pool[c] || {};
    const workers = Array.from({length: m.core || 0}, (_, i) =>
      `<span class="w ${i < (m.active || 0) ? "on" : ""}"></span>`).join("");
    const qcells = Array.from({length: m.queueCap || 0}, (_, i) =>
      `<span class="q ${i < (m.queueSize || 0) ? "on" : ""}"></span>`).join("");
    return `<div class="card"><h3>${c}</h3><div class="workers">${workers}</div>` +
      `<div class="qgrid">${qcells}</div>` +
      `<div class="kv"><span>在干活 <b>${m.active ?? 0}</b>/<b>${m.core ?? 0}</b></span>` +
      `<span>排队 <b>${m.queueSize ?? 0}</b>/<b>${m.queueCap ?? 0}</b></span>` +
      `<span>已完成 <b>${m.completed ?? 0}</b></span>` +
      `<span>被拒 <b>${m.rejected ?? 0}</b></span></div></div>`;
  }).join("");
}

function casCard(title, m, extra) {
  return `<div class="card"><h3>${title}</h3><div class="kv">` +
    `<span>尝试 <b>${m.attempts ?? 0}</b></span>` +
    `<span>通过 <b>${m.grants ?? 0}</b></span>` +
    `<span>CAS 重试 <b>${m.casRetries ?? 0}</b></span>${extra || ""}</div></div>`;
}

function renderCas(d) {
  $("cas-grid").innerHTML =
    casCard("限流器 · 令牌桶", d.rateLimiter,
      `<span>桶容量 <b>${d.rateLimiter.capacity}</b></span><span>余量 <b>${d.rateLimiter.available}</b></span>`) +
    casCard("预算账本", d.budget,
      `<span>剩余 <b>${d.budget.remaining}</b>/${d.budget.cap}</span>`);
}

function renderBreakers(b) {
  $("breaker-grid").innerHTML = CHANNELS.map((c) => {
    const m = b[c] || {};
    const cls = m.state === "OPEN" ? "open" : m.state === "HALF_OPEN" ? "half" : "closed";
    return `<div class="card"><h3>${c}<span class="badge-s ${cls}">${m.state}</span></h3><div class="kv">` +
      `<span>跳闸 <b>${m.trips ?? 0}</b></span>` +
      `<span>试探 <b>${m.halfOpens ?? 0}</b></span>` +
      `<span>恢复 <b>${m.closes ?? 0}</b></span>` +
      `<span>失败窗口 <b>${m.windowFailures ?? 0}</b>/<b>${m.windowSeen ?? 0}</b></span></div></div>`;
  }).join("");
}

async function refresh() {
  try {
    const d = await (await fetch("/gateway/mechanics")).json();
    renderPool(d.bulkhead || {});
    renderCas(d);
    renderBreakers(d.breakers || {});
    $("err").textContent = "";
  } catch (e) {
    $("err").textContent = "数据源断开: " + e.message;
  }
}
refresh();
setInterval(refresh, 1000);
