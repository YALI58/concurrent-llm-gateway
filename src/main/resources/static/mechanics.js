/* mechanics.js — 并发机制检视器（物理引擎版）
 * 三块画布：工人与传送带（弹簧滑行/工人臂抽动/被拒弹飞）、CAS 争夺场（球撞值石、
 * 抢到绿闪吸收、抢输弹回重试）、熔断闸刀（弹簧翻转、电流流动、跳闸电弧）
 * 数据源 /gateway/mechanics 800ms 轮询；deltas 驱动爆发事件；reduced-motion 只画静态帧 */
"use strict";

const CHANNELS = ["fast", "slow", "flaky", "stall", "dead"];
const $ = (id) => document.getElementById(id);
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let data = null, prev = null, errText = "";
let t = 0;

/* ---------------- 物理状态 ---------------- */
const blocks = CHANNELS.map(() => []);          // 传送带上的排队块 {v: 弹簧位移, target}
const bounces = [];                              // 被拒弹飞 {x,y,vx,vy,life}
const floaters = [];                             // "+1" 浮字
const shake = CHANNELS.map(() => 0);
const orbs = [];                                 // CAS 争夺球
let stoneFlash = 0;
let knifeAng = CHANNELS.map(() => 0);            // 闸刀角度（弹簧）
let knifeVel = CHANNELS.map(() => 0);
let arcs = CHANNELS.map(() => []);               // 跳闸电弧 {ax,ay,bx,by,life}
let prevState = CHANNELS.map(() => "CLOSED");

function plateau(cy) { return cy; }

/* ---------------- 拉数 + 增量事件 ---------------- */
async function pull() {
  try {
    const r = await fetch("/gateway/mechanics");
    data = await r.json();
    errText = "";
    handleDeltas();
    renderHud();
  } catch (e) {
    errText = "数据源断开: " + e.message;
  }
}

function deltaOf(getter) {
  if (!prev) return 0;
  return Math.max(0, getter(data) - getter(prev));
}

function handleDeltas() {
  if (!data) { prev = data; return; }
  // 逐通道：排队块目标、被拒弹飞、完成浮字、状态跳闸电弧
  CHANNELS.forEach((c, i) => {
    const b = (data.bulkhead || {})[c] || {};
    const want = Math.min(b.queueSize || 0, 64);
    const arr = blocks[i];
    while (arr.length < want) arr.push({ v: 1 });     // 新块从最右挤入（v=1 远离目标 → 弹簧拉过去）
    while (arr.length > want) arr.pop();
    const rejD = deltaOf((d) => ((d.bulkhead || {})[c] || {}).rejected || 0);
    if (rejD > 0) {
      for (let k = 0; k < Math.min(rejD, 3); k++) {
        bounces.push({ x: 1140, y: 0, vx: 2.5 + Math.random() * 2, vy: -3 - Math.random() * 2, life: 40, row: i });
      }
      shake[i] = 8;
    }
    const compD = deltaOf((d) => ((d.bulkhead || {})[c] || {}).completed || 0);
    if (compD > 0) {
      floaters.push({ row: i, txt: "+" + compD, life: 34 });
    }
    // 熔断跳闸电弧
    const st = ((data.breakers || {})[c] || {}).state || "CLOSED";
    if (st !== prevState[i]) {
      if (st === "OPEN") {
        for (let k = 0; k < 5; k++) arcs[i].push(jag(i));
      }
      prevState[i] = st;
    }
  });
  // CAS 增量：通过 → 绿球射向值石；重试 → 红球冲撞弹回
  const source = (d, key) => (d || {})[key] || {};
  const gD = deltaOf((d) => source(source(d, "rateLimiter"), "grants").grants || 0)
           + deltaOf((d) => source(source(d, "budget"), "grants").grants || 0);
  const rD = deltaOf((d) => source(source(d, "rateLimiter"), "casRetries").casRetries || 0)
           + deltaOf((d) => source(source(d, "budget"), "casRetries").casRetries || 0);
  for (let k = 0; k < Math.min(gD, 4); k++) orbs.push(makeOrb(true));
  for (let k = 0; k < Math.min(rD, 6); k++) orbs.push(makeOrb(false));
  if (gD > 0) stoneFlash = 10;
  prev = data;
}

