/**
 * 批 7 机制检视页识图验收：DOM 断言
 *  1. 三区块存在（线程池 / CAS / 熔断状态机）
 *  2. 390/1280 无横向溢出
 *  3. 每通道 4 worker 格 + 64 队列格渲染
 *  4. 打 dead×20 → 熔断区块 dead OPEN + trips ≥ 1（机制真相与血管页一致）
 *  5. 双页互链存在（index ↔ mechanics）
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
  await page.waitForFunction(() => document.querySelectorAll("#pool-grid .card").length === 5, { timeout: 10000 });
  ok("三区块 + 5 通道卡片渲染");

  const cells = await page.evaluate(() => ({
    workers: document.querySelectorAll("#pool-grid .card:first-child .w").length,
    q: document.querySelectorAll("#pool-grid .card:first-child .q").length,
    cas: document.querySelectorAll("#cas-grid .card").length,
    breakers: document.querySelectorAll("#breaker-grid .card").length,
  }));
  cells.workers === 4 && cells.q === 64 && cells.cas === 2 && cells.breakers === 5
    ? ok(`结构：worker×${cells.workers} 队列格×${cells.q} CAS卡×${cells.cas} 熔断卡×${cells.breakers}`)
    : bad("结构", JSON.stringify(cells));

  await overflow(page, 390, 844, "390px");
  await overflow(page, 1280, 900, "1280px");

  // 打 dead×20 → 机制页应看到 dead OPEN + trips≥1
  await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      await fetch("/gateway/call", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "dead", prompt: "x" }) }).catch(() => {});
    }
  });
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll("#breaker-grid .card")];
    const dead = cards.find((c) => c.querySelector("h3")?.textContent.includes("dead"));
    return dead && dead.querySelector(".badge-s")?.textContent === "OPEN";
  }, { timeout: 15000, polling: 500 });
  ok("熔断机制真相：dead OPEN");

  const deadCard = await page.evaluate(() => {
    const dead = [...document.querySelectorAll("#breaker-grid .card")]
      .find((c) => c.querySelector("h3")?.textContent.includes("dead"));
    return dead.textContent;
  });
  /跳闸 [1-9]/.test(deadCard) ? ok("跳闸计数 ≥1") : bad("跳闸计数", deadCard.slice(0, 80));

  // 互链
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
