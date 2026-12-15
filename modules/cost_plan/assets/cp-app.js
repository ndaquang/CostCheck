'use strict';
/* Mục "Cost Plan NRM1" của app tra cứu (chỉ admin) — lõi tính toán ở nrm1.js (window.NRM1).
   • Tra cứu Cost Plan: các phiên bản cost plan đã lưu (Supabase: view cp_v_estimate, cp_v_element) và file .json mở thêm;
     lọc theo loại hình, loại công việc, loại dữ liệu, giai đoạn, tỉnh, năm giá, GFA; mỗi dự án 1 bản tốt nhất; quy về cùng năm
     giá (cp_price_index, không có thì hệ số năm của CSDL đơn giá); suất /m² GFA theo element NRM1: min / P25 / trung vị / P75 / max
     và so sánh tối đa 8 dự án; ngăn chi tiết: tổng hợp A → M, element, chỉ số, dòng BOQ (sửa phân loại, lưu lại).
   • Phân loại BOQ (NRM2 → NRM1): nạp BOQ Excel dạng NRM2 (XLSXIO + DXG.detectColumns / extractLines), xếp từng dòng sang element
     NRM1 (NRM1.classifyBoq, dùng dữ liệu học cp_class_learn), QS sửa / gán hàng loạt, xem tổng hợp elemental ngay, lưu nguyên khối
     vào CSDL (cp_save_estimate), xuất Excel / JSON. Nhập được project.json của skill cost-plan-nrm1.
   Supabase dùng chung phiên đăng nhập của Kho giá (DXGCloud); chưa liên kết thì phần phân loại và xuất file vẫn chạy. */