function makeOrb(grant) {
  const ang = Math.random() * Math.PI * 2;
  const rad = 280 + Math.random() * 60;
  const cx = 600, cy = 90;
  return {
    x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad * 0.35,
    vx: -Math.cos(ang) * 7, vy: -Math.sin(ang) * 7 * 0.35,
    grant, life: 80, r: grant ? 6 : 4,
  };
}

/* ---------------- 画布 ---------------- */
const cvC = $("cv-conveyor"), cxC = cvC.getContext("2d");
const cvA = $("cv-cas"), cxA = cvA.getContext("2d");
const cvK = $("cv-knife"), cxK = cvK.getContext("2d");

function rowY(i) { return 34 + i * 56; }

function drawConveyor() {
  const W = cvC.width, H = cvC.height;
  cxC.clearRect(0, 0, W, H);
  CHANNELS.forEach((c, i) => {
    const b = ((data && data.bulkhead) || {})[c] || {};
    const y = rowY(i);
    const active = b.active || 0, core = b.core || 4;
    // 工人区（左端）
    for (let w = 0; w < core; w++) {
      const wx = 28 + w * 30;
      const working = w < active;
      const swing = working ? Math.sin(t * 0.25 + w + i) * 0.55 : 0.1;
      cxC.save();
      cxC.translate(wx, y);
      cxC.fillStyle = "#1E293B";
      cxC.fillRect(-8, 10, 16, 8);
      cxC.rotate(swing);
      cxC.strokeStyle = working ? "#22C55E" : "#475569";
      cxC.lineWidth = 3;
      cxC.beginPath(); cxC.moveTo(0, 8); cxC.lineTo(0, -14); cxC.stroke();
      cxC.beginPath(); cxC.arc(0, -16, 4, 0, Math.PI * 2); cxC.fillStyle = working ? "#22C55E" : "#475569"; cxC.fill();
      cxC.restore();
    }
    // 传送带轨道
    const shakeX = shake[i] > 0 ? (Math.random() - 0.5) * shake[i] : 0;
    cxC.strokeStyle = "#1E293B";
    cxC.lineWidth = 1;
    cxC.strokeRect(160 + shakeX, y - 13, 1000, 26);
    // 排队块：弹簧滑向各自槽位（从右往左排）
    const arr = blocks[i];
    for (let j = 0; j < arr.length; j++) {
      const target = 1140 - j * 14;
      const blk = arr[j];
      blk.v += (target - blk.v) * 0.18;
      blk.v *= 0.8;
      cxC.fillStyle = "rgba(217,119,6,0.85)";
      cxC.fillRect(blk.v, y - 9, 10, 18);
    }
    // 文字标注
    cxC.fillStyle = "#94A3B8";
    cxC.font = "11px monospace";
    cxC.fillText(`${c} 工人${active}/${core} 排队${b.queueSize || 0}/64`, 12, y - 22);
  });
  // 被拒弹飞块
  for (let k = bounces.length - 1; k >= 0; k--) {
    const p = bounces[k];
    p.x += p.vx; p.y += p.vy; p.vy += 0.28; p.life--;
    cxC.fillStyle = `rgba(239,68,68,${Math.max(0, p.life / 40)})`;
    cxC.fillRect(p.x, rowY(p.row) + p.y, 10, 12);
    if (p.life <= 0 || p.y > 30) bounces.splice(k, 1);
  }
  // "+1" 浮字
  for (let k = floaters.length - 1; k >= 0; k--) {
    const f = floaters[k];
    f.life--;
    cxC.fillStyle = `rgba(34,197,94,${Math.max(0, f.life / 34)})`;
    cxC.font = "12px monospace";
    cxC.fillText(f.txt, 60, rowY(f.row) - 26 - (34 - f.life) * 0.7);
    if (f.life <= 0) floaters.splice(k, 1);
  }
  shake.forEach((s, i) => { if (s > 0) shake[i] = s - 0.8; });
}

