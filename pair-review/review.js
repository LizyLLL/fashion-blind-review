"use strict";
const $ = id => document.getElementById(id);
const review = JSON.parse($("review-data").textContent);
const internal = document.body.dataset.mode === "internal";
const {cases} = review;
const imagePreviews = JSON.parse($("review-image-previews")?.textContent || "{}");
const previewSizes = "(max-width: 1720px) calc((100vw - 96px) / 3), 528px";
let imageEpoch = 0;
let zoomEpoch = 0;
const warmImages = [];
const metrics = [
  ["demand", "需求", "哪组整体最符合这条需求？"],
  ["aesthetic", "美学", "哪组穿搭本身整体更好看？"],
  ["diversity", "多样性", "哪组已展示方案的搭配方向更有差异？"],
  ["overall", "综合", "综合考虑，你会推荐哪一组？"],
];
const options = [["A", "A"], ["B", "B"], ["C", "C"], ["tie", "无明显差别"], ["unsure", "难判"]];
const pretty = Object.fromEntries(options);
const valid = new Set(options.map(([value]) => value));
const genders = ["男", "女", "不便透露"];
const storageKey = `blind-review:${review.id}`;
const votes = Object.create(null);
const pending = new Map();
let i = 0, profile = null, ready = false, admin = false, busy = false;
let saveError = "", lastStats = null, timer;

