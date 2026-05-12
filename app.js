const payload = window.ANIM_VIEWER_PAYLOAD || { units: [], exports: {}, summary: {} };
const baseUnits = payload.units || [];
const packagedExports = payload.exports || {};
const clipOrder = ["idle", "walk", "attack", "attack2", "death", "corpse"];

let runtimeExports = {};
let rawInventory = [];
let runtimeUrls = new Set();
let selected = baseUnits[0]?.unitType || "";
let selectedClip = "idle";
let selectedDir = "0";
let selectedFrame = 0;
let playing = false;
let timer = null;
let onlyWithFrames = false;
let activeView = "audit";

const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&#39;",
}[c]));

function exportsByGroup() {
  return { ...packagedExports, ...runtimeExports };
}

function groupKey(unit) {
  return String(unit.generatedGroup || unit.activeGroup || unit.unitType || "").toUpperCase();
}

function exportedGroup(unit) {
  return exportsByGroup()[groupKey(unit)];
}

function slotForClip(clip) {
  return ({ walk: 0, attack: 1, attack2: 2, idle: 3, death: 4, corpse: 5 })[clip] ?? "";
}

function frameStatsForClip(exportClip) {
  const dirs = Object.keys(exportClip?.directions || {});
  const frameCount = dirs.length
    ? Math.max(...dirs.map(dir => (exportClip.directions[dir] || []).length))
    : 0;
  return { dirs, frameCount };
}

function syntheticUnitForGroup(group, exportGroup) {
  const generatedClips = {};
  const rows = Object.entries(exportGroup.clips || {}).map(([clip, exportClip]) => {
    const stats = frameStatsForClip(exportClip);
    generatedClips[clip] = {
      slotIndex: slotForClip(clip),
      frameCount: stats.frameCount,
      directionCount: stats.dirs.length,
      status: "LOADED_RAW",
    };
    return {
      unit_type: group,
      sprite: `${group}.TGR`,
      generated_group: group,
      active_group: group,
      clip,
      generated_slot: slotForClip(clip),
      generated_frames: stats.frameCount,
      generated_dirs: stats.dirs.length,
      generated_status: "LOADED_RAW",
      active_slot: "",
      active_frames: "",
      active_dirs: "",
      active_status: "",
      attack_time: "",
      damage_point: "",
      issue: "OK",
      severity: "OK",
      suggestion: "",
    };
  });
  return {
    unitType: group,
    sprite: `${group}.TGR`,
    generatedGroup: group,
    activeGroup: group,
    status: "LOADED_RAW",
    activeStatus: "LOADED_RAW",
    rows,
    generatedClips,
    activeClips: {},
    issues: [],
    severities: ["OK"],
    synthetic: true,
  };
}

function unitsForDisplay() {
  const groups = new Set(baseUnits.map(unit => groupKey(unit)));
  const unitIds = new Set(baseUnits.map(unit => unit.unitType));
  const synthetic = Object.entries(runtimeExports)
    .filter(([group]) => !groups.has(group) && !unitIds.has(group))
    .map(([group, exportGroup]) => syntheticUnitForGroup(group, exportGroup));
  return baseUnits.concat(synthetic);
}

function releaseRuntimeUrls() {
  for (const url of runtimeUrls) URL.revokeObjectURL(url);
  runtimeUrls = new Set();
}

function setRuntimeExports(nextExports, inventory) {
  releaseRuntimeUrls();
  runtimeExports = nextExports || {};
  rawInventory = inventory || [];
  selectedFrame = 0;
  populateIssues();
  renderSummary();
  render();
  stateRenderUnits();
}

function resolveFrameSrc(src) {
  const value = String(src || "");
  if (/^(blob:|data:|https?:|file:)/i.test(value)) return value;
  if (value.startsWith("assets/exported_png/")) {
    return `../export/anim/${value.slice("assets/exported_png/".length)}`;
  }
  return value;
}

function issueSet(unit) {
  return new Set((unit.rows || [])
    .flatMap(row => String(row.issue || "").split("|"))
    .filter(issue => issue && issue !== "OK"));
}

function hasSeverity(unit, severity) {
  return !severity || (unit.rows || []).some(row => row.severity === severity);
}

function hasIssue(unit, issue) {
  return !issue || issueSet(unit).has(issue);
}

function hasClip(unit, clip) {
  return !clip || (unit.rows || []).some(row => row.clip === clip);
}

function filteredUnits() {
  const q = $("search").value.trim().toLowerCase();
  return unitsForDisplay().filter(unit => {
    const text = [
      unit.unitType,
      unit.sprite,
      unit.generatedGroup,
      unit.activeGroup,
      (unit.issues || []).join(" "),
    ].join(" ").toLowerCase();
    return (!q || text.includes(q))
      && hasSeverity(unit, $("severity").value)
      && hasIssue(unit, $("issue").value)
      && hasClip(unit, $("clipFilter").value)
      && (!onlyWithFrames || exportedGroup(unit));
  });
}

function renderSummary() {
  const summary = payload.summary || {};
  const metrics = [
    ["Units", summary.units_scanned ?? baseUnits.length],
    ["Sprite match", summary.sprite_matches],
    ["Active missing", summary.active_missing_units],
    ["Direct corpse", summary.direct_corpse_units],
    ["Event TODO", summary.event_frame_missing_units],
    ["Active drift", summary.active_generated_mismatches],
    ["Frame groups", Object.keys(exportsByGroup()).length],
    ["Raw files", rawInventory.length],
  ];
  $("summary").innerHTML = metrics
    .map(([label, value]) => `<div class="metric"><b>${esc(value ?? 0)}</b><span>${esc(label)}</span></div>`)
    .join("");
}

function populateIssues() {
  const all = new Set();
  unitsForDisplay().forEach(unit => (unit.issues || []).forEach(issue => all.add(issue)));
  $("issue").innerHTML = `<option value="">All issues</option>`
    + [...all].sort().map(issue => `<option value="${esc(issue)}">${esc(issue)}</option>`).join("");
}

function renderList() {
  const list = filteredUnits();
  if (list.length && !list.some(unit => unit.unitType === selected)) selected = list[0].unitType;
  $("unitList").innerHTML = list.map(unit => {
    const badges = (unit.severities || []).map(sev => `<span class="badge ${esc(sev)}">${esc(sev)}</span>`).join("");
    const frameBadge = exportedGroup(unit) ? `<span class="badge OK">frames</span>` : `<span class="badge WARN">no frames</span>`;
    const loaded = unit.synthetic ? `<span class="badge INFO">loaded</span>` : "";
    return `<button class="unit-item ${unit.unitType === selected ? "active" : ""}" data-unit="${esc(unit.unitType)}">
      <span class="name">${esc(unit.unitType)}</span>
      <span class="meta">${esc(unit.sprite)} -> ${esc(unit.generatedGroup)}</span>
      <span class="badges">${badges}${frameBadge}${loaded}</span>
    </button>`;
  }).join("") || `<div class="empty">No units match the filters.</div>`;
  document.querySelectorAll(".unit-item").forEach(btn => btn.addEventListener("click", () => {
    selected = btn.dataset.unit;
    selectedFrame = 0;
    render();
  }));
}

function currentUnit() {
  return unitsForDisplay().find(unit => unit.unitType === selected) || filteredUnits()[0] || unitsForDisplay()[0];
}

function clipMeta(unit, clip) {
  return {
    generated: unit.generatedClips?.[clip] || null,
    active: unit.activeClips?.[clip] || null,
    row: (unit.rows || []).find(row => row.clip === clip) || null,
  };
}