function drawCas() {
  const W = cvA.width, H = cvA.height, cx = W / 2, cy = H / 2;
  cxA.clearRect(0, 0, W, H);
  // 空闲动效：扩散波纹（无请求时也在呼吸，画布不空）
  for (let k = 0; k < 3; k++) {
    const rad = ((t * 1.6 + k * 90) % 260) + 30;
    const alpha = Math.max(0, 0.35 - rad / 800);
    cxA.strokeStyle = `rgba(34,197,94,${alpha})`;
    cxA.lineWidth = 1.5;
    cxA.beginPath(); cxA.arc(cx, cy, rad, 0, Math.PI * 2); cxA.stroke();
  }
  // 旋转虚线环（争夺场的轨道）
  cxA.save();
  cxA.translate(cx, cy);
  cxA.rotate(t * 0.02);
  cxA.strokeStyle = "rgba(148,163,184,0.35)";
  cxA.lineWidth = 2;
  cxA.setLineDash([10, 14]);
  cxA.beginPath(); cxA.arc(0, 0, 70, 0, Math.PI * 2); cxA.stroke();
  cxA.setLineDash([]);
  cxA.restore();
  // 值石脉动
  const pulse = 1 + 0.08 * Math.sin(t * 0.12);
  cxA.fillStyle = stoneFlash > 0 ? `rgba(34,197,94,${0.5 + 0.3 * Math.sin(t)})` : "rgba(34,197,94,0.22)";
  cxA.beginPath(); cxA.arc(cx, cy, 26 * pulse, 0, Math.PI * 2); cxA.fill();
  cxA.strokeStyle = "#22C55E"; cxA.lineWidth = 2;
  cxA.beginPath(); cxA.arc(cx, cy, 26 * pulse, 0, Math.PI * 2); cxA.stroke();
  cxA.fillStyle = "#F8FAFC"; cxA.font = "11px monospace"; cxA.textAlign = "center";
  cxA.fillText("原子值", cx, cy + 4); cxA.textAlign = "left";
  if (stoneFlash > 0) stoneFlash--;
  // 球
  for (let k = orbs.length - 1; k >= 0; k--) {
    const o = orbs[k];
    o.x += o.vx; o.y += o.vy; o.life--;
    const dx = o.x - cx, dy = o.y - cy;
    const dist = Math.hypot(dx, dy);
    if (o.grant) {
      cxA.fillStyle = "rgba(34,197,94,0.9)";
    } else {
      cxA.fillStyle = "rgba(239,68,68,0.9)";
    }
    cxA.beginPath(); cxA.arc(o.x, o.y, o.r, 0, Math.PI * 2); cxA.fill();
    if (dist < 30) {
      if (!o.grant) {
        // 抢输：弹回重来
        const nx = dx / (dist || 1), ny = dy / (dist || 1);
        o.vx = nx * 5 + (Math.random() - 0.5) * 2;
        o.vy = ny * 5 + (Math.random() - 0.5) * 2;
        o.life = Math.min(o.life, 22);
      } else {
        o.life = 0; // 抢到：吸收
        stoneFlash = 6;
      }
    }
    if (o.life <= 0) orbs.splice(k, 1);
  }
}

function jag(i) {
  const px = 20 + i * 236 + 100, py = 120;
  return {
    ax: px + (Math.random() - 0.5) * 50, ay: py + (Math.random() - 0.5) * 40,
    bx: px + (Math.random() - 0.5) * 60, by: py + (Math.random() - 0.5) * 50, life: 14,
  };
}