function el(tag, attrs = {}, body) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (body !== undefined) node.textContent = body;
  return node;
}
function voteFor(id) { return votes[id] ||= Object.create(null); }
function allowed(c, value) {
  return ["tie", "unsure"].includes(value) ||
    c.groups["ABC".indexOf(value)]?.some(slot => Boolean(slot.image));
}
function complete(id) {
  const c = cases.find(c => c.id === id);
  return metrics.every(([key]) => allowed(c, votes[id]?.[key]));
}
function hasVote(v) { return metrics.some(([key]) => valid.has(v?.[key])) || Boolean(v?.notes?.trim()); }
function loadVotes(saved) {
  for (const c of cases) {
    const v = saved?.[c.id];
    if (!v) continue;
    for (const [key] of metrics) if (allowed(c, v[key])) voteFor(c.id)[key] = v[key];
    if (typeof v.notes === "string") voteFor(c.id).notes = v.notes.slice(0, 2000);
  }
}
function saveLocal() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({profile, current: cases[i].id, votes}));
    saveError = "";
  } catch {
    saveError = "浏览器无法保存，请及时下载 CSV";
  }
}
async function api(path, payload) {
  const response = await fetch(`/api/pair-review${path}`, {
    credentials: "same-origin", cache: "no-store",
    ...(payload === undefined ? {} : {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({...payload, datasetId: review.id}),
    }),
  });
  if (response.status === 401 || response.redirected) throw Error("登录已失效，请重新打开内网评审页");
  if (response.status === 403) throw Error("当前账号没有查看权限");
  if (response.status === 409) throw Error("题目版本已更新，请刷新页面后重新填写评审信息");
  if (!response.ok) throw Error("服务暂时不可用，请稍后重试");
  try { return await response.json(); } catch { throw Error("未收到有效响应，请检查组织登录状态"); }
}
function status() {
  $("status").dataset.error = String(Boolean(saveError));
  $("status").textContent = saveError || (internal
    ? pending.size || busy ? "正在保存到内网…" : "已保存到内网"
    : "保存在当前浏览器");
  $("retry").hidden = !internal || !pending.size || !saveError || busy;
}
async function drain() {
  if (busy || !pending.size) return;
  busy = true; saveError = ""; status();
  try {
    while (pending.size) {
      const [key, patch] = pending.entries().next().value;
      await api("/vote", patch);
      if (pending.get(key) === patch) pending.delete(key);
    }
  } catch (error) {
    saveError = `${error.message}；仍有未同步投票。可重试或先导出 CSV。`;
  } finally { busy = false; status(); }
}
function change(caseId, field, value) {
  voteFor(caseId)[field] = value;
  if (internal) {
    pending.set(`${caseId}:${field}`, {caseId, field, value});
    clearTimeout(timer);
    if (field === "notes") timer = setTimeout(drain, 450);
    else void drain();
  } else saveLocal();
  refresh();
}
function imageSource(img, src, ref) {
  const entry = imagePreviews[src];
  if (!entry) { img.src = src; return; }
  img.width = entry.width; img.height = entry.height;
  if (ref) img.src = entry.thumb || src;
  else {
    img.sizes = previewSizes;
    img.srcset = `${entry.preview} ${entry.previewWidth}w, ${src} ${entry.width}w`;
    img.src = entry.preview;
  }
}
function warmNext() {
  const epoch = ++imageEpoch;
  warmImages.length = 0;
  if (internal || !Object.keys(imagePreviews).length || !cases[i + 1] ||
      navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType || "")) return;
  const firstGroup = [...$("groups").querySelectorAll(".group:first-child img")];
  const loaded = img => img.complete ? Promise.resolve() : new Promise(resolve => {
    img.addEventListener("load", resolve, {once:true});
    img.addEventListener("error", resolve, {once:true});
  });
  void Promise.all(firstGroup.map(loaded)).then(() => {
    const prepare = () => {
      if (epoch !== imageEpoch) return;
      const next = cases[i + 1];
      for (const [src, ref] of [
        ...next.input.map(src => [src, true]),
        ...next.groups.flat().filter(slot => slot.image).map(slot => [slot.image, false]),
      ]) {
        const img = new Image();
        img.decoding = "async"; img.fetchPriority = "low";
        imageSource(img, src, ref); warmImages.push(img);
      }
    };
    if (window.requestIdleCallback) window.requestIdleCallback(prepare, {timeout:1500});
    else setTimeout(prepare, 200);
  });
}
function photo(src, label, ref = false, firstGroup = false) {
  const button = el("button", {type:"button", class:`photo${ref ? " ref" : ""}`, "aria-label":`放大${label}`});
  const img = el("img", {alt:label, decoding:"async"});
  img.onerror = () => { button.classList.add("bad"); button.disabled = true; };
  if (Object.keys(imagePreviews).length) {
    img.loading = ref || firstGroup ? "eager" : "lazy";
    img.fetchPriority = firstGroup ? "high" : "low";
  }
  imageSource(img, src, ref); button.append(img);
  button.onclick = () => {
    const epoch = ++zoomEpoch;
    $("large").src = img.currentSrc || img.src; $("large").alt = label;
    $("zoom-caption").textContent = label; $("zoom").showModal();
    if ($("large").src !== new URL(src, document.baseURI).href) {
      const full = new Image();
      full.onload = () => {
        if (epoch === zoomEpoch && $("zoom").open) $("large").src = src;
      };
      full.src = src;
    }
  };
  return button;
}
function refresh() {
  const current = votes[cases[i].id] || {};
  const n = cases.filter(c => complete(c.id)).length;
  $("progress").max = cases.length; $("progress").value = n;
  $("progress-label").textContent = `已完成 ${n} / ${cases.length}`;
  for (const [j, option] of [...$("jump").options].entries()) {
    option.textContent = `${cases[j].dataset} · 第 ${j+1} 题${complete(cases[j].id) ? " ✓" : hasVote(votes[cases[j].id]) ? " ·" : ""}`;
  }
  $("prev").disabled = i === 0; $("next").disabled = i === cases.length - 1;
  $("unreviewed").disabled = n === cases.length;
  $("export").disabled = $("summary-export").disabled = !cases.some(c => hasVote(votes[c.id]));
  for (const button of $("choices").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(current[button.dataset.metric] === button.dataset.vote));
  }
  if ($("personal-results").open) personalStats();
  status();
}
function render() {
  const c = cases[i];
  $("jump").value = String(i); $("demand").textContent = c.demand;
  $("request-title").textContent = `${c.dataset} · 第 ${i+1} / ${cases.length} 题 · 用户原始需求`;
  $("refs").replaceChildren(...c.input.map((p,j) => photo(p, `用户参考图 ${j+1}`, true)));
  if (!c.input.length && c.dataset === "V8") {
    $("refs").append(el("p", {class:"quiet"}, "参考图暂不展示，请根据文字需求评审。"));
  }
  $("groups").replaceChildren(...c.groups.map((g,j) => {
    const label = "ABC"[j], count = g.filter(slot => slot.image).length;
    const group = el("section", {class:"group", "aria-label":`${label} 组`});
    const grid = el("div", {class:"looks", "data-count":g.length});
    grid.append(...g.map(slot => {
      const wrap = el("div", {class:"slot"});
      wrap.append(el("p", {class:"slot-rank"}, `第 ${slot.rank} 套`),
        slot.image ? photo(slot.image, `${label} 组 · 第 ${slot.rank} 套`, false, j === 0) :
          el("div", {class:"missing"}, slot.status || "未生成上身图"));
      return wrap;
    }));
    if (!g.length) grid.append(el("p", {class:"empty-group"}, "本组暂无结果，不能投票"));
    group.append(el("h2", {}, `${label} 组 · ${count} 套${count < 3 && c.dataset === "V8" ? "（不足三套）" : ""}`), grid); return group;
  }));
  $("choices").replaceChildren(...metrics.map(([key, name, prompt]) => {
    const field = el("fieldset", {class:"metric", "data-importance":key});
    const buttons = el("div", {class:"buttons"});
    for (const [val, label] of options) {
      if (val === "C" && c.groups.length < 3) continue;
      const b = el("button", {class:"pick", type:"button", "data-metric":key, "data-vote":val, "aria-label":`${name}：${label}`}, label);
      b.disabled = !allowed(c, val);
      if (b.disabled) b.title = "本组暂无结果，不能投票";
      b.onclick = () => change(c.id, key, votes[c.id]?.[key] === val ? "" : val);
      buttons.append(b);
    }
    field.append(el("legend", {}, name), el("p", {class:"quiet"}, prompt), buttons); return field;
  }));
  $("notes").value = votes[c.id]?.notes || "";
  refresh();
  warmNext();
}
function move(j) {
  if (!profile || j < 0 || j >= cases.length || j === i) return;
  i = j;
  if (internal) { clearTimeout(timer); void drain(); } else saveLocal();
  render(); window.scrollTo(0,0);
}
function csv(rows, label) {
  const escape = value => {
    let s = String(value ?? "");
    if (/^[\r\n\t]|^\s*[=+\-@＝＋－＠]/u.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(escape).join(",")).join("\r\n")], {type:"text/csv;charset=utf-8"}));
  const link = el("a", {href:url, download:`穿搭盲评_${label}_${review.id}_${new Date().toISOString().replaceAll(":", "")}.csv`});
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function detailedCsv() {
  csv([["评测ID","评审ID","姓名","性别","盲评编号","数据集",...metrics.map(m => m[1]),"备注"],
    ...cases.filter(c => hasVote(votes[c.id])).map(c => {
      const v = votes[c.id];
      return [review.id, profile.id, profile.name, profile.gender, c.id, c.dataset,
        ...metrics.map(([key]) => pretty[v[key]] || ""), v.notes || ""];
    })], "逐题投票");
}
const statsHeader = ["维度", "A", "B", "C", "无明显差别", "难判", "已投票数"];
function tally(entries) {
  return metrics.map(([key, label]) => {
    const totals = options.map(([choice]) => entries.filter(r => r.metric === key && r.choice === choice)
      .reduce((sum, row) => sum + row.count, 0));
    return [label, ...totals, totals.reduce((a,b) => a+b, 0)];
  });
}
function localEntries() {
  return cases.flatMap(c => metrics.filter(([key]) => allowed(c, votes[c.id]?.[key]))
    .map(([metric]) => ({case_id:c.id, dataset:c.dataset, metric, choice:votes[c.id][metric], count:1})));
}
function statsTable(headers, rows, highlight = false) {
  const wrap = el("div", {class:"table-wrap", tabindex:"0"});
  const table = el("table"), thead = el("thead"), hr = el("tr"), tbody = el("tbody");
  for (const h of headers) hr.append(el("th", {scope:"col"}, h));
  thead.append(hr); table.append(thead, tbody); wrap.append(table);
  for (const row of rows) {
    const tr = el("tr", highlight && row[0] === "综合" ? {class:"overall"} : {});
    row.forEach((item,j) => tr.append(j === 0 ? el("th", {scope:"row"}, item) : el("td", {}, item)));
    tbody.append(tr);
  }
  return wrap;
}
function personalStats() {
  $("personal-table").replaceChildren(statsTable(statsHeader, tally(localEntries()), true),
    el("p", {class:"quiet"}, "A/B/C 是每题的匿名组，不代表固定方案路线；衣橱只有 A/B。组选择、平局和难判均计票，未投不计。"));
}
function personalCsv() {
  const entries = localEntries();
  csv([["评测ID", "评审ID", "姓名", "性别", "数据集", ...statsHeader],
    ...["全部", "V8", "衣橱"].flatMap(dataset => tally(entries.filter(r => dataset === "全部" || r.dataset === dataset))
      .map(row => [review.id, profile.id, profile.name, profile.gender, dataset, ...row]))], "个人统计");
}
function filteredStats() {
  const dataset = $("stats-dataset").value, gender = $("stats-gender").value;
  return lastStats.rows.filter(row => (!dataset || row.dataset === dataset) && (!gender || row.gender === gender));
}
function teamHeader() {
  if ($("stats-mode").value === "blind") return statsHeader;
  const names = Object.values(lastStats.route_names || {});
  return ["维度", ...names, "无明显差别", "难判", "已投票数", ...names.map(name => `${name}胜率`)];
}
function teamTally(entries) {
  if ($("stats-mode").value === "blind") return tally(entries);
  const routes = Object.keys(lastStats.route_names || {});
  return metrics.map(([key, label]) => {
    const rows = entries.filter(row => row.metric === key);
    const wins = routes.map(route => rows.filter(row => row.route_id === route).reduce((n, row) => n + row.count, 0));
    const other = ["tie", "unsure"].map(choice => rows.filter(row => row.choice === choice).reduce((n, row) => n + row.count, 0));
    const decisive = wins.reduce((a, b) => a + b, 0);
    return [label, ...wins, ...other, decisive + other.reduce((a, b) => a + b, 0),
      ...wins.map(n => decisive ? `${(100 * n / decisive).toFixed(1)}%` : "—")];
  });
}
function caseMapping(c) {
  const item = lastStats.mapping?.[c.id];
  const names = lastStats.route_names || {};
  return [item?.request_id || "", ...["A", "B", "C"].map(choice =>
    item?.options?.[choice] ? names[item.options[choice]] || "未提供" : "—")];
}
function renderTeam() {
  if (!lastStats) return;
  const entries = filteredStats();
  const genderText = lastStats.reviewers.map(r => `${r.gender} ${r.count} 人`).join(" · ") || "暂无";
  $("stats-status").textContent = `已登记评审者：${genderText}。每位评审每题每项计一票，未投不计；版本胜率以明确选择版本的票为分母，平局和难判分别列出。V8 比较三路、衣橱比较两路，横向比较请按数据集筛选。`;
  $("team-table").replaceChildren(statsTable(teamHeader(), teamTally(entries), true));
  const dataset = $("stats-dataset").value;
  $("team-cases").replaceChildren(statsTable(["盲评编号", "数据集", "A 对应版本", "B 对应版本", "C 对应版本", ...teamHeader()],
    cases.filter(c => !dataset || c.dataset === dataset).flatMap(c =>
      teamTally(entries.filter(r => r.case_id === c.id)).map(row => [c.id, c.dataset, ...caseMapping(c).slice(1), ...row]))));
  $("team-csv").disabled = false;
}
async function loadTeam() {
  if (!admin || $("refresh-stats").disabled) return;
  $("refresh-stats").disabled = true; $("stats-status").textContent = "正在读取统计…";
  try {
    const result = await api("/stats");
    if (result.dataset_id !== review.id) throw Error("题目版本已更新，请刷新页面后查看统计");
    if (Object.keys(result.route_names || {}).length !== 3 ||
        cases.some(c => c.groups.some((_, j) => !result.route_names[result.mapping?.[c.id]?.options?.["ABC"[j]]]))) {
      throw Error("本批题目的真实版本映射不完整，暂不能汇总");
    }
    lastStats = result; renderTeam();
  }
  catch (err) { $("stats-status").textContent = err.message; }
  finally { $("refresh-stats").disabled = false; }
}
function teamCsv() {
  const entries = filteredStats();
  const gender = $("stats-gender").value || "全部", dataset = $("stats-dataset").value;
  const mode = $("stats-mode").value === "blind" ? "匿名 A/B/C" : "真实版本";
  csv([["评测ID","盲评编号","原请求ID","数据集","性别筛选","统计口径","A对应版本","B对应版本","C对应版本",...teamHeader()],
    ...teamTally(entries).map(row => [review.id,"汇总","",dataset || "全部",gender,mode,"","","",...row]),
    ...cases.filter(c => !dataset || c.dataset === dataset).flatMap(c =>
      teamTally(entries.filter(row => row.case_id === c.id)).map(row => {
        const [requestId, a, b, third] = caseMapping(c);
        return [review.id,c.id,requestId,c.dataset,gender,mode,a,b,third,...row];
      }))], "团队统计");
}
function showProfile(editing = false) {
  $("profile-form").hidden = !ready || Boolean(profile && !editing);
  $("edit-profile").hidden = !profile || editing;
  $("review-content").hidden = !profile;
  $("footer").hidden = !profile;
  $("team-results").hidden = !admin;
  $("profile-description").textContent = profile
    ? `${profile.name} · ${profile.gender}。${internal ? "投票按组织账号保存。" : "评完请下载逐题 CSV 发给组织者。"}`
      : internal ? "请填写姓名和性别，组织账号只用于保存和恢复本批题目的投票。"
      : "请填写姓名和性别。填写内容和投票仅保存在当前浏览器，评完请导出 CSV。";
}
async function init() {
  if (internal) {
    try {
      const remote = await api("/session");
      if (remote.dataset_id !== review.id) throw Error("题目版本已更新，请刷新页面后再评审");
      profile = remote.profile; admin = remote.admin; loadVotes(remote.votes);
    } catch (err) {
      $("profile-description").textContent = err.message;
      const retry = el("button", {class:"action", type:"button"}, "重新读取");
      retry.onclick = () => { retry.remove(); void init(); };
      $("profile").append(retry);
      return;
    }
  } else {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
      const ix = cases.findIndex(c => c.id === saved.current);
      if (ix >= 0) i = ix;
      loadVotes(saved.votes);
      if (saved.profile?.id && saved.profile.name && genders.includes(saved.profile.gender)) profile = saved.profile;
    } catch { saveError = "浏览器无法读取之前的进度"; }
  }
  ready = true; showProfile();
  if (profile) render();
}

