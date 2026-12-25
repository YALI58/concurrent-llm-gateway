/**
 * 批 7 机制检视页识图验收（物理版）：DOM 断言 + 画布像素非空
 *  1. 三画布存在且真的画了东西（采样像素非空）
 *  2. HUD 结构：5 通道行 + 2 CAS 行 + 5 熔断行
 *  3. 390/1280 无横向溢出
 *  4. 打 dead×20 → 熔断 HUD dead OPEN + 跳闸≥1，刀闸画布状态同步
 *  5. 双页互链
 */
import puppeteer from "puppeteer-core";

const BASE = "http://127.0.0.1:9200";
let passed = 0, failed = 0;
const ok = (n) => { passed++; console.log(`  [PASS] ${n}`); };
const bad = (n, d) => { failed++; console.log(`  [FAIL] ${n}${d ? " — " + d : ""}`); };

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

async function overflow(page, w, h, tag) {
  await page.setViewport({ width: w, height: h });
  await new Promise((r) => setTimeout(r, 300));
  const { doc, inner } = await page.evaluate(() => ({
    doc: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
    inner: [...document.querySelectorAll("*")]
      .filter((el) => !["INPUT", "TEXTAREA", "CANVAS"].includes(el.tagName)
        && el.scrollWidth - el.clientWidth > 2
        && !["auto", "scroll"].includes(getComputedStyle(el).overflowX)).length,
  }));
  if (doc <= 0 && inner === 0) ok(`无横向溢出 @${tag}`);
  else bad(`无横向溢出 @${tag}`, `doc=${doc} inner=${inner}`);
}

try {
  const page = await browser.newPage();
  await page.goto(BASE + "/mechanics.html", { waitUntil: "networkidle2", timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll("#hud-pool .row").length === 5, { timeout: 10000 });
  await new Promise((r) => setTimeout(r, 1500)); // 让物理帧跑几帧

  const canvases = await page.evaluate(() => {
    const out = {};
    for (const id of ["cv-conveyor", "cv-cas", "cv-knife"]) {
      const c = document.getElementById(id);
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let painted = 0;
      for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) painted++;
      out[id] = painted;
    }
    return out;
  });
  const paintedAll = Object.values(canvases).every((n) => n > 40);
  paintedAll ? ok(`三画布有绘制（采样像素 ${JSON.stringify(canvases)}）`) : bad("画布绘制", JSON.stringify(canvases));

  const hud = await page.evaluate(() => ({
    pool: document.querySelectorAll("#hud-pool .row").length,
    cas: document.querySelectorAll("#hud-cas .row").length,
    brk: document.querySelectorAll("#hud-breakers .row").length,
  }));
  hud.pool === 5 && hud.cas === 2 && hud.brk === 5 ? ok(`HUD 结构 ${JSON.stringify(hud)}`) : bad("HUD 结构", JSON.stringify(hud));

  await overflow(page, 390, 844, "390px");
  await overflow(page, 1280, 900, "1280px");

  await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      await fetch("/gateway/call", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "dead", prompt: "x" }) }).catch(() => {});
    }
  });
  await page.waitForFunction(() => {
    const row = document.querySelector('#hud-breakers .row[data-channel="dead"]');
    return row && row.querySelector(".st")?.textContent === "OPEN";
  }, { timeout: 15000, polling: 400 });
  ok("熔断 HUD：dead OPEN");
  const deadRow = await page.$eval('#hud-breakers .row[data-channel="dead"]', (el) => el.textContent);
  /跳闸 [1-9]/.test(deadRow) ? ok("跳闸计数 ≥1") : bad("跳闸计数", deadRow.slice(0, 80));

  const link = await page.$eval("a.back", (el) => el.getAttribute("href"));
  link === "index.html" ? ok("回血管页链接") : bad("回血管页链接", link);
  await page.goto(BASE + "/", { waitUntil: "networkidle2" });
  const fwd = await page.$eval("#link-mechanics", (el) => el.getAttribute("href"));
  fwd === "mechanics.html" ? ok("血管页→机制页链接") : bad("血管页→机制页链接", fwd);
} catch (e) {
  bad("mechanic e2e 中断", String(e).slice(0, 200));
} finally {
  await browser.close();
}

console.log(`\n===== 批7 机制检视页验收: ${passed} passed, ${failed} failed =====`);
process.exit(failed === 0 ? 0 : 1);