(() => {
  const N = window.NRM1;
  if (!N || !document.getElementById('cp-tpl')) return;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const ROLE = (window.SECURE && window.SECURE.role) || 'admin';
  if (ROLE !== 'admin') return;
  const isNum = v => typeof v === 'number' && isFinite(v);
  const NF = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }), NF2 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
  const fmt = v => (isNum(v) ? NF.format(Math.round(v)) : '');
  const fmtQ = v => (isNum(v) ? NF2.format(v) : '');
  const pct = v => (isNum(v) ? (v * 100).toFixed(1).replace('.', ',') + '%' : '');
  const esc = s => (s === null || s === undefined ? '' : String(s)).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toNum = v => { const s = String(v === null || v === undefined ? '' : v).replace(/\s/g, '').replace(/\./g, '').replace(',', '.'); return s === '' || !isFinite(+s) ? null : +s; };
  const BT = new Map(N.BUILDING_TYPES), WT = new Map(N.WORK_TYPES), DC = new Map(N.DATA_CLASSES), ST = new Map(N.STAGES);
  const DC_RANK = new Map(N.DATA_CLASSES.map(([k], i) => [k, i]));
  const elName = c => (N.EL.get(c) || {}).vi || '';
  const n2Name = c => (N.N2.get(c) || {}).vi || '';
  const PAGE = 300, MAX_CMP = 8;
  const S = {
    cloud: null, db: [], files: [], index: null, indexSrc: '', learn: new Map(),
    f: { bt: new Set(), wt: new Set(), dc: new Set(), st: new Set(), pv: new Set(), q: '', yFrom: null, yTo: null, gMin: null, gMax: null }, best: true, target: null,
    cmp: new Set(), open: new Set(),
    wbs: [], codeIsNrm2: false, cur: null, manual: new Map(), view: { f: 'all', el: '', q: '', shown: PAGE, sel: new Set() },
    drawer: null,
  };

  /* ---------- Nhúng vào app tra cứu ---------- */
  let started = false;
  function boot() {
    const sec = document.createElement('section');
    sec.id = 'sec-cp'; sec.hidden = true;
    sec.appendChild(document.getElementById('cp-tpl').content.cloneNode(true));
    const after = document.getElementById('sec-dxg') || document.getElementById('sec-analysis') || document.querySelector('section:last-of-type');
    (after ? after.parentNode : document.body).insertBefore(sec, after ? after.nextSibling : null);
    const nav = document.querySelector('.topnav');
    if (nav) {
      const a = document.createElement('a');
      a.href = '#'; a.dataset.sec = 'cost-plan'; a.textContent = 'Cost Plan NRM1'; a.title = 'Tra cứu cost plan, phân loại BOQ dạng NRM2 sang element NRM1 (admin)';
      nav.insertBefore(a, nav.querySelector('.nav-ctg, .nav-dt'));
    }
    const show = on => {
      sec.hidden = !on;
      if (!on) { $('#cp-drawer').hidden = true; return; }
      if (!started) { started = true; init(); }
    };
    document.addEventListener('click', e => { const s = e.target.closest('.topnav [data-sec]'); if (s) { e.preventDefault(); show(s.dataset.sec === 'cost-plan'); } });
    const fromHash = () => new URLSearchParams(location.hash.slice(1)).get('sec') === 'cost-plan' && !new URLSearchParams(location.search).get('ds');
    window.addEventListener('hashchange', () => show(fromHash()));
    if (fromHash()) { const go = () => (!document.getElementById('splash') ? show(true) : setTimeout(go, 200)); go(); }
  }

  /* ---------- Supabase ---------- */
  const THIEU_BANG = 'CSDL Supabase chưa có bảng Cost Plan: chạy modules/cost_plan/sql/001_cp_schema.sql trong SQL Editor của Supabase.';
  const loiCloud = e => { const m = String(e && e.message || e); return /cp_|schema cache|does not exist|Could not find/i.test(m) && (e.status === 404 || /exist|schema cache|find/i.test(m)) ? THIEU_BANG : m; };
  async function cloud() {
    const Cl = window.DXGCloud;
    if (!Cl) throw new Error('Thiếu module Supabase.');
    if (Cl.signedIn) return Cl;
    const sec = window.SECURE && window.SECURE.cloudSecret;
    let mail = ''; try { mail = localStorage.getItem('dxg_cloud_email') || ''; } catch (e) { /* chế độ riêng tư */ }
    if (!mail && /@/.test((window.SECURE && window.SECURE.user) || '')) mail = window.SECURE.user;
    if (!mail || !sec) throw new Error('Chưa liên kết Supabase (liên kết ở mục Điền giá BOQ → Kho đơn giá).');
    await Cl.login(mail, await sec());
    return Cl;
  }
  async function getAll(Cl, path) {
    const out = [];
    for (let off = 0; ; off += 1000) {
      const part = await Cl.api(path + (path.includes('?') ? '&' : '?') + 'limit=1000&offset=' + off);
      out.push(...(part || [])); if (!part || part.length < 1000) return out;
    }
  }
  function setCloud(ok, text) {
    S.cloud = ok; const el = $('#cp-cloud');
    el.className = 'cp-cloud small' + (ok === true ? ' ok' : ok === false ? ' err' : ''); el.textContent = text;
  }
  function msg(text, kind = '') { const m = $('#cp-msg'); m.hidden = !text; m.className = 'cp-msg ' + kind; m.textContent = text || ''; if (text) m.scrollIntoView({ block: 'nearest' }); }

  /* ---------- Khởi động ---------- */
  function init() {
    $('#cp-el-list').innerHTML = N.ELEMENTS.map(e => `<option value="${e.code}">${e.code} · ${esc(e.vi)}</option>`).join('');
    $('#cp-lel').innerHTML = '<option value="">Mọi element</option><option value="-">(chưa phân loại)</option>' + N.GROUPS.map(g => `<optgroup label="G${g.no} · ${esc(g.vi)}">` + N.ELEMENTS.filter(e => e.group === g.no).map(e => `<option value="${e.code}">${e.code} · ${esc(e.vi)}</option>`).join('') + '</optgroup>').join('');
    $$('.cp-tab').forEach(b => b.onclick = () => tab(b.dataset.tab));
    // Tra cứu
    $('#cp-reload').onclick = () => loadDb();
    $('#cp-f-json').onchange = e => { openJsonFiles([...e.target.files]); e.target.value = ''; };
    $('#cp-best').onchange = e => { S.best = e.target.checked; renderLookup(); };
    $('#cp-target').onchange = e => { S.target = +e.target.value; S.targetUser = true; renderLookup(); };
    $('#cp-export-bm').onclick = exportLookup;
    $('#cp-clear').onclick = () => { for (const k of ['bt', 'wt', 'dc', 'st', 'pv']) S.f[k].clear(); S.f.q = ''; S.f.yFrom = S.f.yTo = S.f.gMin = S.f.gMax = null; for (const id of ['#cp-q', '#cp-yfrom', '#cp-yto', '#cp-gmin', '#cp-gmax']) $(id).value = ''; renderLookup(); };
    const deb = (fn, ms = 250) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
    $('#cp-q').oninput = deb(() => { S.f.q = $('#cp-q').value.trim(); renderLookup(); });
    for (const [id, k] of [['#cp-yfrom', 'yFrom'], ['#cp-yto', 'yTo'], ['#cp-gmin', 'gMin'], ['#cp-gmax', 'gMax']]) $(id).oninput = deb(() => { S.f[k] = toNum($(id).value); renderLookup(); });
    $('#cp-filters').onclick = e => { const b = e.target.closest('.fchip'); if (!b) return; const set = S.f[b.dataset.k]; set.has(b.dataset.v) ? set.delete(b.dataset.v) : set.add(b.dataset.v); renderLookup(); };
    $('#cp-list').onclick = onListClick;
    $('#cp-bm').onclick = e => {
      const t = e.target.closest('[data-g]'); if (t) { const g = +t.dataset.g; S.open.has(g) ? S.open.delete(g) : S.open.add(g); renderBench(); return; }
      if (e.target.closest('#cp-open-all')) { const all = S.open.size < N.GROUPS.length; S.open = new Set(all ? N.GROUPS.map(g => g.no) : []); renderBench(); }
    };
    // Phân loại
    $('#cp-f-boq').onchange = e => { loadBoq([...e.target.files]); e.target.value = ''; };
    $('#cp-f-skill').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importJson(f); };
    $('#cp-code-nrm2').onchange = e => { S.codeIsNrm2 = e.target.checked; reclassify(); };
    $('#cp-sheets').onchange = e => { const c = e.target.closest('input[data-w]'); if (!c) return; S.wbs[+c.dataset.w].sheets[+c.dataset.s].include = c.checked; reclassify(); };
    $('#cp-form').oninput = onForm; $('#cp-form').onchange = onForm;
    $('#cp-lf').onchange = e => { S.view.f = e.target.value; S.view.shown = PAGE; renderLines(); };
    $('#cp-lel').onchange = e => { S.view.el = e.target.value; S.view.shown = PAGE; renderLines(); };
    $('#cp-lq').oninput = deb(() => { S.view.q = N.norm($('#cp-lq').value); S.view.shown = PAGE; renderLines(); });
    $('#cp-more').onclick = () => { S.view.shown += PAGE; renderLines(); };
    $('#cp-lines').onchange = onLineEdit;
    $('#cp-lines').onclick = e => { const a = e.target.closest('[data-all]'); if (a) { const on = a.checked; for (const l of filteredLines().slice(0, S.view.shown)) on ? S.view.sel.add(l.line_no) : S.view.sel.delete(l.line_no); renderLines(); } };
    $('#cp-bulk-go').onclick = bulkAssign;
    $('#cp-save').onclick = save;
    $('#cp-export-cls').onclick = () => S.cur && exportEstimate(S.cur, N.summarize(S.cur));
    $('#cp-export-json').onclick = () => S.cur && exportJson(S.cur);
    for (const [drop, fn] of [[$('#cp-f-boq').closest('.drop'), fs => loadBoq(fs)], [$('#cp-f-skill').closest('.drop'), fs => fs[0] && importJson(fs[0])]]) {
      drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); fn([...e.dataTransfer.files]); });
    }
    $('#cp-d-close').onclick = () => { $('#cp-drawer').hidden = true; S.drawer = null; };
    $('#cp-d-body').onclick = onDrawerClick;
    $('#cp-d-body').onchange = onDrawerEdit;
    loadDb();
  }
  function tab(t) {
    $$('.cp-tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    $('#cp-tab-tra-cuu').hidden = t !== 'tra-cuu'; $('#cp-tab-phan-loai').hidden = t !== 'phan-loai';
    msg('');
  }

  /* ---------- Tra cứu: nạp dữ liệu ---------- */
  function entryFromEst(est, extra) {
    const sum = N.summarize(est), d = N.parseBaseDate(est.estimate.cost_base_date);
    return { project: est.project, estimate: est.estimate, sum, year: d ? +d.slice(0, 4) : null, lines: est.lines, items: est.items, est, ...extra };
  }
  async function loadDb() {
    setCloud(null, 'Đang đọc CSDL Cost Plan…');
    try {
      const Cl = await cloud();
      const [ests, els, idx, learn] = await Promise.all([
        getAll(Cl, 'cp_v_estimate?select=*&order=project_code.asc,version.asc'),
        getAll(Cl, 'cp_v_element?select=estimate_id,element_code,amount,line_count&order=estimate_id.asc,element_code.asc'),
        getAll(Cl, 'cp_price_index?select=year,value&region=eq.VN&order=year.asc'),
        getAll(Cl, 'cp_class_learn?select=desc_key,nrm2_code,nrm1_code&order=desc_key.asc'),
      ]);
      const by = new Map();
      for (const e of els) { if (!e.element_code) continue; let a = by.get(e.estimate_id); if (!a) by.set(e.estimate_id, a = []); a.push({ element_code: e.element_code, amount: +e.amount, line_count: e.line_count }); }
      S.db = ests.map(r => {
        const estimate = { ...r };
        for (const k of ['gfa', 'cfa', 'nfa', 'site_area', 'basement_area', 'above_ground_gfa', 'facade_area', 'roof_area', 'external_works_area', 'units', 'fx_rate']) estimate[k] = r[k] === null || r[k] === undefined ? null : +r[k];
        const project = { code: r.project_code, name: r.project_name, building_type_code: r.building_type_code, work_type: r.work_type, province: r.province, region: r.region, location: r.location };
        const en = entryFromEst({ project, estimate, lines: [], items: by.get(r.id) || [] }, { key: 'db:' + r.id, src: 'db', id: r.id, version: r.version, created_at: r.created_at });
        en.sum.unclassified = +r.unclassified || 0; en.nLines = r.boq_lines;
        return en;
      });
      S.index = idx.length ? new Map(idx.map(x => [+x.year, +x.value])) : null; S.indexSrc = idx.length ? 'chỉ số giá cp_price_index' : '';
      S.learn = new Map(learn.map(x => [x.desc_key, x]));
      setCloud(true, `CSDL: ${NF.format(new Set(S.db.map(x => x.project.code)).size)} dự án, ${NF.format(S.db.length)} phiên bản · ${NF.format(S.learn.size)} mô tả đã học`);
    } catch (e) {
      S.db = [];
      setCloud(false, 'CSDL Cost Plan: ' + loiCloud(e));
    }
    if (!S.index && window.DXG && window.DB && window.DB.cols) {
      const f = window.DXG.yearFactors(window.DB);
      if (f.size) { S.index = N.indexFromYearFactors(f, window.DB.baseYear); S.indexSrc = 'hệ số năm học từ CSDL đơn giá'; }
    }
    renderLookup();
  }
  async function openJsonFiles(files) {
    let n = 0;
    for (const f of files) {
      try { const est = parseJson(JSON.parse(await f.text())); S.files.push(entryFromEst(est, { key: 'file:' + f.name + ':' + S.files.length, src: 'file', file: f.name })); n++; }
      catch (e) { msg(`Không mở được ${f.name}: ${e.message || e}`, 'err'); }
    }
    if (n) { msg(`Đã mở ${n} file cost plan (chỉ trong phiên này, chưa lưu vào CSDL).`, 'ok'); renderLookup(); }
  }
  // File .json: bản xuất từ mục này (schema costcheck.cp/1) hoặc project.json của skill cost-plan-nrm1
  function parseJson(j) {
    if (j && j.schema === 'costcheck.cp/1' && j.project && j.estimate) return { project: j.project, estimate: j.estimate, lines: j.lines || [], items: j.items || [], packages: j.packages || [], sources: j.sources || [] };
    return N.fromSkill(j);
  }

  /* ---------- Tra cứu: lọc, danh sách, benchmark ---------- */
  function allEntries() {
    const all = [...S.db, ...S.files];
    // bản tốt nhất của mỗi dự án: loại dữ liệu ưu tiên, rồi thời điểm giá mới nhất, rồi bản lưu sau
    const best = new Map();
    for (const e of all) {
      const k = e.project.code, b = best.get(k);
      const cmp = (x, y) => (DC_RANK.get(x.estimate.data_class) ?? 99) - (DC_RANK.get(y.estimate.data_class) ?? 99) || String(y.estimate.cost_base_date || '').localeCompare(String(x.estimate.cost_base_date || '')) || String(y.created_at || '').localeCompare(String(x.created_at || ''));
      if (!b || cmp(e, b) < 0) best.set(k, e);
    }
    for (const e of all) e.best = best.get(e.project.code) === e;
    return all;
  }
  const FGRP = [['bt', 'Loại hình', e => e.project.building_type_code, v => BT.get(v) || v], ['wt', 'Loại công việc', e => e.project.work_type, v => WT.get(v) || v],
    ['dc', 'Loại dữ liệu', e => e.estimate.data_class, v => `${v} · ${DC.get(v) || ''}`], ['st', 'Giai đoạn', e => e.estimate.stage, v => ST.get(v) || v], ['pv', 'Tỉnh / TP', e => e.project.province || '', v => v || '(trống)']];
  function filtered(all, skip) {
    const f = S.f, q = N.norm(f.q);
    return all.filter(e => {
      if (S.best && !e.best) return false;
      for (const [k, , get] of FGRP) if (k !== skip && f[k].size && !f[k].has(String(get(e) || ''))) return false;
      if (q && !N.norm(e.project.code + ' ' + e.project.name).includes(q)) return false;
      if (f.yFrom && !(e.year >= f.yFrom)) return false;
      if (f.yTo && !(e.year <= f.yTo)) return false;
      const g = e.estimate.gfa;
      if (f.gMin && !(g >= f.gMin)) return false;
      if (f.gMax && !(g <= f.gMax)) return false;
      return true;
    });
  }
  function factorOf(e) {
    const t = N.timeFactor(e.year, S.target, S.index), fx = e.estimate.currency && e.estimate.currency !== 'VND' ? (e.estimate.fx_rate || null) : 1;
    return { f: fx === null ? null : t.f * fx, ok: t.ok, fx: fx !== null };
  }
  function renderLookup() {
    const all = allEntries();
    const years = all.map(e => e.year).filter(Boolean);
    const yMax = Math.max(new Date().getFullYear(), ...years), yMin = Math.min(yMax - 5, ...years);
    if (!S.targetUser) S.target = yMax;   // mặc định quy về năm hiện tại (hoặc năm giá mới nhất nếu sau năm nay)
    $('#cp-target').innerHTML = Array.from({ length: yMax - yMin + 1 }, (_, i) => yMax - i).map(y => `<option${y === S.target ? ' selected' : ''}>${y}</option>`).join('');
    $('#cp-index').textContent = S.index ? `quy đổi theo ${S.indexSrc}` : 'chưa có chỉ số giá: giữ nguyên giá theo năm của từng cost plan';
    // bộ lọc: đếm theo các bộ lọc còn lại
    $('#cp-filters').innerHTML = FGRP.map(([k, label, get, show]) => {
      const cnt = new Map(); for (const e of filtered(all, k)) { const v = String(get(e) || ''); cnt.set(v, (cnt.get(v) || 0) + 1); }
      for (const v of S.f[k]) if (!cnt.has(v)) cnt.set(v, 0);
      if (!cnt.size) return '';
      return `<div class="fgrp"><b>${label}</b>` + [...cnt].sort((a, b) => b[1] - a[1]).map(([v, n]) => `<button class="fchip${S.f[k].has(v) ? ' on' : ''}" data-k="${k}" data-v="${esc(v)}">${esc(show(v))}<i>${n}</i></button>`).join('') + '</div>';
    }).join('');
    const list = filtered(all);
    S.shown = list;
    for (const k of [...S.cmp]) if (!list.some(e => e.key === k)) S.cmp.delete(k);
    $('#cp-count').textContent = all.length ? `${NF.format(list.length)} / ${NF.format(all.length)} cost plan${S.best ? ' (mỗi dự án 1 bản tốt nhất)' : ''} · đánh dấu ☑ để so sánh từng dự án (tối đa ${MAX_CMP})`
      : (S.cloud === false ? 'Chưa có dữ liệu: CSDL chưa đọc được (xem dòng trạng thái); vẫn mở được file cost plan .json.' : 'Chưa có cost plan nào. Lưu từ thẻ "Phân loại BOQ" hoặc mở file .json.');
    const rows = list.map(e => {
      const { f } = factorOf(e), s = e.sum, g = e.estimate.gfa;
      const per = v => (f !== null && g > 0 ? fmt(v * f / g) : '');
      return `<tr class="click" data-key="${esc(e.key)}"><td><input type="checkbox" data-cmp${S.cmp.has(e.key) ? ' checked' : ''}></td>
        <td class="desc"><b>${esc(e.project.name)}</b><div class="meta">${esc(e.project.code)} · ${esc(BT.get(e.project.building_type_code) || e.project.building_type_code)}${e.project.province ? ' · ' + esc(e.project.province) : ''}</div></td>
        <td>${esc(ST.get(e.estimate.stage) || e.estimate.stage || '')}</td><td><span class="badge" title="${esc(DC.get(e.estimate.data_class) || '')}">${esc(e.estimate.data_class || '')}</span></td>
        <td class="num">${e.year || ''}</td><td class="num">${fmt(g)}</td><td class="num">${per(s.AB)}</td><td class="num">${per(s.M)}</td><td class="num">${fmt(s.M)}</td>
        <td class="num">${s.unclassified ? `<span class="badge chua">${fmt(s.unclassified)}</span>` : ''}</td>
        <td>${e.src === 'db' ? `<span class="badge db">CSDL v${e.version}</span>` : `<span class="badge" title="${esc(e.file)}">file</span>`}${e.best ? '' : ' <span class="small muted">bản phụ</span>'}</td></tr>`;
    }).join('');
    $('#cp-list').innerHTML = `<thead><tr><th>☑</th><th>Dự án</th><th>Giai đoạn</th><th>Loại DL</th><th class="num">Năm giá</th><th class="num">GFA (m²)</th><th class="num">G0–8 đ/m²</th><th class="num">M đ/m²</th><th class="num">M (đ)</th><th class="num">Chưa phân loại</th><th>Nguồn</th></tr></thead><tbody>${rows}</tbody>`;
    renderBench();
  }
  function onListClick(e) {
    const tr = e.target.closest('tr[data-key]'); if (!tr) return;
    const en = S.shown.find(x => x.key === tr.dataset.key); if (!en) return;
    if (e.target.matches('[data-cmp]')) {
      if (e.target.checked) { if (S.cmp.size >= MAX_CMP) { e.target.checked = false; msg(`So sánh tối đa ${MAX_CMP} dự án.`, 'err'); return; } S.cmp.add(en.key); } else S.cmp.delete(en.key);
      renderBench(); return;
    }
    openDetail(en);
  }
  function benchData() {
    const ent = (S.shown || []).map(e => ({ e, ...factorOf(e) })).filter(x => x.f !== null && x.e.estimate.gfa > 0);
    const cmp = ent.filter(x => S.cmp.has(x.e.key));
    const rows = N.benchmark(ent.map(x => ({ key: x.e.key, gfa: x.e.estimate.gfa, f: x.f, sum: x.e.sum })));
    const idx = cmp.map(x => ent.indexOf(x));
    return { ent, cmp, rows, idx };
  }
  function renderBench() {
    const { ent, cmp, rows, idx } = benchData();
    const gan = ent.filter(x => x.ok === 'gan').length, khong = ent.filter(x => x.ok === false && x.e.year !== S.target).length, noGfa = (S.shown || []).length - ent.length;
    $('#cp-bm-sub').textContent = ent.length ? `· ${ent.length} cost plan · đ/m² GFA, quy về ${S.target}` + (gan ? ` · ${gan} bản dùng chỉ số năm gần nhất` : '') + (khong ? ` · ${khong} bản chưa quy đổi được` : '') + (noGfa ? ` · ${noGfa} bản thiếu GFA / tỷ giá, không tính` : '') : '';
    if (!rows.length) { $('#cp-bm').innerHTML = '<tbody><tr><td class="muted">Chưa có cost plan nào thỏa bộ lọc.</td></tr></tbody>'; return; }
    const head = `<thead><tr><th>NRM1 <button class="link small" id="cp-open-all">${S.open.size < N.GROUPS.length ? 'mở tất cả' : 'thu gọn'}</button></th><th class="num">n</th><th class="num">Min</th><th class="num">P25</th><th class="num">Trung vị</th><th class="num">P75</th><th class="num">Max</th><th class="num">TV % G0–8</th>`
      + cmp.map(x => `<th class="num" title="${esc(x.e.project.name)}">${esc(x.e.project.code)}</th>`).join('') + '</tr></thead>';
    const body = rows.filter(r => r.kind !== 'el' || S.open.has(r.group)).map(r => {
      const st = r.stats, cls = r.kind === 'sum' ? 'sum' : r.kind === 'group' ? 'grp' : 'el';
      const lab = r.kind === 'group' ? `<span data-g="${r.group}">${S.open.has(r.group) ? '▾' : '▸'} ${esc(r.label)}</span>` : esc(r.label);
      const cells = idx.map(i => { const v = r.values[i]; const out = isNum(v) && st.n >= 4 && (v > st.p75 || v < st.p25); return `<td class="num cmp${out ? ' out' : ''}">${fmt(v)}</td>`; }).join('');
      return `<tr class="${cls}"><td>${lab}</td><td class="num">${st.n}</td><td class="num">${fmt(st.min)}</td><td class="num">${fmt(st.p25)}</td><td class="num"><b>${fmt(st.med)}</b></td><td class="num">${fmt(st.p75)}</td><td class="num">${fmt(st.max)}</td><td class="num">${pct(r.shareMed)}</td>${cells}</tr>`;
    }).join('');
    $('#cp-bm').innerHTML = head + '<tbody>' + body + '</tbody>';
  }

  /* ---------- Ngăn chi tiết một cost plan ---------- */
  const SUM_ROWS = [['A', 'Công tác chuẩn bị đặc biệt (G0)'], ['B', 'Công trình (G1–8)'], ['C', 'Prelims (G9)'], ['D', 'Cộng A + B + C', 1], ['E', 'OH&P (G10)'], ['F', 'Works cost (D + E)', 1],
    ['G', 'Tư vấn, thiết kế (G11)'], ['H', 'Chi phí khác (G12)'], ['I', 'Base cost (F + G + H)', 1], ['J', 'Dự phòng rủi ro (G13)'], ['K', 'Cost limit chưa trượt giá (I + J)', 1], ['L', 'Trượt giá (G14)'], ['M', 'Tổng dự báo (K + L)', 1]];
  function summaryHtml(s, gfa) {
    return '<table><thead><tr><th>NRM1</th><th>Nội dung</th><th class="num">Thành tiền</th><th class="num">đ/m² GFA</th><th class="num">% M</th></tr></thead><tbody>'
      + SUM_ROWS.map(([k, t, b]) => `<tr${b ? ' class="sum"' : ''}><td>${k}</td><td>${t}</td><td class="num">${fmt(s[k])}</td><td class="num">${gfa > 0 ? fmt(s[k] / gfa) : ''}</td><td class="num">${s.M ? pct(s[k] / s.M) : ''}</td></tr>`).join('')
      + (s.unclassified ? `<tr><td></td><td><span class="badge chua">Chưa phân loại</span> (chưa vào A → M)</td><td class="num">${fmt(s.unclassified)}</td><td></td><td></td></tr>` : '')
      + (s.excluded ? `<tr><td></td><td class="muted">Dòng loại trừ (thuế), không vào A → M</td><td class="num muted">${fmt(s.excluded)}</td><td></td><td></td></tr>` : '')
      + '</tbody></table>';
  }
  function elementsHtml(s) {
    return '<table><thead><tr><th>Element</th><th class="num">Thành tiền</th><th class="num">đ/m² GFA</th><th class="num">% G0–8</th><th class="num">Số dòng</th></tr></thead><tbody>'
      + N.GROUPS.map(g => { const els = s.elements.filter(e => e.group === g.no); if (!els.length) return ''; return `<tr class="grp"><td>G${g.no} · ${esc(g.vi)}</td><td class="num">${fmt(s.groups[g.no])}</td><td class="num">${s.gfa ? fmt(s.groups[g.no] / s.gfa) : ''}</td><td class="num">${g.no <= 8 && s.AB ? pct(s.groups[g.no] / s.AB) : ''}</td><td></td></tr>`
        + els.map(e => `<tr class="el"><td>${e.code} · ${esc(e.name)}</td><td class="num">${fmt(e.amount)}</td><td class="num">${fmt(e.perM2)}</td><td class="num">${pct(e.shareAB)}</td><td class="num">${e.n}</td></tr>`).join(''); }).join('') + '</tbody></table>';
  }
  function openDetail(en) {
    S.drawer = { en, lines: en.src === 'db' ? null : en.lines || [], dirty: new Map(), f: 'all' };
    $('#cp-d-title').textContent = `${en.project.name} (${en.project.code})${en.src === 'db' ? ' · phiên bản ' + en.version : ''}`;
    renderDrawer();
    $('#cp-drawer').hidden = false;
  }
  function renderDrawer() {
    const d = S.drawer; if (!d) return;
    const en = d.en, e = en.estimate, s = en.sum, area = (k, u = 'm²') => (isNum(e[k]) ? `${fmt(e[k])} ${u}` : '—');
    const info = `<dl><dt>Loại hình / công việc</dt><dd>${esc(BT.get(en.project.building_type_code) || '')} · ${esc(WT.get(en.project.work_type) || '')}</dd>
      <dt>Tỉnh / vùng</dt><dd>${esc([en.project.province, en.project.region].filter(Boolean).join(' · ') || '—')}</dd>
      <dt>Giai đoạn · loại dữ liệu</dt><dd>${esc(ST.get(e.stage) || e.stage || '')} · ${esc(e.data_class || '')} (${esc(DC.get(e.data_class) || '')})${e.aace_class ? ' · AACE class ' + e.aace_class : ''}</dd>
      <dt>Thời điểm giá · tiền tệ</dt><dd>${esc(N.parseBaseDate(e.cost_base_date) ? N.parseBaseDate(e.cost_base_date).slice(0, 7) : '—')} · ${esc(e.currency || 'VND')}${e.fx_rate ? ' (tỷ giá ' + fmtQ(e.fx_rate) + ')' : ''}</dd>
      <dt>Đơn giá đã gồm</dt><dd>${esc((e.rates_include || []).map(x => ({ prelims: 'chi phí chung (prelims)', ohp: 'OH&P', vat: 'VAT' }[x] || x)).join(', ') || 'chưa gồm prelims, OH&P, VAT')}</dd>
      <dt>GFA · hầm · mặt dựng · mái</dt><dd>${area('gfa')} · ${area('basement_area')} · ${area('facade_area')} · ${area('roof_area')}</dd>
      <dt>Nguồn</dt><dd>${esc(e.source_kind === 'skill_json' ? 'Cost plan lập bằng skill' : 'BOQ dạng NRM2')}${e.source_file ? ' · ' + esc(e.source_file) : ''}${en.file ? ' · file ' + esc(en.file) : ''}</dd></dl>`;
    const metrics = '<table><thead><tr><th>Chỉ số</th><th class="num">Giá trị</th><th class="num">Mẫu số</th></tr></thead><tbody>' + s.metrics.filter(m => isNum(m.value)).map(m => `<tr><td>${esc(m.label)}</td><td class="num">${fmt(m.value)}</td><td class="num">${fmt(m.denominator)}</td></tr>`).join('') + '</tbody></table>';
    let lines = '';
    if (en.src === 'db' && d.lines === null) lines = en.nLines ? `<button class="btn" data-act="lines">Xem ${NF.format(en.nLines)} dòng BOQ</button>` : '<p class="muted small">Cost plan không có dòng BOQ (nhập từ skill / elemental).</p>';
    else if (d.lines && d.lines.length) {
      const list = d.lines.filter(l => d.f === 'all' || (d.f === 'xem' ? !l.excluded && (!l.nrm1_code || l.confidence === 'thap') : d.f === l.nrm1_code));
      const els = [...new Set(d.lines.map(l => l.nrm1_code).filter(Boolean))].sort((a, b) => N.EL.get(a).sort - N.EL.get(b).sort);
      lines = `<div class="cp-bar small"><select data-act="dfilter"><option value="all">Tất cả ${d.lines.length} dòng</option><option value="xem"${d.f === 'xem' ? ' selected' : ''}>Cần xem</option>${els.map(c => `<option value="${c}"${d.f === c ? ' selected' : ''}>${c} · ${esc(elName(c))}</option>`).join('')}</select>
        ${en.src === 'db' ? `<button class="btn primary sm" data-act="save-lines"${d.dirty.size ? '' : ' disabled'}>Lưu ${d.dirty.size || ''} thay đổi phân loại</button>` : ''}</div>`
        + `<div class="tbl-wrap cp-lines">${linesTable(list.slice(0, 1000), en.src === 'db', null)}</div>` + (list.length > 1000 ? `<p class="small muted">Hiện 1.000 / ${NF.format(list.length)} dòng — lọc theo element để xem tiếp.</p>` : '');
    }
    $('#cp-d-body').innerHTML = info
      + `<div class="cp-bar"><button class="btn" data-act="xlsx">Xuất Excel</button><button class="btn" data-act="json">Xuất JSON</button><button class="btn" data-act="edit">Phân loại lại / lưu phiên bản mới</button>`
      + (en.src === 'db' ? '<button class="btn" data-act="del">Xóa phiên bản</button>' : '<button class="btn" data-act="drop">Bỏ khỏi danh sách</button>') + '</div>'
      + '<h3>Tổng hợp NRM1</h3>' + summaryHtml(s, e.gfa) + '<h3>Theo element</h3>' + elementsHtml(s) + '<h3>Chỉ số</h3>' + metrics + '<h3>Dòng BOQ</h3>' + lines;
  }
  async function fullEstimate(en) {   // estimate đầy đủ (dòng BOQ + item) để xuất / phân loại lại
    if (en.src !== 'db') return en.est;
    const Cl = await cloud();
    const [lines, items, packages, sources] = await Promise.all([
      S.drawer && S.drawer.en === en && S.drawer.lines ? S.drawer.lines : getAll(Cl, `cp_boq_line?select=*&estimate_id=eq.${en.id}&order=line_no.asc`),
      getAll(Cl, `cp_item?select=*&estimate_id=eq.${en.id}&order=id.asc`), getAll(Cl, `cp_package?select=*&estimate_id=eq.${en.id}`), getAll(Cl, `cp_source?select=*&estimate_id=eq.${en.id}`)]);
    const strip = (rows, ks) => rows.map(r => { const o = { ...r }; for (const k of ks) delete o[k]; return o; });
    const e = { ...en.estimate };
    for (const k of Object.keys(e)) if (!['label', 'stage', 'data_class', 'perspective', 'aace_class', 'cost_base_date', 'currency', 'fx_rate', 'rates_include', 'gfa', 'cfa', 'nfa', 'site_area', 'basement_area', 'above_ground_gfa', 'facade_area', 'roof_area', 'external_works_area', 'units', 'unit_name', 'basement_floors', 'above_ground_floors', 'building_height_m', 'source_kind', 'source_file', 'note'].includes(k)) delete e[k];
    return { project: { ...en.project }, estimate: e, lines: strip(lines, ['estimate_id']).map(l => ({ ...l, qty: l.qty === null ? null : +l.qty, rate: l.rate === null ? null : +l.rate, amount: l.amount === null ? null : +l.amount })),
      items: strip(items, ['id', 'estimate_id']).map(i => ({ ...i, amount: +i.amount })), packages: strip(packages, ['estimate_id']), sources: strip(sources, ['estimate_id']) };
  }
  async function onDrawerClick(e) {
    const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'SELECT') return;
    const d = S.drawer, en = d.en;
    try {
      if (b.dataset.act === 'lines') { b.disabled = true; const Cl = await cloud(); d.lines = (await getAll(Cl, `cp_boq_line?select=*&estimate_id=eq.${en.id}&order=line_no.asc`)).map(l => ({ ...l, qty: l.qty === null ? null : +l.qty, rate: l.rate === null ? null : +l.rate, amount: l.amount === null ? null : +l.amount })); renderDrawer(); }
      else if (b.dataset.act === 'xlsx') { const est = await fullEstimate(en); exportEstimate(est, N.summarize(est)); }
      else if (b.dataset.act === 'json') exportJson(await fullEstimate(en));
      else if (b.dataset.act === 'edit') { const est = await fullEstimate(en); est.lines.forEach((l, i) => { l.line_no = i + 1; }); S.wbs = []; S.manual = new Map(); S.cur = est; $('#cp-n-boq').textContent = ''; $('#cp-n-skill').textContent = `${en.project.code}${en.version ? ' v' + en.version : ''}`; $('#cp-drawer').hidden = true; tab('phan-loai'); renderAll(); }
      else if (b.dataset.act === 'drop') { S.files = S.files.filter(x => x !== en); $('#cp-drawer').hidden = true; renderLookup(); }
      else if (b.dataset.act === 'del') {
        if (!confirm(`Xóa phiên bản ${en.version} của dự án ${en.project.code} khỏi CSDL Cost Plan? Dòng BOQ, item, gói, nguồn của phiên bản này bị xóa theo.`)) return;
        const Cl = await cloud(); await Cl.api('cp_estimate?id=eq.' + encodeURIComponent(en.id), { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        $('#cp-drawer').hidden = true; msg(`Đã xóa phiên bản ${en.version} của ${en.project.code}.`, 'ok'); await loadDb();
      } else if (b.dataset.act === 'save-lines') {
        b.disabled = true;
        const Cl = await cloud(), ch = [...d.dirty.values()];
        for (const l of ch) await Cl.api('cp_boq_line?id=eq.' + l.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ nrm1_code: l.nrm1_code, nrm1_how: l.nrm1_how, confidence: l.confidence, excluded: l.excluded }) });
        const learn = ch.filter(l => l.nrm1_code).map(l => ({ desc_key: N.descKey(l.description), description: l.description, unit: l.unit, nrm2_code: l.nrm2_code, nrm1_code: l.nrm1_code }));
        const uniq = [...new Map(learn.map(x => [x.desc_key, x])).values()];
        if (uniq.length) await Cl.api('cp_class_learn', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(uniq) });
        msg(`Đã lưu ${ch.length} thay đổi phân loại của ${en.project.code}; ${uniq.length} mô tả được ghi vào dữ liệu học.`, 'ok');
        const keep = d.lines; await loadDb();
        const again = S.db.find(x => x.id === en.id); if (again) { S.drawer = { en: again, lines: keep, dirty: new Map(), f: d.f }; renderDrawer(); }
      }
    } catch (x) { b.disabled = false; msg(loiCloud(x), 'err'); }
  }
  function onDrawerEdit(e) {
    const d = S.drawer; if (!d) return;
    if (e.target.matches('[data-act="dfilter"]')) { d.f = e.target.value; renderDrawer(); return; }
    const inp = e.target.closest('input.el-in'); if (!inp) return;
    const l = d.lines.find(x => String(x.line_no) === inp.dataset.line); if (!l) return;
    const v = inp.value.trim();
    if (v && !N.EL.has(v)) { inp.classList.add('bad'); return; }
    N.setNrm1(l, v || null); d.dirty.set(l.line_no, l);
    const b = $('[data-act="save-lines"]', $('#cp-d-body')); if (b) { b.disabled = false; b.textContent = `Lưu ${d.dirty.size} thay đổi phân loại`; }
    inp.classList.remove('bad'); inp.classList.add('qs');
    const nm = inp.nextElementSibling; if (nm) nm.textContent = elName(v);
  }

  /* ---------- Phân loại BOQ ---------- */
  const SUMMARY_SHEET = /(^| )(tong hop|summary|tom tat|bia|cover|tong cong|muc luc)( |$)/;
  async function loadBoq(files) {
    files = files.filter(f => /\.xls[xm]$/i.test(f.name));
    if (!files.length) return;
    msg('Đang đọc BOQ…');
    try {
      const wbs = [];
      for (const f of files) {
        const wb = await XLSXIO.read(await f.arrayBuffer()), sheets = [];
        wb.sheets.forEach((sh, si) => {
          if (sh.state !== 'visible' || /^(TK|DX)_/.test(sh.name)) return;
          const grid = wb.grid(si), det = DXG.detectColumns(grid);
          const lines = det ? DXG.extractLines(grid, det, sh.name) : [];
          const nItem = lines.filter(l => l.kind === 'item').length;
          sheets.push({ name: sh.name, grid, det, lines, nItem, nrm2Col: det ? N.findNrm2Col(grid, det) : -1, include: nItem > 0 && !SUMMARY_SHEET.test(N.norm(sh.name)) });
        });
        wbs.push({ fileName: f.name, sheets });
      }
      S.wbs = wbs; S.manual = new Map();
      const first = files[0].name.replace(/\.[a-z]+$/i, ''), m = /^\d{4}[_\- ]([^_]+)_/.exec(first);   // quy ước 2026_MãDA_NRM2…_HạngMục_Vendor
      const keep = S.cur && S.cur.project && S.cur.project.code ? S.cur : null;
      S.cur = { project: keep ? keep.project : { code: m ? m[1] : '', name: '', building_type_code: '', work_type: 'new', province: '', region: '' },
        estimate: keep ? { ...keep.estimate, source_kind: 'boq_nrm2', source_file: files.map(f => f.name).join('; ').slice(0, 500) }
          : { stage: 'Tender', data_class: 'DT', perspective: 'contractor_db', cost_base_date: new Date().toISOString().slice(0, 7) + '-01', currency: 'VND', rates_include: [], source_kind: 'boq_nrm2', source_file: files.map(f => f.name).join('; ').slice(0, 500) },
        lines: [], items: [], packages: [], sources: [] };
      $('#cp-n-boq').textContent = files.map(f => f.name).join(', '); $('#cp-n-skill').textContent = '';
      reclassify();
      const n = S.cur.lines.length;
      msg(n ? `Đã đọc ${files.length} file, ${NF.format(n)} dòng hạng mục. Kiểm tra sheet được dùng, điền thông tin dự án (bước 2) và rà dòng cần xem (bước 3).` : 'Không tìm thấy dòng hạng mục nào (cần bảng có cột Mô tả và Đơn vị / Khối lượng).', n ? 'ok' : 'err');
    } catch (e) { console.error(e); msg('Không đọc được BOQ: ' + (e.message || e), 'err'); }
  }
  async function importJson(f) {
    try {
      const est = parseJson(JSON.parse(await f.text()));
      est.lines.forEach((l, i) => { l.line_no = i + 1; });
      S.wbs = []; S.manual = new Map(); S.cur = est;
      $('#cp-n-skill').textContent = f.name; $('#cp-n-boq').textContent = '';
      renderAll();
      msg(`Đã nhập ${f.name}: ${est.lines.length ? NF.format(est.lines.length) + ' dòng BOQ, ' : ''}${NF.format(est.items.length)} dòng elemental. Kiểm tra thông tin dự án rồi lưu.`, 'ok');
    } catch (e) { msg(`Không nhập được ${f.name}: ${e.message || e}`, 'err'); }
  }
  const lineKey = l => `${l.file || ''}|${l.sheet || ''}|${l.row_no || l.line_no}`;
  function reclassify() {
    if (!S.cur) return;
    if (S.wbs.length) {
      const opts = { learn: S.learn, codeIsNrm2: S.codeIsNrm2, workType: S.cur.project.work_type, perspective: S.cur.estimate.perspective };
      const lines = [];
      for (const w of S.wbs) for (const l of N.classifyBoq(w.sheets, { ...opts, fileName: w.fileName })) lines.push({ ...l, file: S.wbs.length > 1 ? w.fileName : undefined });
      lines.forEach((l, i) => { l.line_no = i + 1; const m = S.manual.get(lineKey(l)); if (m !== undefined) N.setNrm1(l, m); });
      S.cur.lines = lines;
    }
    S.view.sel.clear(); S.view.shown = PAGE;
    renderAll();
  }
  function renderAll() {
    $('#cp-step-info').hidden = $('#cp-step-res').hidden = !S.cur;
    renderSheets(); renderForm(); renderResult();
  }
  function renderSheets() {
    if (!S.wbs.length) { $('#cp-sheets').innerHTML = ''; return; }
    const colTxt = sh => { if (!sh.det) return '<span class="badge chua">không nhận ra bảng</span>'; const c = sh.det.cols, C = XLSXIO.colName; return ['desc:Mô tả', 'unit:ĐV', 'qty:KL', 'rate:Đơn giá', 'amount:Thành tiền'].map(x => { const [k, t] = x.split(':'); return c[k] !== undefined ? `${t} ${C(c[k])}` : `<s>${t}</s>`; }).join(' · ') + (sh.nrm2Col >= 0 ? ` · <b>NRM2 ${C(sh.nrm2Col)}</b>` : ''); };
    $('#cp-sheets').innerHTML = '<table><thead><tr><th>Dùng</th><th>File · sheet</th><th class="num">Dòng hạng mục</th><th>Cột nhận diện</th></tr></thead><tbody>'
      + S.wbs.map((w, wi) => w.sheets.map((sh, si) => `<tr><td><input type="checkbox" data-w="${wi}" data-s="${si}"${sh.include ? ' checked' : ''}${sh.nItem ? '' : ' disabled'}></td><td>${S.wbs.length > 1 ? esc(w.fileName) + ' · ' : ''}<b>${esc(sh.name)}</b>${SUMMARY_SHEET.test(N.norm(sh.name)) ? ' <span class="small muted">(bảng tổng hợp: mặc định không dùng để tránh cộng trùng)</span>' : ''}</td><td class="num">${NF.format(sh.nItem)}</td><td class="small">${colTxt(sh)}</td></tr>`).join('')).join('') + '</tbody></table>';
  }
  const AREAS = [['gfa', 'GFA — tổng diện tích sàn (m²)', 1], ['basement_area', 'Diện tích sàn hầm (m²)'], ['above_ground_gfa', 'Diện tích sàn nổi (m²)'], ['facade_area', 'Diện tích mặt dựng (m²)'],
    ['roof_area', 'Diện tích mái (m²)'], ['external_works_area', 'Diện tích ngoài nhà (m²)'], ['site_area', 'Diện tích khu đất (m²)'], ['above_ground_floors', 'Số tầng nổi'], ['basement_floors', 'Số tầng hầm'], ['units', 'Số đơn vị (căn / phòng / giường…)'], ['unit_name', 'Tên đơn vị']];
  function renderForm() {
    if (!S.cur) return;
    const p = S.cur.project, e = S.cur.estimate, opt = (list, v, blank) => (blank ? `<option value="">${blank}</option>` : '') + list.map(([k, t]) => `<option value="${esc(k)}"${String(v || '') === k ? ' selected' : ''}>${esc(t)}</option>`).join('');
    const codes = [...new Map(S.db.map(x => [x.project.code, x.project])).values()], provs = [...new Set(S.db.map(x => x.project.province).filter(Boolean))];
    const month = (N.parseBaseDate(e.cost_base_date) || '').slice(0, 7);
    const inc = new Set(e.rates_include || []);
    $('#cp-form').innerHTML = `
      <label class="req"><span>Mã dự án</span><input data-p="code" list="cp-codes" value="${esc(p.code)}" maxlength="60"></label>
      <label class="req wide"><span>Tên dự án</span><input data-p="name" value="${esc(p.name)}" maxlength="200"></label>
      <label class="req"><span>Loại hình công trình</span><select data-p="building_type_code">${opt(N.BUILDING_TYPES.map(([k, t]) => [k, k + ' · ' + t]), p.building_type_code, '— chọn —')}</select></label>
      <label><span>Loại công việc</span><select data-p="work_type">${opt(N.WORK_TYPES, p.work_type)}</select></label>
      <label><span>Tỉnh / TP</span><input data-p="province" list="cp-provs" value="${esc(p.province || '')}" maxlength="100"></label>
      <label><span>Vùng</span><input data-p="region" value="${esc(p.region || '')}" maxlength="100" placeholder="Miền Bắc / Trung / Nam"></label>
      <label><span>Giai đoạn</span><select data-e="stage">${opt(N.STAGES.map(([k, t]) => [k, t + ' (' + k + ')']), e.stage)}</select></label>
      <label><span>Loại dữ liệu</span><select data-e="data_class">${opt(N.DATA_CLASSES.map(([k, t]) => [k, k + ' · ' + t]), e.data_class)}</select></label>
      <label><span>Góc nhìn</span><select data-e="perspective">${opt([['contractor_db', 'Nhà thầu (D&B / chào giá)'], ['employer', 'Chủ đầu tư']], e.perspective)}</select></label>
      <label><span>AACE class</span><select data-e="aace_class">${opt([['1', 'Class 1'], ['2', 'Class 2'], ['3', 'Class 3'], ['4', 'Class 4'], ['5', 'Class 5']], e.aace_class, '—')}</select></label>
      <label class="req"><span>Thời điểm cơ sở giá</span><input type="month" data-e="cost_base_date" value="${esc(month)}"></label>
      <label><span>Tiền tệ</span><input data-e="currency" value="${esc(e.currency || 'VND')}" maxlength="3"></label>
      ${e.currency && e.currency !== 'VND' ? `<label><span>Tỷ giá quy về VND</span><input data-e="fx_rate" inputmode="decimal" value="${esc(e.fx_rate ?? '')}"></label>` : ''}
      <label class="wide"><span>Nhãn phiên bản</span><input data-e="label" value="${esc(e.label || '')}" maxlength="200" placeholder="vd Giá chào lần 2, sau đàm phán"></label>
      ${AREAS.map(([k, t, req]) => `<label${req ? ' class="req"' : ''}><span>${t}</span><input data-e="${k}" ${k === 'unit_name' ? '' : 'inputmode="decimal"'} value="${esc(k === 'unit_name' ? e[k] || '' : isNum(e[k]) ? String(e[k]).replace('.', ',') : '')}"></label>`).join('')}
      <fieldset><span>Đơn giá BOQ <b>đã gồm</b>:</span>
        <label class="chk"><input type="checkbox" data-inc="prelims"${inc.has('prelims') ? ' checked' : ''}> Chi phí chung (prelims)</label>
        <label class="chk"><input type="checkbox" data-inc="ohp"${inc.has('ohp') ? ' checked' : ''}> Quản lý phí &amp; lợi nhuận (OH&amp;P)</label>
        <label class="chk"><input type="checkbox" data-inc="vat"${inc.has('vat') ? ' checked' : ''}> VAT</label>
        <span class="small muted">Để so sánh cùng phạm vi giữa các dự án (G9, G10 bằng 0 vì đã nằm trong đơn giá).</span></fieldset>
      <label class="wide"><span>Ghi chú</span><input data-e="note" value="${esc(e.note || '')}"></label>
      <datalist id="cp-codes">${codes.map(x => `<option value="${esc(x.code)}">${esc(x.name)}</option>`).join('')}</datalist>
      <datalist id="cp-provs">${provs.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
  }
  let formT = null;
  function onForm(ev) {
    const t = ev.target, p = S.cur && S.cur.project, e = S.cur && S.cur.estimate;
    if (!p) return;
    if (t.dataset.p) {
      p[t.dataset.p] = t.value;
      if (t.dataset.p === 'code' && ev.type === 'change') {   // chọn dự án đã có: điền sẵn thông tin dự án
        const x = S.db.find(y => y.project.code === t.value.trim());
        if (x && !p.name) { Object.assign(p, { name: x.project.name, building_type_code: x.project.building_type_code, work_type: x.project.work_type, province: x.project.province || '', region: x.project.region || '' }); renderForm(); }
      }
      if (t.dataset.p === 'work_type' && ev.type === 'change') return reclassify();
    } else if (t.dataset.e) {
      const k = t.dataset.e;
      if (k === 'cost_base_date') e[k] = t.value ? t.value + '-01' : '';
      else if (['label', 'stage', 'data_class', 'perspective', 'currency', 'note', 'unit_name'].includes(k)) e[k] = k === 'currency' ? t.value.toUpperCase() : t.value;
      else if (k === 'aace_class') e[k] = t.value ? +t.value : null;
      else e[k] = toNum(t.value);
      if (k === 'perspective' && ev.type === 'change') return reclassify();
      if (k === 'currency' && ev.type === 'change') renderForm();
    } else if (t.dataset.inc) {
      const s = new Set(e.rates_include || []); t.checked ? s.add(t.dataset.inc) : s.delete(t.dataset.inc); e.rates_include = [...s];
    } else return;
    clearTimeout(formT); formT = setTimeout(renderResult, 200);
  }
  function filteredLines() {
    const v = S.view, L = S.cur ? S.cur.lines : [];
    return L.filter(l => {
      if (v.f === 'xem' && (l.excluded || (l.nrm1_code && l.confidence !== 'thap'))) return false;
      if (v.f === 'chua' && (l.excluded || l.nrm1_code)) return false;
      if (v.f === 'qs' && l.nrm1_how !== 'qs') return false;
      if (v.f === 'loai' && !l.excluded) return false;
      if (v.el === '-' ? l.nrm1_code : v.el && l.nrm1_code !== v.el) return false;
      if (v.q && !N.norm(l.description).includes(v.q)) return false;
      return true;
    });
  }
  function renderResult() {
    if (!S.cur) return;
    const s = N.summarize(S.cur), L = S.cur.lines, e = S.cur.estimate;
    const nUnc = L.filter(l => !l.excluded && !l.nrm1_code).length, nLow = L.filter(l => !l.excluded && l.nrm1_code && l.confidence === 'thap').length, nQs = L.filter(l => l.nrm1_how === 'qs').length;
    const tot = s.conf.cao + s.conf.tb + s.conf.thap + s.unclassified;
    $('#cp-kpis').innerHTML = [
      [L.length ? NF.format(L.length) : NF.format(S.cur.items.length), L.length ? 'dòng BOQ' : 'dòng elemental (không có dòng BOQ)'],
      [fmt(s.M), 'Tổng M (đ) — chưa gồm dòng chưa phân loại'],
      [e.gfa > 0 ? fmt(s.AB / e.gfa) : '—', 'G0–8 đ/m² GFA' + (e.gfa > 0 ? '' : ' (nhập GFA)')],
      [tot ? pct(s.conf.cao / tot) : '—', 'thành tiền phân loại độ tin cậy cao'],
      [tot ? pct(s.conf.tb / tot) : '—', 'độ tin cậy trung bình'],
      [NF.format(nLow), 'dòng độ tin cậy thấp — nên rà', nLow > 0],
      [NF.format(nUnc), `dòng chưa phân loại (${fmt(s.unclassified)} đ)`, nUnc > 0],
      [NF.format(nQs), 'dòng QS đã chọn (sẽ ghi vào dữ liệu học)'],
      ...(s.excluded ? [[fmt(s.excluded), 'thành tiền dòng thuế (loại trừ)']] : []),
    ].map(([v, t, w]) => `<div class="kpi${w ? ' warn' : ''}"><b>${v}</b><span>${t}</span></div>`).join('');
    $('#cp-sum').innerHTML = summaryHtml(s, e.gfa) + elementsHtml(s);
    renderLines();
    const err = N.validate(S.cur);
    $('#cp-save').disabled = S.cloud === false;
    $('#cp-save-st').textContent = S.cloud === false ? 'Chưa kết nối CSDL Cost Plan: vẫn xuất Excel / JSON được.' : err.length ? 'Cần bổ sung: ' + err.join(' ') : '';
  }
  function linesTable(list, editable, sel) {
    const head = `<thead><tr>${sel ? '<th><input type="checkbox" data-all></th>' : ''}<th>Sheet · dòng</th><th>Mã</th><th>Mô tả</th><th>ĐV</th><th class="num">KL</th><th class="num">Thành tiền</th><th>NRM2</th><th>Element NRM1</th><th>Tin cậy</th></tr></thead>`;
    const rows = list.map(l => {
      const a = N.amountOf(l), how1 = N.NRM1_HOW[l.nrm1_how] || '', how2 = N.NRM2_HOW[l.nrm2_how] || '';
      return `<tr>${sel ? `<td><input type="checkbox" data-sel="${l.line_no}"${sel.has(l.line_no) ? ' checked' : ''}></td>` : ''}
        <td class="small">${esc(l.sheet || '')} · ${l.row_no || ''}</td><td class="small">${esc(l.boq_code || '')}</td>
        <td class="desc">${esc(l.description)}${l.heading ? `<div class="meta">${esc(l.heading)}</div>` : ''}</td><td>${esc(l.unit || '')}</td>
        <td class="num">${fmtQ(l.qty)}</td><td class="num">${a === null ? '<span class="muted">chưa có giá</span>' : fmt(a)}</td>
        <td class="small n2" title="${esc(l.nrm2_code ? l.nrm2_code + ' · ' + n2Name(l.nrm2_code) + ' — ' + how2 : '')}">${l.nrm2_code ? `<b>${l.nrm2_code}</b> <span class="trunc muted">${esc(n2Name(l.nrm2_code))}</span>` : ''}</td>
        <td class="elc" title="${esc(how1)}">${editable ? `<input class="el-in${l.nrm1_how === 'qs' ? ' qs' : ''}" list="cp-el-list" data-line="${l.line_no}" value="${esc(l.nrm1_code || '')}"> ` : `${esc(l.nrm1_code || '')} `}<span class="small trunc">${esc(elName(l.nrm1_code))}</span></td>
        <td>${l.excluded ? '<span class="badge">loại trừ</span>' : l.nrm1_code ? `<span class="badge ${l.confidence}" title="${esc(how1)}">${N.CONF[l.confidence] || ''}</span>` : '<span class="badge chua">chưa</span>'}</td></tr>`;
    }).join('');
    return `<table>${head}<tbody>${rows}</tbody></table>`;
  }
  function renderLines() {
    const list = filteredLines(), v = S.view;
    $('#cp-lines').innerHTML = linesTable(list.slice(0, v.shown), true, v.sel);
    $('#cp-more').hidden = list.length <= v.shown;
    $('#cp-more').textContent = `Xem thêm (${NF.format(list.length - v.shown)} dòng)`;
    $('#cp-nsel').textContent = v.sel.size ? `Đã chọn ${NF.format(v.sel.size)} dòng` : `${NF.format(list.length)} dòng · chọn ☐ để gán hàng loạt`;
  }
  function onLineEdit(e) {
    const c = e.target.closest('[data-sel]');
    if (c) { const n = +c.dataset.sel; c.checked ? S.view.sel.add(n) : S.view.sel.delete(n); $('#cp-nsel').textContent = S.view.sel.size ? `Đã chọn ${NF.format(S.view.sel.size)} dòng` : ''; return; }
    const inp = e.target.closest('input.el-in'); if (!inp) return;
    const v = inp.value.trim(), l = S.cur.lines[+inp.dataset.line - 1];
    if (!l || ((l.nrm1_code || '') === v && l.nrm1_how === 'qs')) return;   // sự kiện trùng (vd change lặp lại khi ô mất focus)
    if (v && !N.EL.has(v)) { inp.classList.add('bad'); msg(`"${v}" không phải mã element NRM1 (vd 2.5, 5.10).`, 'err'); return; }
    N.setNrm1(l, v || null); S.manual.set(lineKey(l), v || null);
    inp.classList.remove('bad'); inp.classList.add('qs');
    msg(''); later(renderResult);
  }
  // Vẽ lại sau khi sự kiện đang xử lý kết thúc: thay bảng ngay trong "change" làm ô đang nhập mất focus giữa chừng
  let laterT = null;
  const later = fn => { clearTimeout(laterT); laterT = setTimeout(fn, 0); };
  function bulkAssign() {
    const v = $('#cp-bulk').value.trim();
    if (!N.EL.has(v)) { msg(`Chọn mã element NRM1 hợp lệ để gán (vd 2.5).`, 'err'); return; }
    if (!S.view.sel.size) { msg('Chưa chọn dòng nào (ô ☐ đầu dòng).', 'err'); return; }
    for (const n of S.view.sel) { const l = S.cur.lines[n - 1]; if (l) { N.setNrm1(l, v); S.manual.set(lineKey(l), v); } }
    msg(`Đã gán ${NF.format(S.view.sel.size)} dòng vào ${v} · ${elName(v)}.`, 'ok');
    S.view.sel.clear(); renderResult();
  }
  async function save() {
    const err = N.validate(S.cur);
    if (err.length) { msg('Chưa lưu được: ' + err.join(' '), 'err'); return; }
    const b = $('#cp-save'); b.disabled = true; $('#cp-save-st').textContent = 'Đang lưu…';
    try {
      const Cl = await cloud(), payload = N.toPayload(S.cur);
      const id = await Cl.rpc('cp_save_estimate', { p: payload });
      for (const x of payload.learn) S.learn.set(x.desc_key, x);
      await loadDb();
      const en = S.db.find(x => x.id === id);
      msg(`Đã lưu ${S.cur.project.code}${en ? ' — phiên bản ' + en.version : ''}: ${NF.format(payload.lines.length)} dòng BOQ, ${NF.format(payload.items.length)} dòng elemental${payload.learn.length ? `, ${payload.learn.length} lựa chọn của QS vào dữ liệu học` : ''}. Xem ở thẻ Tra cứu Cost Plan.`, 'ok');
      $('#cp-save-st').textContent = '';
    } catch (e) { msg('Không lưu được: ' + loiCloud(e), 'err'); $('#cp-save-st').textContent = ''; }
    b.disabled = false;
  }

  /* ---------- Xuất file ---------- */
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const safe = s => String(s || 'CostPlan').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40);
  function exportJson(est) {
    const out = { schema: 'costcheck.cp/1', exported_at: new Date().toISOString(), project: est.project, estimate: est.estimate,
      lines: (est.lines || []).map(l => { const o = { ...l }; delete o.id; delete o.file; return o; }), items: est.items || [], packages: est.packages || [], sources: est.sources || [] };
    download(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }), `CostPlan_${safe(est.project.code)}_${new Date().toISOString().slice(0, 10)}.json`);
  }
  function exportEstimate(est, s) {
    if (!window.writeWorkbook) { msg('Thiếu bộ ghi Excel của app.', 'err'); return; }
    const gfa = est.estimate.gfa, p = est.project;
    const tong = [['NRM1', 'Nội dung', 'Thành tiền (đ)', 'đ/m² GFA', '% M']];
    for (const [k, t] of SUM_ROWS) tong.push([k, t, Math.round(s[k]), gfa > 0 ? Math.round(s[k] / gfa) : null, s.M ? +(s[k] / s.M * 100).toFixed(2) : null]);
    if (s.unclassified) tong.push(['', 'Chưa phân loại (chưa vào A → M)', Math.round(s.unclassified), null, null]);
    tong.push([], ['', `Dự án: ${p.code} · ${p.name} · ${BT.get(p.building_type_code) || ''} · GFA ${fmt(gfa)} m² · thời điểm giá ${(N.parseBaseDate(est.estimate.cost_base_date) || '').slice(0, 7)} · loại dữ liệu ${est.estimate.data_class || ''}`]);
    const el = [['Mã', 'Element NRM1', 'Element (EN)', 'Nhóm', 'Thành tiền (đ)', 'đ/m² GFA', '% G0–8', 'Số dòng']];
    for (const e of s.elements) el.push([e.code, e.name, e.en, 'G' + e.group, Math.round(e.amount), isNum(e.perM2) ? Math.round(e.perM2) : null, isNum(e.shareAB) ? +(e.shareAB * 100).toFixed(2) : null, e.n]);
    const ct = [['Sheet', 'Dòng Excel', 'Mã BOQ', 'Mô tả', 'Tiêu đề nhóm', 'ĐV', 'KL', 'Đơn giá', 'Thành tiền', 'NRM2', 'Mục NRM2', 'Cách nhận NRM2', 'NRM1', 'Element NRM1', 'Cách xếp NRM1', 'Độ tin cậy', 'Loại trừ']];
    for (const l of est.lines || []) ct.push([l.file ? `${l.file} · ${l.sheet}` : l.sheet, l.row_no, l.boq_code, l.description, l.heading, l.unit, l.qty, l.rate, N.amountOf(l), l.nrm2_code, n2Name(l.nrm2_code), N.NRM2_HOW[l.nrm2_how] || '', l.nrm1_code, elName(l.nrm1_code), N.NRM1_HOW[l.nrm1_how] || '', N.CONF[l.confidence] || (l.excluded ? '' : 'Chưa phân loại'), l.excluded ? 'x' : '']);
    const sheets = [{ name: 'TONG_HOP_NRM1', rows: tong, widths: [7, 46, 18, 14, 9], nums: new Set([2, 3]) }, { name: 'ELEMENT_NRM1', rows: el, widths: [7, 42, 40, 7, 18, 14, 9, 9], nums: new Set([4, 5]) }];
    if (ct.length > 1) sheets.push({ name: 'CHI_TIET_PHAN_LOAI', rows: ct, widths: [16, 8, 9, 60, 36, 7, 11, 14, 16, 6, 28, 22, 6, 32, 30, 11, 8], nums: new Set([6, 7, 8]) });
    if ((est.items || []).length) sheets.push({ name: 'ELEMENTAL_NHAP', rows: [['Mã', 'Mô tả', 'Gói', 'Thành tiền (đ)', 'Loại dữ liệu', 'Độ tin cậy', 'Nguồn'], ...est.items.map(i => [i.element_code, i.description, i.package_code, i.amount, i.data_type, i.confidence, i.source_ref])], widths: [7, 50, 8, 18, 12, 10, 12], nums: new Set([3]) });
    download(window.writeWorkbook(sheets), `CostPlanNRM1_${safe(p.code)}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }
  function exportLookup() {
    if (!window.writeWorkbook) { msg('Thiếu bộ ghi Excel của app.', 'err'); return; }
    const list = S.shown || [];
    const ds = [['Mã', 'Dự án', 'Loại hình', 'Loại công việc', 'Tỉnh/TP', 'Giai đoạn', 'Loại dữ liệu', 'Năm giá', 'GFA (m²)', 'G0–8 (đ)', 'M (đ)', `G0–8 đ/m² (quy về ${S.target})`, `M đ/m² (quy về ${S.target})`, 'Hệ số quy đổi', 'Chưa phân loại (đ)', 'Nguồn']];
    for (const e of list) { const { f } = factorOf(e), g = e.estimate.gfa; ds.push([e.project.code, e.project.name, e.project.building_type_code, WT.get(e.project.work_type) || '', e.project.province || '', e.estimate.stage, e.estimate.data_class, e.year, g, Math.round(e.sum.AB), Math.round(e.sum.M), f !== null && g > 0 ? Math.round(e.sum.AB * f / g) : null, f !== null && g > 0 ? Math.round(e.sum.M * f / g) : null, f !== null ? +f.toFixed(4) : null, Math.round(e.sum.unclassified || 0), e.src === 'db' ? 'CSDL v' + e.version : e.file]); }
    const { cmp, rows, idx } = benchData();
    const bm = [['Loại', 'Mã', 'NRM1', 'n', 'Min', 'P25', 'Trung vị', 'P75', 'Max', 'Trung vị % G0–8', ...cmp.map(x => x.e.project.code)]];
    for (const r of rows) bm.push([r.kind === 'sum' ? 'Tổng hợp' : r.kind === 'group' ? 'Nhóm' : 'Element', r.code, r.label, r.stats.n, ...['min', 'p25', 'med', 'p75', 'max'].map(k => (isNum(r.stats[k]) ? Math.round(r.stats[k]) : null)), isNum(r.shareMed) ? +(r.shareMed * 100).toFixed(2) : null, ...idx.map(i => (isNum(r.values[i]) ? Math.round(r.values[i]) : null))]);
    download(window.writeWorkbook([{ name: 'BENCHMARK_NRM1', rows: bm, widths: [9, 6, 46, 5, 12, 12, 12, 12, 12, 10, ...cmp.map(() => 12)], nums: new Set([4, 5, 6, 7, 8, ...idx.map((_, i) => 10 + i)]) },
      { name: 'DANH_SACH', rows: ds, widths: [12, 40, 9, 12, 14, 12, 8, 8, 12, 18, 18, 14, 14, 9, 14, 14], nums: new Set([8, 9, 10, 11, 12, 14]) }]), `TraCuuCostPlan_NRM1_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  boot();
})();