for (const [j] of cases.entries()) $("jump").append(el("option", {value:j}));
$("profile-form").onsubmit = async event => {
  event.preventDefault();
  const name = $("reviewer-name").value.trim(), gender = $("reviewer-gender").value;
  $("profile-error").textContent = "";
  if (!name || !genders.includes(gender)) {
    $("profile-error").textContent = "请填写姓名并选择性别。"; return;
  }
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  try {
    profile = internal ? (await api("/profile", {name, gender})).profile
      : {id:profile?.id || crypto.randomUUID(), name, gender};
    if (!internal) saveLocal();
    showProfile(); render();
  } catch (err) { $("profile-error").textContent = err.message; }
  finally { button.disabled = false; }
};
$("edit-profile").onclick = () => {
  $("reviewer-name").value = profile.name; $("reviewer-gender").value = profile.gender;
  $("profile-error").textContent = ""; showProfile(true); $("reviewer-name").focus();
};
$("notes").oninput = () => change(cases[i].id, "notes", $("notes").value);
$("notes").onblur = () => { if (internal) { clearTimeout(timer); void drain(); } };
$("jump").onchange = () => move(Number($("jump").value));
$("prev").onclick = () => move(i-1); $("next").onclick = () => move(i+1);
$("unreviewed").onclick = () => {
  for (let d=1; d<=cases.length; d++) { const j=(i+d)%cases.length; if (!complete(cases[j].id)) { move(j); break; } }
};
$("close").onclick = () => $("zoom").close();
$("zoom").onclick = event => { if (event.target === $("zoom")) $("zoom").close(); };
$("export").onclick = detailedCsv;
$("summary-export").onclick = personalCsv;
$("personal-results").ontoggle = () => { if ($("personal-results").open) personalStats(); };
$("team-results").ontoggle = () => { if ($("team-results").open) void loadTeam(); };
$("refresh-stats").onclick = loadTeam;
$("stats-dataset").onchange = $("stats-gender").onchange = renderTeam;
$("stats-mode").onchange = renderTeam;
$("team-csv").onclick = teamCsv;
$("retry").onclick = drain;
if (internal) {
  window.addEventListener("online", () => void drain());
  window.addEventListener("beforeunload", event => { if (pending.size) { event.preventDefault(); event.returnValue = ""; } });
}
document.addEventListener("keydown", event => {
  if (!profile || $("zoom").open || event.ctrlKey || event.altKey || event.metaKey ||
      event.target.closest?.("input,textarea,select,[contenteditable]")) return;
  if (event.key === "ArrowLeft") { event.preventDefault(); move(i-1); }
  if (event.key === "ArrowRight") { event.preventDefault(); move(i+1); }
});
void init();
