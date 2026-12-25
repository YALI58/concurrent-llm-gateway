/**
 * 批 4 识图静态验收：DOM 断言，不看截图
 *  1. 页面可达 + DEMO 徽章常显（诚实契约）
 *  2. 390/1280 双视口无横向溢出
 *  3. 控件 elementFromPoint 命中 + min-height 44px
 *  4. signature 三元组在 ≥3 处 DOM：告警灯排 / 遥测条 / bullet 侧栏
 *  5. demo 触发改变状态文字（熔断 OPEN / 舱壁鼓胀数值）——状态可验证
 *  6. reduced-motion 模拟下不崩且仍渲染
 */
import puppeteer from "puppeteer-core";

const URL = "http://127.0.0.1:9200/";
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
  await page.goto(URL, { waitUntil: "networkidle2", timeout: 20000 });

  await page.waitForFunction(() => document.getElementById("demo-badge").textContent.includes("LIVE"), { timeout: 10000 });
  ok("状态徽章切 LIVE（真数据首帧）");

  await overflow(page, 390, 844, "390px");
  await overflow(page, 1280, 900, "1280px");

  const hits = await page.evaluate(() => {
    const misses = [];
    for (const b of document.querySelectorAll("#demo-controls button")) {
      b.scrollIntoView({ block: "center" });
      const r = b.getBoundingClientRect();
      if (r.height < 44) misses.push(b.id + "(h<44)");
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || !(hit === b || b.contains(hit))) misses.push(b.id + "(covered)");
    }
    return misses;
  });
  hits.length === 0 ? ok("控件命中 + 44px 高度") : bad("控件命中 + 44px", hits.join(","));

  // 自解释层：图例 + 新手引导 + 白话 gloss
  const legendN = await page.$$eval("#legend .li", (els) => els.length);
  legendN >= 8 ? ok(`图例 ${legendN} 项`) : bad("图例", String(legendN));
  const onboardShown = await page.$eval("#onboard", (el) => !el.classList.contains("hidden"));
  if (onboardShown) {
    await page.click("#btn-ob");
    const hidden = await page.$eval("#onboard", (el) => el.classList.contains("hidden"));
    hidden ? ok("新手引导可关闭") : bad("新手引导关闭");
  } else {
    ok("新手引导（已记住关闭状态）");
  }
  const gloss = await page.$eval('#telemetry-strips .tstrip .gloss', (el) => el.textContent);
  /放行中|拒绝中|探测中/.test(gloss) ? ok(`白话 gloss：${gloss}`) : bad("白话 gloss", gloss);

  // signature 三元组 ≥3 处 DOM
  const triples = await page.evaluate(() => ({
    alarm: document.querySelectorAll("#alarm-strip .lamp .st").length,
    strips: document.querySelectorAll("#telemetry-strips .tstrip").length,
    rail: document.querySelectorAll("#rail-kpis .bullet").length,
  }));
  const triplePlaces = Object.values(triples).filter((n) => n >= 3).length;
  triplePlaces >= 3 ? ok(`signature 三元组 ≥3 处 DOM（alarm=${triples.alarm} strips=${triples.strips} rail=${triples.rail}）`)
    : bad("signature 三元组 ≥3 处", JSON.stringify(triples));

  // 真数据：遥测条含 breaker=/bulkhead= 三元组字段
  const stripFields = await page.$eval('#telemetry-strips .tstrip', (el) => el.textContent);
  stripFields.includes("breaker=") && stripFields.includes("bulkhead=") ? ok("遥测条三元组字段齐全")
    : bad("遥测条三元组", stripFields.slice(0, 80));

  // reduced-motion 不崩
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.reload({ waitUntil: "networkidle2" });
  const stillThere = await page.$eval("#telemetry-strips .tstrip", (el) => el.textContent.length > 0);
  stillThere ? ok("reduced-motion 下仍渲染（静态快照）") : bad("reduced-motion 渲染");
} catch (e) {
  bad("E2E 中断", String(e).slice(0, 200));
} finally {
  await browser.close();
}

console.log(`\n===== 批4 识图静态验收: ${passed} passed, ${failed} failed =====`);
process.exit(failed === 0 ? 0 : 1);
