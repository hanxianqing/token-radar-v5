// Token Radar v5 dashboard: renders board.json (written by main.ts) with
// search, status/category filters, sortable columns and a detail view.
// No network beyond the same-origin board.json fetch; no framework.
(function () {
  'use strict';
  var state = { rows: [], meta: null, q: '', status: 'all', category: 'all', sort: 'ev', sel: null };

  function $(id) { return document.getElementById(id); }
  function money(n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'k';
    return '$' + Math.round(n);
  }
  function pct(x) { return (x * 100).toFixed(1) + '%'; }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var rows = state.rows.filter(function (r) {
      if (state.status !== 'all' && r.status !== state.status) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = { ev: 'implied_value_usd', fdv: 'fdv_usd', odds: 'launch_odds', tvl: 'tvl_usd', rank: 'rank' }[state.sort] || 'rank';
    rows.sort(function (a, b) { return (b[key] - a[key]) || (a.slug < b.slug ? -1 : 1); });
    return rows;
  }

  function renderTable() {
    var rows = filtered();
    var tb = $('rows');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="9">No protocols match the filters.</td></tr>'; }
    else {
      tb.innerHTML = rows.slice(0, 200).map(function (r) {
        return '<tr data-slug="' + esc(r.slug) + '"' + (state.sel === r.slug ? ' class="sel"' : '') + '>' +
          '<td>' + r.rank + '</td>' +
          '<td><span class="name">' + esc(r.name) + '</span><span class="slug">' + esc(r.slug) + ' · ' +
          (r.status === 'candidate' ? '<span class="tag cand">candidate</span>' : '<span class="tag aside">set aside</span>') + '</span></td>' +
          '<td>' + esc(r.category || '—') + '</td>' +
          '<td>' + esc(r.chains[0] || '—') + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '') + '</td>' +
          '<td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num">' + money(r.fdv_usd) + '</td>' +
          '<td class="num odds">' + pct(r.launch_odds) + '</td>' +
          '<td class="num ev">' + money(r.implied_value_usd) + '</td>' +
          '<td class="num">' + money(r.ev_lo_usd) + ' – ' + money(r.ev_hi_usd) + '</td></tr>';
      }).join('');
    }
    $('count').textContent = rows.length + ' of ' + state.rows.length + ' rows shown' +
      (rows.length > 200 ? ' (first 200 — narrow the filters to see more)' : '') +
      ' · ranked by expected value = launch odds × implied FDV';
    Array.prototype.forEach.call(tb.querySelectorAll('tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () { select(tr.getAttribute('data-slug')); });
    });
  }

  function cell(k, v, s) {
    return '<div class="cell"><div class="k">' + k + '</div><div class="v">' + v + '</div>' +
      (s ? '<div class="s">' + s + '</div>' : '') + '</div>';
  }

  function select(slug) {
    var r = null;
    state.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    state.sel = slug;
    var d = $('detail');
    d.hidden = false;
    $('d-name').textContent = '#' + r.rank + ' — ' + r.name;
    $('d-status').textContent = (r.status === 'candidate'
      ? 'Launch candidate — records no token. Ranked by expected value.'
      : 'Set aside — ' + (r.set_aside_reason || 'a product of a token that already trades') + '. Priced at 5% of fitted odds.') +
      ' TVL ' + money(r.tvl_usd) + ' · ' + (r.chains.join(', ') || 'no chains listed') +
      (r.age_years != null ? ' · listed ' + r.age_years.toFixed(1) + ' years ago' : ' · listing date unreported') +
      (r.change_7d != null ? ' · 7d TVL ' + (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%' : '');
    var cf = (state.meta && state.meta.value_model) ? state.meta.value_model.conformal_80 : [0.13, 4.73];
    $('d-grid').innerHTML =
      cell('Expected value', money(r.implied_value_usd), 'odds × FDV') +
      cell('Implied FDV', money(r.fdv_usd), '80% interval ' + money(r.fdv_usd * cf[0]) + ' – ' + money(r.fdv_usd * cf[1])) +
      cell('Launch odds', pct(r.launch_odds), r.status === 'set-aside' ? 'raw ' + pct(r.launch_odds_raw) + ' × 0.05 set-aside factor' : 'fitted on all 758 protocols') +
      cell('Category multiple', '×' + r.category_multiple.toFixed(2), 'cross-check ' + money(r.cat_fdv_usd) + ' — ' + (r.estimates_agree ? 'agrees with the regression estimate' : 'disagrees by over 3× — treat with care')) +
      cell('Farm size', money(r.farm_size_usd), 'on ' + esc(r.primary_chain) + ' · gas ≈ $' + r.gas_usd.toFixed(2) + '/tx');
    $('d-made').textContent = 'Implied FDV ' + money(r.fdv_usd) + ' comes from the trimmed OLS value model ' +
      '(log TVL, log chains, clipped 7-day change) fitted on 101 tokened peers. The independent category ' +
      'cross-check is ' + money(r.cat_fdv_usd) + ' (TVL × the ' + (r.category || 'Uncategorised') + ' multiple ×' +
      r.category_multiple.toFixed(2) + '); it never moves the board number, it questions it' +
      (r.estimates_agree ? '.' : ' — here the two disagree by over 3×.') +
      (r.thin_record ? ' This record is thin (young, wild 7-day move, or unreported), so read the interval, not the point.' : '') +
      ' Launch odds ' + pct(r.launch_odds) + ' come from the logistic odds model' +
      (r.status === 'set-aside' ? ' (raw ' + pct(r.launch_odds_raw) + ', then the 0.05 structural factor for set-aside products)' : '') +
      '. Expected value ' + money(r.implied_value_usd) + ' = ' + pct(r.launch_odds) + ' × ' + money(r.fdv_usd) +
      ', with an 80% interval of ' + money(r.ev_lo_usd) + ' – ' + money(r.ev_hi_usd) + '.';
    $('d-steps').innerHTML = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    renderTable();
  }

  function renderMeta() {
    var m = state.meta;
    if (!m) return;
    var vm = m.value_model, om = m.odds_model;
    $('chips').innerHTML =
      '<span class="chip">as of <b>' + esc(m.as_of) + '</b></span>' +
      '<span class="chip"><b>' + m.board_rows + '</b> rows · ' + m.candidates + ' candidates</span>' +
      '<span class="chip">value LOO <b>×' + Number(vm.loo_median_error).toFixed(2) + '</b></span>' +
      '<span class="chip">odds LOO AUC <b>' + Number(om.loo_auc).toFixed(3) + '</b></span>';
    $('m-asof').textContent = m.as_of;
    $('m-live').textContent = String(m.protocols - m.board_rows);
    $('m-text').textContent = 'Expected value = launch odds × implied FDV. The FDV comes from a trimmed OLS ' +
      'value model on log TVL, log chains and the clipped 7-day change, fitted on ' + vm.peers + ' tokened peers ' +
      '(leave-one-out median error ×' + Number(vm.loo_median_error).toFixed(2) + ', walk-forward ×' + Number(vm.walk_forward_median_error).toFixed(2) + '). ' +
      'The odds come from a separate logistic regression of “records a token” on TVL, age, chains, growth and the ' +
      'category token rate (leave-one-out AUC ' + Number(om.loo_auc).toFixed(3) + ', walk-forward AUC ' + Number(om.walk_forward_auc).toFixed(3) + '). ' +
      'Category multiples are an independent cross-check, never blended into the number — the blind test says ' +
      'blending hurts. Set-aside products carry a 0.05 structural factor on their odds. Every row’s interval is ' +
      'the conformal 80% band [×' + vm.conformal_80[0] + ', ×' + vm.conformal_80[1] + '] from the leave-one-out ' +
      'residuals. Full method and rejected alternatives: MODEL.md.';
  }

  function applyHash() {
    var h = location.hash.replace(/^#/, '');
    if (!h) return;
    var parts = {};
    h.split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) parts[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
    });
    if (parts.status) { state.status = parts.status; $('status').value = parts.status; }
    if (parts.category) { state.category = parts.category; $('category').value = parts.category; }
    if (parts.sort) { state.sort = parts.sort; $('sort').value = parts.sort; }
    renderTable();
    if (parts.slug) select(parts.slug);
  }

  function init(data) {
    state.meta = data.meta;
    state.rows = data.rows;
    var cats = {};
    state.rows.forEach(function (r) { cats[r.category || 'Uncategorised'] = 1; });
    $('category').innerHTML = '<option value="all">All categories</option>' +
      Object.keys(cats).sort().map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
    $('q').addEventListener('input', function () { state.q = $('q').value; renderTable(); });
    $('status').addEventListener('change', function () { state.status = $('status').value; renderTable(); });
    $('category').addEventListener('change', function () { state.category = $('category').value; renderTable(); });
    $('sort').addEventListener('change', function () { state.sort = $('sort').value; renderTable(); });
    Array.prototype.forEach.call(document.querySelectorAll('#board th[data-k]'), function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-k');
        state.sort = k === 'rank' ? 'ev' : k;
        $('sort').value = state.sort;
        renderTable();
      });
    });
    renderMeta();
    renderTable();
    applyHash();
  }

  fetch('../board.json').then(function (r) {
    if (!r.ok) throw new Error('board.json: ' + r.status);
    return r.json();
  }).then(init).catch(function (e) {
    document.querySelector('main').innerHTML = '<p class="err">Could not load board.json (' + esc(String(e.message || e)) +
      '). Serve the output directory over HTTP and reload.</p>';
  });
})();