function renderClipTable(unit) {
  const rows = clipOrder.map(clip => {
    const meta = clipMeta(unit, clip);
    const gen = meta.generated || {};
    const act = meta.active || {};
    const issue = meta.row?.issue || (clip === "attack2" ? "NO_MAPPING" : "");
    const severity = meta.row?.severity || "";
    return `<tr>
      <td>${esc(clip)}</td>
      <td>${esc(gen.slotIndex ?? "")}/${esc(gen.frameCount ?? "")}/${esc(gen.directionCount ?? "")}</td>
      <td>${esc(act.slotIndex ?? "")}/${esc(act.frameCount ?? "")}/${esc(act.directionCount ?? "")}</td>
      <td><span class="badge ${esc(severity)}">${esc(issue || "OK")}</span></td>
    </tr>`;
  }).join("");
  return `<div class="clip-table"><table>
    <thead><tr><th>Clip</th><th>Generated slot/frame/dir</th><th>Active slot/frame/dir</th><th>Issue</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function availableDirs(exportClip) {
  return exportClip ? Object.keys(exportClip.directions || {}).sort((a, b) => Number(a) - Number(b)) : [];
}

function frameList(unit) {
  const group = exportedGroup(unit);
  const exportClip = group?.clips?.[selectedClip];
  if (!exportClip) return [];
  const dirs = availableDirs(exportClip);
  if (!dirs.includes(selectedDir)) selectedDir = dirs[0] || "0";
  return (exportClip.directions[selectedDir] || []).map(resolveFrameSrc);
}

function renderFrames(unit) {
  const group = exportedGroup(unit);
  const exportClip = group?.clips?.[selectedClip];
  const dirs = availableDirs(exportClip);
  const frames = frameList(unit);
  if (selectedFrame >= frames.length) selectedFrame = 0;
  const main = frames[selectedFrame];
  const clipButtons = clipOrder
    .map(clip => `<button class="${selectedClip === clip ? "active" : ""}" data-clip="${clip}">${clip}</button>`)
    .join("");
  const dirOptions = dirs
    .map(dir => `<option value="${esc(dir)}" ${dir === selectedDir ? "selected" : ""}>dir ${esc(dir)}</option>`)
    .join("");
  const thumbs = frames
    .map((src, idx) => `<button class="thumb ${idx === selectedFrame ? "active" : ""}" data-frame="${idx}"><img src="${esc(src)}" alt="f${idx}"></button>`)
    .join("");
  const missing = !group
    ? `No frame group for ${unit.generatedGroup}. Load a matching TGR/TGW file or PNG export folder.`
    : !exportClip
      ? `No clip folder for ${selectedClip} in ${unit.generatedGroup}.`
      : "";
  return `<div class="frames">
    <div class="clip-controls">
      ${clipButtons}
      <select id="dirSelect">${dirOptions}</select>
      <button id="playBtn" type="button">${playing ? "Pause" : "Play"}</button>
      <label>Zoom <input id="zoom" type="range" min="1" max="5" value="${document.documentElement.style.getPropertyValue("--zoom") || 3}"></label>
    </div>
    ${missing ? `<div class="empty">${esc(missing)}</div>` : `<div class="stage"><img src="${esc(main)}" alt="${esc(unit.unitType)} ${esc(selectedClip)}"></div><div class="subtitle">${esc(unit.generatedGroup)} / ${esc(exportClip.folder)} / dir ${esc(selectedDir)} / frame ${selectedFrame + 1} of ${frames.length}</div><div class="filmstrip">${thumbs}</div>`}
  </div>`;
}

function renderIssues(unit) {
  const rows = (unit.rows || []).filter(row => row.issue && row.issue !== "OK");
  const inventory = rawInventory.length
    ? `<div class="asset-note"><b>Raw asset inventory loaded:</b><div class="subtitle">${esc(rawInventory.slice(0, 10).join(", "))}${rawInventory.length > 10 ? " ..." : ""}</div></div>`
    : `<div class="asset-note"><b>Raw TGR/TGW:</b><div class="subtitle">Use Load TGR/TGW/TGX to decode retail assets directly in this page.</div></div>`;
  return `<div class="issues">${inventory}${rows.map(row => `<div class="issue-card">
    <div><span class="badge ${esc(row.severity)}">${esc(row.severity)}</span> <b>${esc(row.clip)}</b></div>
    <div>${esc(row.issue)}</div>
    <div class="subtitle">${esc(row.suggestion)}</div>
  </div>`).join("") || `<div class="empty">No issues for this unit.</div>`}</div>`;
}

function renderDetail() {
  const unit = currentUnit();
  if (!unit) {
    $("detail").innerHTML = `<div class="empty">No unit data.</div>`;
    return;
  }
  $("detail").innerHTML = `<div class="title-row">
    <div><h2>${esc(unit.unitType)}</h2><div class="subtitle">${esc(unit.sprite)} -> ${esc(unit.generatedGroup)} | generated ${esc(unit.status || "n/a")} | active ${esc(unit.activeStatus || "missing")}</div></div>
    <div class="badges">${(unit.severities || []).map(sev => `<span class="badge ${esc(sev)}">${esc(sev)}</span>`).join("")}</div>
  </div>
  <div class="grid">
    <div>${renderFrames(unit)}${renderClipTable(unit)}</div>
    <div>${renderIssues(unit)}</div>
  </div>`;
  document.querySelectorAll("[data-clip]").forEach(btn => btn.addEventListener("click", () => {
    selectedClip = btn.dataset.clip;
    selectedFrame = 0;
    renderDetail();
  }));
  const dir = $("dirSelect");
  if (dir) dir.addEventListener("change", () => {
    selectedDir = dir.value;
    selectedFrame = 0;
    renderDetail();
  });
  document.querySelectorAll("[data-frame]").forEach(btn => btn.addEventListener("click", () => {
    selectedFrame = Number(btn.dataset.frame || 0);
    renderDetail();
  }));
  const play = $("playBtn");
  if (play) play.addEventListener("click", togglePlay);
  const zoom = $("zoom");
  if (zoom) zoom.addEventListener("input", () => document.documentElement.style.setProperty("--zoom", zoom.value));
}

function setAuditPlaying(nextPlaying) {
  playing = nextPlaying;
  if (timer) clearInterval(timer);
  timer = null;
  if (playing) {
    timer = setInterval(() => {
      const frames = frameList(currentUnit());
      if (!frames.length) return;
      selectedFrame = (selectedFrame + 1) % frames.length;
      renderDetail();
    }, 110);
  }
  renderDetail();
}

function togglePlay() {
  setAuditPlaying(!playing);
}

function clipFromFolder(folder) {
  const tag = String(folder).split("_").slice(1).join("_").toLowerCase();
  if (tag === "walk") return "walk";
  if (tag === "attacka") return "attack";
  if (tag === "attackb" || tag === "alt") return "attack2";
  if (tag === "idle") return "idle";
  if (tag === "death") return "death";
  if (tag === "corpse") return "corpse";
  return tag || "unknown";
}

function loadPngFolder(files) {
  releaseRuntimeUrls();
  const next = {};
  Array.from(files).forEach(file => {
    const relative = file.webkitRelativePath || file.name;
    if (!relative.toLowerCase().endsWith(".png")) return;
    const parts = relative.split(/[\\/]/).filter(Boolean);
    const animIndex = parts.findIndex(part => /^anim\d+_/i.test(part));
    if (animIndex <= 0) return;
    const group = parts[animIndex - 1].toUpperCase();
    const folder = parts[animIndex];
    const match = file.name.match(/_dir(\d+)_f(\d+)\.png$/i);
    if (!match) return;
    const clip = clipFromFolder(folder);
    const dir = match[1];
    const url = URL.createObjectURL(file);
    runtimeUrls.add(url);
    next[group] ||= { clips: {}, rawCount: 0, source: "png-folder" };
    next[group].clips[clip] ||= { folder, directions: {}, frameCountByDir: {} };
    next[group].clips[clip].directions[dir] ||= [];
    next[group].clips[clip].directions[dir].push(url);
    next[group].clips[clip].frameCountByDir[dir] = next[group].clips[clip].directions[dir].length;
  });
  Object.values(next).forEach(group => {
    Object.values(group.clips).forEach(clip => {
      Object.keys(clip.directions).forEach(dir => clip.directions[dir].sort());
    });
  });
  runtimeExports = next;
  rawInventory = Object.keys(next).sort().map(group => `${group} (PNG)`);
  selectedFrame = 0;
  renderSummary();
  render();
  stateRenderUnits();
  setAssetStatus(`Loaded ${Object.keys(next).length} PNG frame groups.`, "ok");
}

function render() {
  renderList();
  renderDetail();
}

function setAssetStatus(message, tone = "") {
  const el = $("assetStatus");
  if (!el) return;
  el.textContent = message || "";
  el.className = `asset-status ${tone}`.trim();
}

function setView(view) {
  activeView = view;
  $("auditView").hidden = view !== "audit";
  $("stateMapView").hidden = view !== "state";
  document.querySelectorAll("[data-view]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });
  if (view === "state") {
    stateRenderUnits();
    requestAnimationFrame(stateCenterOnSelected);
  }
}

// Browser-side TGR/TGW decoder. It mirrors the local tgr_exporter pipeline:
// parse TGAR FORM chunks, decode FRAM RLE into RGBA canvases, then organize
// frames by the verified unit animation slot order.
function readLe16(u8, off) {
  return (u8[off] | (u8[off + 1] << 8)) >>> 0;
}

function readI16(u8, off) {
  const v = readLe16(u8, off);
  return v & 0x8000 ? v - 0x10000 : v;
}

function readLe32(u8, off) {
  return (u8[off] | (u8[off + 1] << 8) | (u8[off + 2] << 16) | (u8[off + 3] << 24)) >>> 0;
}

function readBe32(u8, off) {
  return (((u8[off] << 24) >>> 0) | (u8[off + 1] << 16) | (u8[off + 2] << 8) | u8[off + 3]) >>> 0;
}

function asciiAt(u8, off, len) {
  let out = "";
  for (let i = 0; i < len && off + i < u8.length; i++) {
    const c = u8[off + i];
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function stemFromPath(path) {
  return String(path || "SPRITE")
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]*$/, "")
    .toUpperCase();
}

function rgbaWord565(pixel, opaque) {
  if (!opaque && pixel === 0) return 0;
  const r = Math.round(((pixel >> 11) & 0x1F) * 255 / 31);
  const g = Math.round(((pixel >> 5) & 0x3F) * 255 / 63);
  const b = Math.round((pixel & 0x1F) * 255 / 31);
  return ((r << 24) | (g << 16) | (b << 8) | 0xFF) >>> 0;
}

function writeWord(rgba, index, word) {
  const p = index * 4;
  rgba[p] = (word >>> 24) & 0xFF;
  rgba[p + 1] = (word >>> 16) & 0xFF;
  rgba[p + 2] = (word >>> 8) & 0xFF;
  rgba[p + 3] = word & 0xFF;
}

function playerWord(shade, alpha = 0xFF) {
  return ((0 << 24) | ((shade & 0xFF) << 16) | (0 << 8) | (alpha & 0xFF)) >>> 0;
}

function parseHedr(u8, start, size, sprite) {
  if (size < 40) throw new Error("HEDR chunk too small");
  sprite.version = readLe32(u8, start);
  sprite.frameCount = readLe16(u8, start + 4);
  sprite.bitDepth = u8[start + 6];
  sprite.fileType = u8[start + 7];
  sprite.sizeX = readLe16(u8, start + 12);
  sprite.sizeY = readLe16(u8, start + 14);
  sprite.hotspotX = readLe16(u8, start + 16);
  sprite.hotspotY = readLe16(u8, start + 18);
  sprite.bbMinX = readLe16(u8, start + 20);
  sprite.bbMinY = readLe16(u8, start + 22);
  sprite.bbMaxX = readLe16(u8, start + 24);
  sprite.bbMaxY = readLe16(u8, start + 26);

  let offset = 40;
  sprite.frameSizes = [];
  for (let i = 0; i < sprite.frameCount; i++) {
    if (offset + 12 > size) break;
    sprite.frameSizes.push({
      ulx: readI16(u8, start + offset),
      uly: readI16(u8, start + offset + 2),
      lrx: readI16(u8, start + offset + 4),
      lry: readI16(u8, start + offset + 6),
      dataOffset: readLe32(u8, start + offset + 8),
    });
    offset += 12;
  }

  sprite.animations = [];
  if (offset + 2 > size) return;
  const animCount = readLe16(u8, start + offset);
  if (!animCount || animCount > 64) return;

  let parsedManifest = false;
  if (offset + 4 + animCount * 6 <= size) {
    const flags = readLe16(u8, start + offset + 2);
    if (flags <= 1) {
      let p = start + offset + 4;
      let animStart = 0;
      const manifest = [];
      let sane = true;
      for (let i = 0; i < animCount; i++) {
        const framesPerDir = readLe16(u8, p);
        let numDirs = readLe16(u8, p + 2);
        const endFrame = readLe16(u8, p + 4);
        if (numDirs === 0) numDirs = 8;
        if (endFrame < animStart) sane = false;
        if (framesPerDir > 0 && framesPerDir * numDirs !== endFrame - animStart) sane = false;
        manifest.push({ startFrame: animStart, framesPerDir, numDirs });
        animStart = endFrame;
        p += 6;
      }
      if (sane) {
        sprite.animations = manifest;
        parsedManifest = true;
      }
    }
  }

  if (!parsedManifest) {
    offset += 2;
    for (let i = 0; i < animCount && offset + 6 <= size; i++) {
      let numDirs = readLe16(u8, start + offset + 4);
      if (numDirs === 0) numDirs = 8;
      sprite.animations.push({
        startFrame: readLe16(u8, start + offset),
        framesPerDir: readLe16(u8, start + offset + 2),
        numDirs,
      });
      offset += 6;
    }
  }
}

function parsePalt(u8, start, size, sprite) {
  if (size < 2) return;
  const palSize = readLe16(u8, start);
  if (2 + palSize * 2 > size) return;
  sprite.palette = [];
  for (let i = 0; i < palSize; i++) {
    sprite.palette.push(readLe16(u8, start + 2 + i * 2));
  }
}

function readRleLength(u8, size, ref) {
  if (ref.pos >= size) return 0;
  const first = u8[ref.base + ref.pos++];
  if (first & 0x80) {
    if (ref.pos >= size) return 0;
    const second = u8[ref.base + ref.pos++];
    return (((first & 0x7F) << 8) | second) >>> 0;
  }
  return first;
}

function parseTerrainFram(u8, start, size) {
  const width = 62;
  const height = 32;
  const rgba = new Uint8ClampedArray(width * height * 4);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const rowW = y < height / 2 ? (2 + 4 * y) : (2 + 4 * (height - 1 - y));
    const xStart = Math.floor((width - rowW) / 2);
    for (let x = 0; x < rowW; x++) {
      if (pos * 2 + 2 > size) return { width, height, rgba };
      writeWord(rgba, y * width + xStart + x, rgbaWord565(readLe16(u8, start + pos * 2), true));
      pos++;
      if (pos >= 1024) break;
    }
    if (pos >= 1024) break;
  }
  return { width, height, rgba };
}

function parseAlphaMaskFram(u8, start, size) {
  const width = 62;
  const height = 32;
  const rgba = new Uint8ClampedArray(width * height * 4);
  let nibbleIdx = 0;
  const getNibble = idx => {
    const byteIdx = Math.floor(idx / 2);
    if (byteIdx >= size) return 0;
    const b = u8[start + byteIdx];
    return idx & 1 ? ((b >> 4) & 0xF) : (b & 0xF);
  };
  for (let y = 0; y < height; y++) {
    const rowW = y < height / 2 ? (2 + 4 * y) : (2 + 4 * (height - 1 - y));
    const xStart = Math.floor((width - rowW) / 2);
    for (let x = 0; x < rowW; x++) {
      const alpha = getNibble(nibbleIdx++) * 17;
      writeWord(rgba, y * width + xStart + x, ((0xFF << 24) | (0xFF << 16) | (0xFF << 8) | alpha) >>> 0);
      if (nibbleIdx >= 1024) break;
    }
    if (nibbleIdx >= 1024) break;
  }
  return { width, height, rgba };
}

function parseSpriteFram(u8, start, size, frameW, frameH, bitDepth, palette, version) {
  const width = frameW;
  const height = frameH;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const lenInc = version === 2 ? 1 : 0;
  const ref = { base: start, pos: 0 };

  function readPixelWord() {
    if (bitDepth === 8) {
      if (ref.pos >= size) return 0;
      const idx = u8[start + ref.pos++];
      return idx < palette.length ? rgbaWord565(palette[idx], false) : 0;
    }
    if (ref.pos + 2 > size) return 0;
    const word = rgbaWord565(readLe16(u8, start + ref.pos), false);
    ref.pos += 2;
    return word;
  }

  function putPixel(y, x, word) {
    if (x >= 0 && x < width && y >= 0 && y < height) writeWord(rgba, y * width + x, word);
    return x + 1;
  }

  for (let y = 0; y < height && ref.pos < size; y++) {
    const lineStart = ref.pos;
    const totalLen = readRleLength(u8, size, ref);
    if (totalLen === 0) continue;
    const transpPixels = readRleLength(u8, size, ref);
    readRleLength(u8, size, ref);
    const lineEnd = Math.min(lineStart + totalLen, size);
    let x = transpPixels;

    while (ref.pos < lineEnd && x < width) {
      const runByte = u8[start + ref.pos++];
      if (runByte === 0xFD) {
        if (ref.pos < size) ref.pos++;
        x = putPixel(y, x, rgbaWord565(0xF81F, true));
        continue;
      }
      if (runByte >= 0xF8) {
        if (ref.pos < size) ref.pos++;
        continue;
      }

      const flag = (runByte >> 5) & 0x07;
      const count = runByte & 0x1F;
      if (flag === 0) {
        x += count + lenInc;
      } else if (flag === 1) {
        const n = count + lenInc;
        if (n > 0) {
          const word = readPixelWord();
          for (let i = 0; i < n; i++) x = putPixel(y, x, word);
        }
      } else if (flag === 2) {
        const n = count + lenInc;
        for (let i = 0; i < n; i++) x = putPixel(y, x, readPixelWord());
      } else if (flag === 3) {
        if (count > 23) {
          x = putPixel(y, x, 0x00000080);
        } else {
          if (ref.pos < lineEnd) ref.pos++;
          const word = readPixelWord();
          const n = count + lenInc;
          for (let i = 0; i < n; i++) x = putPixel(y, x, word);
        }
      } else if (flag === 4) {
        x = putPixel(y, x, readPixelWord());
      } else if (flag === 5) {
        const n = count + lenInc;
        for (let i = 0; i < n; i++) x = putPixel(y, x, 0x00000080);
      } else if (flag === 6) {
        x = putPixel(y, x, playerWord(Math.min(count, 31)));
      } else if (flag === 7) {
        if (count >= 28) {
          if (ref.pos < lineEnd) {
            const packed = u8[start + ref.pos++];
            const shade = ((packed >> 5) << 1) | 1;
            const alpha = Math.round((packed & 0x1F) * 255 / 31);
            x = putPixel(y, x, playerWord(shade, alpha));
          }
        } else {
          const pxCount = count + lenInc;
          const pxBytes = Math.floor((pxCount + 1) / 2);
          const nibbleStart = ref.pos;
          for (let i = 0; i < pxCount; i++) {
            const byteIdx = Math.floor(i / 2);
            let nibble = 0;
            if (nibbleStart + byteIdx < lineEnd) {
              const b = u8[start + nibbleStart + byteIdx];
              nibble = i % 2 === 0 ? ((b >> 4) & 0x0F) : (b & 0x0F);
            }
            x = putPixel(y, x, playerWord((nibble << 1) | 1));
          }
          ref.pos += pxBytes;
        }
      }
    }
    ref.pos = Math.min(lineStart + totalLen, size);
  }
  return { width, height, rgba };
}

function parseTgrBytes(u8, fileName) {
  if (u8.length < 12 || asciiAt(u8, 0, 4) !== "FORM" || asciiAt(u8, 8, 4) !== "TGAR") {
    throw new Error("not a TGAR FORM file");
  }
  const sprite = {
    name: stemFromPath(fileName),
    version: 0,
    frameCount: 0,
    bitDepth: 16,
    fileType: 0,
    frameSizes: [],
    frames: [],
    palette: [],
    animations: [],
  };

  let pos = 12;
  let hedrParsed = false;
  while (pos + 8 <= u8.length) {
    const tag = asciiAt(u8, pos, 4);
    const chunkSize = readBe32(u8, pos + 4);
    const dataStart = pos + 8;
    if (dataStart + chunkSize > u8.length) break;

    if (tag === "HEDR") {
      parseHedr(u8, dataStart, chunkSize, sprite);
      hedrParsed = true;
      sprite.frames = new Array(sprite.frameCount).fill(null);
    } else if (tag === "PALT" && hedrParsed) {
      parsePalt(u8, dataStart, chunkSize, sprite);
    } else if (tag === "FRAM" && hedrParsed) {
      const frameIdxFromOffset = sprite.frameSizes.findIndex(fs => fs.dataOffset === dataStart);
      let frameIdx = frameIdxFromOffset;
      if (frameIdx < 0) frameIdx = sprite.frames.findIndex(frame => !frame);
      if (frameIdx >= 0 && frameIdx < sprite.frames.length) {
        if (sprite.fileType === 2) {
          sprite.frames[frameIdx] = parseTerrainFram(u8, dataStart, chunkSize);
        } else if (sprite.fileType === 3) {
          sprite.frames[frameIdx] = parseAlphaMaskFram(u8, dataStart, chunkSize);
        } else {
          const fs = sprite.frameSizes[frameIdx] || {};
          let frameW = 1 + Number(fs.lrx || 0) - Number(fs.ulx || 0);
          let frameH = 1 + Number(fs.lry || 0) - Number(fs.uly || 0);
          if (sprite.frameCount === 1 && sprite.sizeX > 0 && sprite.sizeY > 0) {
            frameW = sprite.sizeX;
            frameH = sprite.sizeY;
          }
          if (frameW > 0 && frameH > 0) {
            sprite.frames[frameIdx] = parseSpriteFram(
              u8,
              dataStart,
              chunkSize,
              frameW,
              frameH,
              sprite.bitDepth,
              sprite.palette,
              sprite.version,
            );
          }
        }
      }
    }
    pos = dataStart + chunkSize;
    if (pos % 2 !== 0) pos++;
  }

  if (!sprite.frames.some(Boolean)) throw new Error("no FRAM data decoded");
  return sprite;
}

function slotTag(index) {
  return ["Walk", "AttackA", "AttackB", "Idle", "Death", "Corpse"][index] || "Seq";
}

function frameToUrl(frame) {
  return new Promise(resolve => {
    const canvas = document.createElement("canvas");
    canvas.width = frame.width;
    canvas.height = frame.height;
    const ctx = canvas.getContext("2d");
    ctx.putImageData(new ImageData(frame.rgba, frame.width, frame.height), 0, 0);
    canvas.toBlob(blob => {
      if (!blob) {
        resolve(canvas.toDataURL("image/png"));
        return;
      }
      const url = URL.createObjectURL(blob);
      runtimeUrls.add(url);
      resolve(url);
    }, "image/png");
  });
}

async function spriteToExportGroup(sprite) {
  const group = { clips: {}, rawCount: sprite.frames.filter(Boolean).length, source: "tgr" };
  for (let ai = 0; ai < sprite.animations.length; ai++) {
    const anim = sprite.animations[ai];
    if (!anim || !anim.framesPerDir || !anim.numDirs) continue;
    const folder = `anim${ai}_${slotTag(ai)}`;
    const clip = clipFromFolder(folder);
    const clipData = { folder, directions: {}, frameCountByDir: {} };
    for (let d = 0; d < anim.numDirs; d++) {
      const dir = String(d);
      for (let f = 0; f < anim.framesPerDir; f++) {
        const frameIdx = anim.startFrame + d * anim.framesPerDir + f;
        const frame = sprite.frames[frameIdx];
        if (!frame) continue;
        clipData.directions[dir] ||= [];
        clipData.directions[dir].push(await frameToUrl(frame));
      }
      if (clipData.directions[dir]?.length) {
        clipData.frameCountByDir[dir] = clipData.directions[dir].length;
      }
    }
    if (Object.keys(clipData.directions).length) group.clips[clip] = clipData;
  }

  if (!Object.keys(group.clips).length) {
    const urls = [];
    for (const frame of sprite.frames) {
      if (frame) urls.push(await frameToUrl(frame));
    }
    if (urls.length) {
      group.clips.idle = {
        folder: "raw",
        directions: { "0": urls },
        frameCountByDir: { "0": urls.length },
      };
    }
  }
  return group;
}

function extractNewTgwEntries(u8) {
  if (u8.length < 0x74) return null;
  const version = readLe32(u8, 0);
  const headerSize = version < 0x10005 ? 0x68 : 0x74;
  if (u8.length < headerSize) return null;
  const magic = readLe32(u8, 0x08);
  if (magic !== 0xFA7E843F && magic !== 0xFA7E8432) return null;

  const filesOff = readLe32(u8, 0x3C);
  const numFiles = readLe32(u8, 0x40);
  const sectionsOff = readLe32(u8, 0x44);
  const numSections = readLe32(u8, 0x48);
  const extentsOff = readLe32(u8, 0x4C);
  const numExtents = readLe32(u8, 0x50);
  if (!numFiles || numFiles > 100000) return null;
  if (filesOff + numFiles * 0x68 > u8.length) return null;
  if (sectionsOff + numSections * 0x14 > u8.length) return null;
  if (extentsOff + numExtents * 0x08 > u8.length) return null;

  const files = [];
  for (let i = 0; i < numFiles; i++) {
    const p = filesOff + i * 0x68;
    files.push({
      path: asciiAt(u8, p, 0x50),
      uncompressedSize: readLe32(u8, p + 0x54),
      numSections: readLe32(u8, p + 0x58),
      firstSection: readLe32(u8, p + 0x5C),
      dataOffset: readLe32(u8, p + 0x60),
      compressedSize: readLe16(u8, p + 0x64),
      flags: u8[p + 0x66],
    });
  }

  const sections = [];
  for (let i = 0; i < numSections; i++) {
    const p = sectionsOff + i * 0x14;
    sections.push({
      numExtents: readLe32(u8, p + 0x0C),
      firstExtent: readLe32(u8, p + 0x10),
    });
  }

  const extents = [];
  for (let i = 0; i < numExtents; i++) {
    const p = extentsOff + i * 0x08;
    extents.push({ start: readLe32(u8, p), end: readLe32(u8, p + 4) });
  }

  const entries = [];
  for (const file of files) {
    if (!file.path || !/\.tgr$/i.test(file.path) || (file.flags & 0x0C)) continue;
    const chunks = [];
    for (let si = 0; si < file.numSections; si++) {
      const section = sections[file.firstSection + si];
      if (!section) continue;
      for (let ei = 0; ei < section.numExtents; ei++) {
        const extent = extents[section.firstExtent + ei];
        if (!extent || extent.end < extent.start || extent.end > u8.length) continue;
        chunks.push(u8.slice(extent.start, extent.end));
      }
    }
    if (!chunks.length && file.dataOffset && file.uncompressedSize) {
      chunks.push(u8.slice(file.dataOffset, Math.min(file.dataOffset + file.uncompressedSize, u8.length)));
    }
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    if (!total) continue;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const chunk of chunks) {
      out.set(chunk, pos);
      pos += chunk.length;
    }
    entries.push({ path: file.path, data: out });
  }
  return entries;
}

function extractLegacyTgwEntries(u8) {
  if (u8.length < 84) return null;
  const entryCount = readLe32(u8, 80);
  const nameTableOff = readLe32(u8, 52);
  const metaTableOff = readLe32(u8, 68);
  const dataOffTableOff = readLe32(u8, 76);
  if (!entryCount || entryCount > 100000 || nameTableOff < 50) return null;
  if (nameTableOff + entryCount * 104 > u8.length) return null;

  let blockAlign = 2048;
  if (dataOffTableOff > 0 && dataOffTableOff + 4 <= u8.length) {
    blockAlign = readLe32(u8, dataOffTableOff) || blockAlign;
  }

  const entries = [];
  let currentOffset = blockAlign;
  for (let i = 0; i < entryCount; i++) {
    const name = asciiAt(u8, nameTableOff + i * 104, 80);
    let dataSize = 0;
    let compressedSize = 0;
    if (metaTableOff > 0 && metaTableOff + (i + 1) * 20 <= u8.length) {
      dataSize = readLe32(u8, metaTableOff + i * 20 + 8);
      compressedSize = readLe32(u8, metaTableOff + i * 20 + 12);
    }
    let dataOffset = currentOffset;
    if (dataOffTableOff > 0 && dataOffTableOff + 4 + (i + 1) * 8 <= u8.length) {
      const tableOffset = readLe32(u8, dataOffTableOff + 4 + i * 8);
      if (tableOffset > 0) dataOffset = tableOffset;
    }
    const size = compressedSize > 0 && compressedSize < dataSize ? compressedSize : dataSize;
    if (/\.tgr$/i.test(name) && size > 0 && dataOffset + size <= u8.length) {
      entries.push({ path: name, data: u8.slice(dataOffset, dataOffset + size) });
    }
    currentOffset = dataOffset + dataSize;
    const rem = currentOffset % blockAlign;
    if (rem) currentOffset += blockAlign - rem;
  }
  return entries;
}

function extractTgwEntries(u8) {
  return extractNewTgwEntries(u8) || extractLegacyTgwEntries(u8) || [];
}

async function loadRawAssetFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  releaseRuntimeUrls();
  const next = {};
  const inventory = [];
  const errors = [];
  setAssetStatus(`Loading ${list.length} raw file(s)...`, "busy");

  for (const file of list) {
    const ext = file.name.split(".").pop().toLowerCase();
    try {
      const u8 = new Uint8Array(await file.arrayBuffer());
      const entries = ext === "tgr"
        ? [{ path: file.name, data: u8 }]
        : extractTgwEntries(u8);
      if (!entries.length) {
        errors.push(`${file.name}: no TGR entries found`);
        continue;
      }
      for (const entry of entries) {
        try {
          const sprite = parseTgrBytes(entry.data, entry.path);
          const group = sprite.name.toUpperCase();
          next[group] = await spriteToExportGroup(sprite);
          inventory.push(`${group} (${file.name})`);
          setAssetStatus(`Decoded ${inventory.length} sprite(s)...`, "busy");
        } catch (entryError) {
          errors.push(`${entry.path}: ${entryError.message}`);
        }
      }
    } catch (error) {
      errors.push(`${file.name}: ${error.message}`);
    }
  }

  runtimeExports = next;
  rawInventory = inventory.concat(errors.map(error => `ERROR ${error}`));
  const firstGroup = Object.keys(next)[0];
  if (firstGroup) {
    const match = baseUnits.find(unit => groupKey(unit) === firstGroup);
    selected = match?.unitType || firstGroup;
  }
  selectedFrame = 0;
  populateIssues();
  renderSummary();
  render();
  stateRenderUnits();
  const msg = `Decoded ${inventory.length} sprite group(s)` + (errors.length ? `; ${errors.length} issue(s)` : ".");
  setAssetStatus(msg, errors.length ? "warn" : "ok");
  if (errors.length) console.warn("[AnimViewer] Raw asset load issues:", errors);
}

const SUPPORT_IDS = new Set([
  "ACOLYTE", "ARCHMAGE", "AVATAR", "BATTLE_PRIEST", "CELEBRANT", "CHANNELER",
  "CLERIC", "CONJUROR", "DEFILER", "DEVOUT", "DREADLORD", "ELEMENTALIST",
  "ENCHANTER", "FANATIC", "HIGH_PRIEST", "INVOKER", "KHALDUNITE_GOLEM",
  "LICH", "MACABRE", "MAELSTROM_ORB", "NECROMANCER", "ORACLE", "PALADIN",
  "PATHFINDER", "PROPHET", "RANGER", "SHADOW_DEMON", "SHADOW_PRIEST",
  "SHADOW_PROPHET", "SLAANRI_MYSTIC", "SLAANRI_SLAVER", "SORCERER",
  "SORCERESS", "STORM_LORD", "SUMMONER", "WARLOCK", "WARMAGE", "WIZARD",
  "WRAITH", "ZEALOT",
]);

const MAGIC_DEFS = [
  {
    id: "CHANNELER_HEAL",
    sourceUnitType: "CHANNELER",
    effectKind: "Heal",
    deliveryKind: "DelayedEffect",
    visualEffect: "BLUE_HEAL",
    evidenceStatus: "PARTIAL_CONNECTED",
  },
  {
    id: "CHANNELER_PROTECTION",
    sourceUnitType: "CHANNELER",
    effectKind: "Buff",
    deliveryKind: "DelayedEffect",
    visualEffect: "BLESSING",
    evidenceStatus: "PARTIAL_CONNECTED",
  },
  {
    id: "WARMAGE_FIREBALL",
    sourceUnitType: "WARMAGE",
    effectKind: "OffensiveSpell",
    deliveryKind: "Projectile",
    projectileId: "fireball",
    visualEffect: "FIREBALL + CONFLAGRATION",
    evidenceStatus: "PARTIAL_CONNECTED",
  },
];

const STATE_CONFIG = {
  idle: { label: "Idle", clip: "idle", fallback: ["idle", "walk", "attack", "corpse"], loop: true },
  walk: { label: "Walk", clip: "walk", fallback: ["walk", "idle", "attack"], loop: true },
  attack: { label: "Attack", clip: "attack", fallback: ["attack", "idle", "walk"], loop: true },
  cast: { label: "Cast", clip: "attack2", fallback: ["attack2", "attack", "idle"], loop: true },
  death: { label: "Death", clip: "death", fallback: ["death", "corpse", "idle"], loop: false },
  corpse: { label: "Corpse", clip: "corpse", fallback: ["corpse", "death", "idle"], loop: false },
  firewall: { label: "Firewall", clip: "attack2", fallback: ["attack2", "attack", "idle"], loop: true },
};

const CLIP_LABELS = {
  idle: "Idle",
  walk: "Walk",
  attack: "Attack",
  attack2: "Attack2",
  death: "Death",
  corpse: "Corpse",
};

const stateEls = {
  summaryLine: $("summaryLine"),
  searchInput: $("searchInput"),
  rosterFilter: $("rosterFilter"),
  zoomInput: $("zoomInput"),
  speedInput: $("speedInput"),
  dirInput: $("dirInput"),
  mapViewport: $("mapViewport"),
  mapContent: $("mapContent"),
  unitLayer: $("unitLayer"),
  effectLayer: $("effectLayer"),
  fireTarget: $("fireTarget"),
  fireWall: $("fireWall"),
  selectedName: $("selectedName"),
  selectedMeta: $("selectedMeta"),
  selectedBadges: $("selectedBadges"),
  selectedPreview: $("selectedPreview"),
  clipMatrix: $("clipMatrix"),
  effectStatus: $("effectStatus"),
  centerSelected: $("centerSelected"),
  playPause: $("playPause"),
  stateReadout: $("stateReadout"),
};

let stateUnits = [];
let stateByUnit = new Map();
let currentState = "idle";
let stateSelectedUnitId = baseUnits.find(unit => unit.unitType === "WARMAGE")?.unitType || baseUnits[0]?.unitType || "";
let stateSelectedDir = "0";
let statePlaying = true;
let stateFrameIndex = 0;
let stateLastFrameAt = 0;
let stateLastEffectAt = 0;
let stateVisibleUnits = [];
let stateTokenByUnit = new Map();
let stateScrollFrameQueued = false;

function syncStatePlaybackUi() {
  stateEls.playPause.textContent = statePlaying ? "Pause" : "Play";
  stateEls.playPause.classList.toggle("active", !statePlaying);
  $("stateMapView").classList.toggle("paused", !statePlaying);
}

function setStatePlaying(nextPlaying) {
  const wasPlaying = statePlaying;
  statePlaying = nextPlaying;
  if (statePlaying && !wasPlaying) {
    stateLastFrameAt = performance.now();
  }
  syncStatePlaybackUi();
}

function rebuildStateUnits() {
  stateUnits = unitsForDisplay().map((unit, index) => ({
    ...unit,
    index,
    isSupport: SUPPORT_IDS.has(unit.unitType),
    magicDefs: MAGIC_DEFS.filter(def => def.sourceUnitType === unit.unitType),
  }));
  stateByUnit = new Map(stateUnits.map(unit => [unit.unitType, unit]));
  if (!stateByUnit.has(stateSelectedUnitId)) {
    stateSelectedUnitId = stateByUnit.has("WARMAGE") ? "WARMAGE" : (stateUnits[0]?.unitType || "");
  }
}

function stateExportGroup(unit) {
  return exportsByGroup()[groupKey(unit)];
}

function stateIssueSeverity(unit) {
  if ((unit.severities || []).includes("ERROR")) return "bad";
  if ((unit.severities || []).includes("WARN")) return "warn";
  if ((unit.severities || []).includes("TODO")) return "todo";
  return "ok";
}

function stateUnitHasIssues(unit) {
  return (unit.issues || []).length > 0 || (unit.severities || []).some(sev => sev !== "OK");
}

function stateAvailableClip(unit, stateName = currentState) {
  const group = stateExportGroup(unit);
  const clips = group?.clips || {};
  const cfg = STATE_CONFIG[stateName] || STATE_CONFIG.idle;
  for (const clipName of cfg.fallback) {
    if (clips[clipName]) {
      return {
        requested: cfg.clip,
        actual: clipName,
        clip: clips[clipName],
        fallback: clipName !== cfg.clip,
      };
    }
  }
  return { requested: cfg.clip, actual: "", clip: null, fallback: false };
}

function stateDirsFor(clip) {
  return Object.keys(clip?.directions || {}).sort((a, b) => Number(a) - Number(b));
}

function stateFramesFor(unit, stateName = currentState) {
  const picked = stateAvailableClip(unit, stateName);
  if (!picked.clip) return { ...picked, frames: [] };
  const dirs = stateDirsFor(picked.clip);
  const dir = dirs.includes(stateSelectedDir) ? stateSelectedDir : (dirs[0] || "0");
  const frames = (picked.clip.directions[dir] || []).map(resolveFrameSrc);
  return { ...picked, frames, dir };
}

function stateFrameFor(unit, stateName = currentState) {
  const meta = stateFramesFor(unit, stateName);
  if (!meta.frames.length) return { ...meta, src: "" };
  const cfg = STATE_CONFIG[stateName] || STATE_CONFIG.idle;
  const idx = cfg.loop ? stateFrameIndex % meta.frames.length : Math.min(stateFrameIndex, meta.frames.length - 1);
  return { ...meta, index: idx, src: meta.frames[idx] };
}

function stateLayoutFor(index, count) {
  const cols = Math.max(9, Math.ceil(Math.sqrt(count * 1.55)));
  const col = index % cols;
  const row = Math.floor(index / cols);
  const x = 190 + col * 255 + (row % 2) * 112;
  const y = 145 + row * 165;
  return { x, y, z: 1000 + y };
}

function stateFilterUnits() {
  const q = stateEls.searchInput.value.trim().toLowerCase();
  const mode = stateEls.rosterFilter.value;
  stateVisibleUnits = stateUnits.filter(unit => {
    const text = [unit.unitType, unit.generatedGroup, unit.activeGroup, unit.sprite, (unit.issues || []).join(" ")]
      .join(" ")
      .toLowerCase();
    if (q && !text.includes(q)) return false;
    if (mode === "support" && !unit.isSupport) return false;
    if (mode === "magic" && !unit.magicDefs.length) return false;
    if (mode === "issues" && !stateUnitHasIssues(unit)) return false;
    return true;
  });
  if (!stateVisibleUnits.some(unit => unit.unitType === stateSelectedUnitId)) {
    stateSelectedUnitId = stateVisibleUnits[0]?.unitType || stateUnits[0]?.unitType || "";
  }
}

function stateBadge(text, cls = "") {
  return `<span class="badge ${cls}">${esc(text)}</span>`;
}

function stateRenderUnits() {
  rebuildStateUnits();
  stateFilterUnits();
  stateTokenByUnit = new Map();
  stateEls.unitLayer.innerHTML = stateVisibleUnits.map((unit, index) => {
    const pos = stateLayoutFor(index, stateVisibleUnits.length);
    const hasFrames = stateFramesFor(unit).frames.length > 0;
    const classes = [
      "unit-token",
      unit.unitType === stateSelectedUnitId ? "selected" : "",
      unit.isSupport ? "support" : "",
      unit.magicDefs.length ? "magic" : "",
      hasFrames ? "" : "no-frames",
    ].filter(Boolean).join(" ");
    return `<button type="button" class="${classes}" data-unit="${esc(unit.unitType)}"
      style="left:${pos.x}px; top:${pos.y}px; z-index:${pos.z}">
      <span class="nameplate">${esc(unit.unitType)}</span>
    </button>`;
  }).join("");

  for (const token of stateEls.unitLayer.querySelectorAll(".unit-token")) {
    stateTokenByUnit.set(token.dataset.unit, token);
    token.addEventListener("click", () => stateSelectUnit(token.dataset.unit, false));
  }

  stateUpdateSummary();
  stateUpdateFrames();
  stateRenderInspector();
  statePositionFirewall();
}

function stateTokenIsNearViewport(token) {
  const scale = Number(stateEls.zoomInput.value) / 100;
  const x = parseFloat(token.style.left || "0") * scale;
  const y = parseFloat(token.style.top || "0") * scale;
  const margin = 520;
  return x >= stateEls.mapViewport.scrollLeft - margin
    && x <= stateEls.mapViewport.scrollLeft + stateEls.mapViewport.clientWidth + margin
    && y >= stateEls.mapViewport.scrollTop - margin
    && y <= stateEls.mapViewport.scrollTop + stateEls.mapViewport.clientHeight + margin;
}

function stateUpdateSummary() {
  const supportCount = stateUnits.filter(unit => unit.isSupport).length;
  const magicCount = stateUnits.filter(unit => unit.magicDefs.length).length;
  const withFrames = stateVisibleUnits.filter(unit => stateExportGroup(unit)).length;
  stateEls.summaryLine.textContent =
    `${stateUnits.length} units, ${supportCount} support, ${magicCount} support-magic, ${stateVisibleUnits.length} visible, ${withFrames} with frame groups`;
}

function stateSetImg(img, src) {
  if (img.getAttribute("src") !== src) img.src = src;
}

function stateUpdateFrames() {
  for (const unit of stateVisibleUnits) {
    const token = stateTokenByUnit.get(unit.unitType);
    if (!token) continue;
    const frame = stateFrameFor(unit);
    const shouldLoadFrame = unit.unitType === stateSelectedUnitId || stateTokenIsNearViewport(token);
    token.classList.toggle("selected", unit.unitType === stateSelectedUnitId);
    token.classList.toggle("no-frames", !frame.src);
    let img = token.querySelector("img");
    if (!shouldLoadFrame) {
      if (img) img.remove();
      continue;
    }
    if (frame.src) {
      if (!img) {
        img = document.createElement("img");
        img.alt = "";
        token.insertBefore(img, token.firstChild);
      }
      stateSetImg(img, frame.src);
    } else if (img) {
      img.remove();
    }
  }

  const selectedUnit = stateByUnit.get(stateSelectedUnitId);
  if (selectedUnit) {
    const preview = stateFrameFor(selectedUnit);
    stateEls.selectedPreview.src = preview.src || "";
    stateEls.selectedPreview.alt = selectedUnit.unitType;
  }
  stateUpdateReadout();
}

function stateRenderInspector() {
  const unit = stateByUnit.get(stateSelectedUnitId);
  if (!unit) {
    stateEls.selectedName.textContent = "-";
    stateEls.selectedMeta.textContent = "-";
    stateEls.selectedBadges.innerHTML = "";
    stateEls.clipMatrix.innerHTML = "";
    stateEls.effectStatus.textContent = "";
    return;
  }

  stateEls.selectedName.textContent = unit.unitType;
  stateEls.selectedMeta.textContent = `${groupKey(unit)} | ${unit.sprite || "no sprite"}`;
  const severity = stateIssueSeverity(unit);
  const picked = stateAvailableClip(unit);
  stateEls.selectedBadges.innerHTML = [
    unit.isSupport ? stateBadge("support", "support") : "",
    unit.magicDefs.length ? stateBadge("support magic", "magic") : "",
    stateBadge(stateExportGroup(unit) ? "frames" : "no frames", stateExportGroup(unit) ? "ok" : "warn"),
    stateBadge(severity === "ok" ? "OK" : severity.toUpperCase(), severity),
    picked.fallback ? stateBadge(`fallback ${picked.actual}`, "warn") : stateBadge(`clip ${picked.actual || "-"}`, "ok"),
  ].filter(Boolean).join("");

  stateEls.clipMatrix.innerHTML = clipOrder.map(clipName => {
    const clip = stateExportGroup(unit)?.clips?.[clipName];
    const dirs = stateDirsFor(clip);
    const count = dirs.length ? Math.max(...dirs.map(dir => (clip.directions[dir] || []).length)) : 0;
    const cls = clip ? "ok" : "warn";
    return `<div class="clip-row">
      <b>${esc(CLIP_LABELS[clipName])}</b>
      <span class="muted">${clip ? esc(clip.folder) : "missing"}</span>
      ${stateBadge(clip ? `${count}f/${dirs.length}d` : "-", cls)}
    </div>`;
  }).join("");

  if (currentState === "firewall") {
    const def = MAGIC_DEFS.find(item => item.sourceUnitType === "WARMAGE");
    stateEls.effectStatus.textContent = def
      ? `${def.id}: ${def.projectileId || "effect"} drives the visible firewall probe with ${def.visualEffect}.`
      : "Firewall probe has no support magic definition.";
  } else if (unit.magicDefs.length) {
    stateEls.effectStatus.textContent = unit.magicDefs
      .map(def => `${def.id}: ${def.effectKind}/${def.deliveryKind}/${def.evidenceStatus}`)
      .join(" | ");
  } else if (unit.isSupport) {
    stateEls.effectStatus.textContent = "Support unit has no enabled active spell in the current support magic manifest.";
  } else {
    stateEls.effectStatus.textContent = "Front/captain style unit.";
  }
}

function stateSelectUnit(unitId, center = true) {
  stateSelectedUnitId = unitId;
  stateUpdateFrames();
  stateRenderInspector();
  if (center) stateCenterOnSelected();
  statePositionFirewall();
}

function stateCenterOnSelected() {
  const token = stateTokenByUnit.get(stateSelectedUnitId);
  if (!token) return;
  const scale = Number(stateEls.zoomInput.value) / 100;
  const left = parseFloat(token.style.left || "0") * scale - stateEls.mapViewport.clientWidth / 2;
  const top = parseFloat(token.style.top || "0") * scale - stateEls.mapViewport.clientHeight / 2;
  stateEls.mapViewport.scrollTo({ left: Math.max(0, left), top: Math.max(0, top), behavior: "smooth" });
}

function stateName() {
  return STATE_CONFIG[currentState]?.label || currentState;
}

function stateUpdateReadout() {
  const unit = stateByUnit.get(stateSelectedUnitId);
  const frame = unit ? stateFrameFor(unit) : null;
  const fallback = frame?.fallback ? `fallback:${frame.actual}` : `clip:${frame?.actual || "-"}`;
  const frameText = frame?.frames?.length ? `frame ${Number(frame.index || 0) + 1}/${frame.frames.length}` : "no frame";
  stateEls.stateReadout.textContent = `${stateName()} | ${stateSelectedUnitId || "-"} | ${fallback} | ${frameText} | dir ${frame?.dir || stateSelectedDir}`;
}

function stateSetState(nextState) {
  currentState = nextState;
  stateFrameIndex = 0;
  syncStatePlaybackUi();
  document.querySelectorAll(".state-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.state === currentState);
  });
  if (nextState === "firewall" && stateByUnit.has("WARMAGE")) {
    stateSelectedUnitId = "WARMAGE";
  }
  stateUpdateFrames();
  stateRenderInspector();
  statePositionFirewall();
  if (nextState === "firewall" && statePlaying) {
    stateCenterOnSelected();
    stateSpawnFireProjectile(true);
  }
}

function stateSetZoom(value) {
  const scale = Number(value) / 100;
  document.documentElement.style.setProperty("--map-scale", String(scale));
}

function statePositionFirewall() {
  const active = currentState === "firewall";
  stateEls.effectLayer.classList.toggle("active", active);
  if (!active) return;
  const source = stateTokenByUnit.get("WARMAGE") || stateTokenByUnit.get(stateSelectedUnitId);
  if (!source) return;
  const sx = parseFloat(source.style.left || "0");
  const sy = parseFloat(source.style.top || "0");
  const tx = sx + 365;
  const ty = sy - 74;
  stateEls.fireTarget.style.left = `${tx}px`;
  stateEls.fireTarget.style.top = `${ty}px`;
  stateEls.fireWall.style.left = `${tx}px`;
  stateEls.fireWall.style.top = `${ty}px`;
}

function stateSpawnFireProjectile(force = false) {
  if (currentState !== "firewall") return;
  if (!statePlaying) return;
  const now = performance.now();
  if (!force && now - stateLastEffectAt < 720) return;
  stateLastEffectAt = now;

  const source = stateTokenByUnit.get("WARMAGE") || stateTokenByUnit.get(stateSelectedUnitId);
  if (!source) return;
  const sx = parseFloat(source.style.left || "0");
  const sy = parseFloat(source.style.top || "0") - 58;
  const tx = sx + 365;
  const ty = sy - 18;
  const projectile = document.createElement("div");
  projectile.className = "fire-projectile";
  projectile.style.setProperty("--sx", `${sx}px`);
  projectile.style.setProperty("--sy", `${sy}px`);
  projectile.style.setProperty("--tx", `${tx}px`);
  projectile.style.setProperty("--ty", `${ty}px`);
  projectile.addEventListener("animationend", () => projectile.remove(), { once: true });
  stateEls.effectLayer.appendChild(projectile);
}

function stateTick(now) {
  const frameDelay = Math.max(45, 210 - Number(stateEls.speedInput.value));
  if (statePlaying && now - stateLastFrameAt >= frameDelay) {
    stateFrameIndex += 1;
    stateLastFrameAt = now;
    stateUpdateFrames();
    stateSpawnFireProjectile(false);
  }
  requestAnimationFrame(stateTick);
}

function bindEvents() {
  $("pngFolder").addEventListener("change", event => loadPngFolder(event.target.files));
  $("rawAssets").addEventListener("change", event => loadRawAssetFiles(event.target.files));
  ["search", "severity", "issue", "clipFilter"].forEach(id => $(id).addEventListener("input", render));
  $("onlyWithFrames").addEventListener("click", () => {
    onlyWithFrames = !onlyWithFrames;
    $("onlyWithFrames").classList.toggle("active", onlyWithFrames);
    render();
  });
  document.querySelectorAll("[data-view]").forEach(btn => btn.addEventListener("click", () => setView(btn.dataset.view)));

  document.body.addEventListener("dragover", event => {
    event.preventDefault();
    document.body.classList.add("dragging");
  });
  document.body.addEventListener("dragleave", () => document.body.classList.remove("dragging"));
  document.body.addEventListener("drop", event => {
    event.preventDefault();
    document.body.classList.remove("dragging");
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.some(file => /\.(tgr|tgw|tgx)$/i.test(file.name))) {
      loadRawAssetFiles(files.filter(file => /\.(tgr|tgw|tgx)$/i.test(file.name)));
    }
  });

  for (const btn of document.querySelectorAll(".state-btn")) {
    btn.addEventListener("click", () => stateSetState(btn.dataset.state));
  }
  stateEls.playPause.addEventListener("click", () => {
    setStatePlaying(!statePlaying);
  });
  stateEls.searchInput.addEventListener("input", stateRenderUnits);
  stateEls.rosterFilter.addEventListener("change", stateRenderUnits);
  stateEls.dirInput.addEventListener("change", () => {
    stateSelectedDir = stateEls.dirInput.value;
    stateUpdateFrames();
    stateRenderInspector();
  });
  stateEls.zoomInput.addEventListener("input", () => stateSetZoom(stateEls.zoomInput.value));
  stateEls.centerSelected.addEventListener("click", stateCenterOnSelected);
  stateEls.mapViewport.addEventListener("scroll", () => {
    if (stateScrollFrameQueued) return;
    stateScrollFrameQueued = true;
    requestAnimationFrame(() => {
      stateScrollFrameQueued = false;
      stateUpdateFrames();
    });
  });
}

document.documentElement.style.setProperty("--zoom", 3);
bindEvents();
populateIssues();
renderSummary();
render();
stateSetZoom(stateEls.zoomInput.value);
stateRenderUnits();
syncStatePlaybackUi();
setView(activeView);
requestAnimationFrame(stateTick);