function drawKnife() {
  const W = cvK.width, H = cvK.height;
  cxK.clearRect(0, 0, W, H);
  CHANNELS.forEach((c, i) => {
    const st = ((data && data.breakers) || {})[c] ? data.breakers[c].state : "CLOSED";
    // 弹簧刀闸目标角：CLOSED=-0.55 抬起通电，OPEN=1.0 砸下，HALF=0.35 悬空
    const target = st === "OPEN" ? 1.0 : st === "HALF_OPEN" ? 0.35 + 0.12 * Math.sin(t * 0.5) : -0.55;
    knifeVel[i] += (target - knifeAng[i]) * 0.10;
    knifeVel[i] *= 0.80;
    knifeAng[i] += knifeVel[i];

    const px = 20 + i * 236;
    const cy = 120;
    const pivotX = px + 60, pivotY = cy;
    // 左端子
    cxK.fillStyle = "#475569";
    cxK.beginPath(); cxK.arc(pivotX, pivotY, 7, 0, Math.PI * 2); cxK.fill();
    // 右端子
    const rightX = px + 150;
    cxK.beginPath(); cxK.arc(rightX, pivotY, 7, 0, Math.PI * 2); cxK.fill();

    // 通电时电流虚线从右端子流向远处（流动）
    if (st === "CLOSED") {
      cxK.strokeStyle = "#22C55E";
      cxK.lineWidth = 2;
      cxK.setLineDash([6, 6]);
      cxK.lineDashOffset = -t * 0.8;
      cxK.beginPath(); cxK.moveTo(rightX, pivotY); cxK.lineTo(px + 200, pivotY); cxK.stroke();
      cxK.setLineDash([]);
    }

    // 刀闸臂
    cxK.save();
    cxK.translate(pivotX, pivotY);
    cxK.rotate(knifeAng[i]);
    cxK.strokeStyle = st === "OPEN" ? "#EF4444" : st === "HALF_OPEN" ? "#D97706" : "#22C55E";
    cxK.lineWidth = 5;
    cxK.beginPath(); cxK.moveTo(0, 0); cxK.lineTo(88, 0); cxK.stroke();
    cxK.restore();

    // 跳闸电弧
    arcs[i].forEach((a) => {
      a.life--;
      cxK.strokeStyle = `rgba(239,68,68,${a.life / 14})`;
      cxK.lineWidth = 1.5;
      cxK.beginPath(); cxK.moveTo(a.ax, a.ay); cxK.lineTo(a.bx, a.by); cxK.stroke();
    });
    arcs[i] = arcs[i].filter((a) => a.life > 0);

    // 标签
    cxK.fillStyle = "#94A3B8";
    cxK.font = "11px monospace";
    const b = ((data && data.breakers) || {})[c] || {};
    cxK.fillText(`${c} ${st}`, px + 10, 26);
    cxK.fillText(`跳闸${b.trips || 0} 试探${b.halfOpens || 0} 恢复${b.closes || 0}`, px + 90, 26);
  });
}

/* ---------------- HUD（DOM，可断言） ---------------- */
function renderHud() {
  if (!data) return;
  $("hud-pool").innerHTML = CHANNELS.map((c) => {
    const b = (data.bulkhead || {})[c] || {};
    return `<div class="row" data-channel="${c}"><b>${c}</b> 在干活 <b>${b.active || 0}</b>/${b.core || 4}` +
      ` 排队 <b>${b.queueSize || 0}</b>/${b.queueCap || 64} 完成 <b>${b.completed || 0}</b> 被拒 <b>${b.rejected || 0}</b></div>`;
  }).join("");
  const rl = data.rateLimiter || {}, bg = data.budget || {};
  $("hud-cas").innerHTML =
    `<div class="row" data-src="rateLimiter"><b>限流器·令牌桶</b> 尝试 <b>${rl.attempts || 0}</b> 通过 <b>${rl.grants || 0}</b> CAS重试 <b>${rl.casRetries || 0}</b> 桶余量 <b>${rl.available || 0}</b>/${rl.capacity || 0}</div>` +
    `<div class="row" data-src="budget"><b>预算账本</b> 尝试 <b>${bg.attempts || 0}</b> 通过 <b>${bg.grants || 0}</b> CAS重试 <b>${bg.casRetries || 0}</b> 剩余 <b>${bg.remaining || 0}</b>/${bg.cap || 0}</div>`;
  $("hud-breakers").innerHTML = CHANNELS.map((c) => {
    const b = (data.breakers || {})[c] || {};
    const st = b.state || "CLOSED";
    const cls = st === "OPEN" ? "open" : st === "HALF_OPEN" ? "half" : "closed";
    return `<div class="row" data-channel="${c}"><b>${c}</b> <span class="st ${cls}">${st}</span>` +
      ` 跳闸 <b>${b.trips || 0}</b> 试探 <b>${b.halfOpens || 0}</b> 恢复 <b>${b.closes || 0}</b>` +
      ` 失败窗口 <b>${b.windowFailures || 0}</b>/${b.windowSeen || 0}</div>`;
  }).join("");
  $("err").textContent = errText;
}

/* ---------------- 主循环 ---------------- */
function frame() {
  t++;
  drawConveyor();
  drawCas();
  drawKnife();
  if (!reduced) requestAnimationFrame(frame);
}

pull();
setInterval(pull, 800);
if (reduced) {
  // 静态快照：拉数后画一帧
  const timer = setInterval(() => { if (data) { drawConveyor(); drawCas(); drawKnife(); clearInterval(timer); } }, 200);
} else {
  frame();
}
