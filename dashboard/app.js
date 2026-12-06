/* Peerline dashboard — board, detail and filtered views from window.RADAR (data.js).
   No network, no framework: every view is rendered from the sealed snapshot's board. */
(function () {
  'use strict';
  var R = window.RADAR;
  var main = document.getElementById('board');
  if (!R || !main) return;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function pct(v) {
    if (v == null) return '<span class="rng">n/a</span>';
    var cls = v >= 0 ? 'up' : 'dn';
    return '<span class="' + cls + '">' + (v >= 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  }
  function ageLabel(days) {
    if (days == null) return 'age n/a';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs old';
    if (days >= 30) return Math.round(days / 30.4) + ' mo old';
    return days + ' d old';
  }
  function bySlug(slug) {
    for (var i = 0; i < R.rows.length; i++) if (R.rows[i].slug === slug) return R.rows[i];
    return null;
  }

  function header(sub) {
    var a = R.accounting, v = R.validation, f = R.fit;
    return (
      '<div class="brand"><span class="logo">PEERLINE</span><span class="rng">token launch radar · model ' +
      esc(R.model_version) + ' · snapshot ' + esc(R.as_of) + '</span></div>' +
      '<h1>Pre-token protocols, <span class="thin">priced by the peers that already trade.</span></h1>' +
      '<p class="sub">' + sub + '</p>' +
      '<section class="stats">' +
      '<div class="stat"><div class="n">' + a.total + '</div><div class="l">protocols accounted for, none dropped silently</div></div>' +
      '<div class="stat"><div class="n"><em>' + a.ranked + '</em></div><div class="l">pre-token protocols ranked by implied value</div></div>' +
      '<div class="stat"><div class="n">' + a.watchlist_covered + '/' + a.watchlist + '</div><div class="l">house watchlist covered (the floor, not the ceiling)</div></div>' +
      '<div class="stat"><div class="n">' + f.n + '</div><div class="l">live-token peers the value model was fitted on</div></div>' +
      '<div class="stat"><div class="n">' + v.withinFactor2Pct + '%</div><div class="l">of held-out peers priced within 2× by this model</div></div>' +
      '</section>'
    );
  }

  function accountingStrip() {
    var a = R.accounting;
    return (
      '<div class="strip"><b>Full accounting of the snapshot:</b> ' + a.total + ' protocols → <b>' + a.live_token +
      '</b> already record a token (set aside, never ranked) · <b>' + a.pre_token + '</b> record no token → <b>' +
      a.excluded_wrapped_or_versioned + '</b> of those are wrapped, staked, bridged or versioned forms of traded tokens (excluded) → <b>' +
      a.ranked + '</b> ranked below. <span class="ok">Every protocol is somewhere on this page.</span></div>'
    );
  }

  function methodStrip() {
    var f = R.fit, v = R.validation;
    return (
      '<div class="strip method"><b>How a value is made (peerline-1):</b> one size curve fitted on the ' + f.n +
      ' traded peers — <code>ln FDV = ' + f.a.toFixed(2) + ' + ' + f.b.toFixed(2) + ' · ln TVL</code> (R² ' + f.r2.toFixed(2) +
      ') — adjusted only for 7-day TVL momentum (bounded ±35%). Each category\u2019s own median FDV/TVL is printed on every detail page as a cross-check, and tokenless tenure is shown as a fact — <b>neither is priced, because the held-out test said they price worse</b>. ' +
      'That test, run twice over on the model\u2019s own peers: median miss <b>×' + Math.exp(v.medianAbsLogError).toFixed(2) + '</b> across ' + v.tested +
      ' held-out protocols. Ranges are 80% intervals from the fit\u2019s robust (MAD) residual spread (σ ' + f.sigma.toFixed(2) +
      '); rank bands count the rivals whose ranges overlap. <b>No launch dates, no launch odds — the snapshot cannot know them, so this page does not invent them.</b></div>'
    );
  }

  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var parts = h.split('?');
    var query = {};
    if (parts[1]) {
      parts[1].split('&').forEach(function (kv) {
        var p = kv.split('=');
        query[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || '');
      });
    }
    return { path: parts[0] || '', query: query };
  }

  function boardHref(q) {
    var bits = [];
    Object.keys(q).forEach(function (k) { if (q[k]) bits.push(encodeURIComponent(k) + '=' + encodeURIComponent(q[k])); });
    return '#/' + (bits.length ? '?' + bits.join('&') : '');
  }

  function renderBoard() {
    var route = parseHash();
    var q = route.query;
    var cats = {}, chains = {};
    R.rows.forEach(function (r) {
      if (r.category) cats[r.category] = 1;
      r.chains.forEach(function (c) { chains[c] = 1; });
    });
    var rows = R.rows.filter(function (r) {
      if (q.cat && r.category !== q.cat) return false;
      if (q.chain && r.chains.indexOf(q.chain) < 0) return false;
      if (q.tier && r.tier !== q.tier) return false;
      if (q.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q.q.toLowerCase()) < 0) return false;
      return true;
    });
    var sort = q.sort || 'value';
    var sorted = rows.slice().sort(function (x, y) {
      if (sort === 'tvl') return y.tvl_usd - x.tvl_usd;
      if (sort === 'growth') return (y.change_7d == null ? -999 : y.change_7d) - (x.change_7d == null ? -999 : x.change_7d);
      if (sort === 'age') return (y.age_days == null ? -1 : y.age_days) - (x.age_days == null ? -1 : x.age_days);
      if (sort === 'tight') return x.model.sigma - y.model.sigma;
      return y.implied_value_usd - x.implied_value_usd;
    });
    var maxTvl = 0;
    R.rows.forEach(function (r) { if (r.tvl_usd > maxTvl) maxTvl = r.tvl_usd; });

    function opts(list, cur, allLabel) {
      var s = '<option value="">' + allLabel + '</option>';
      list.sort().forEach(function (v) {
        s += '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>';
      });
      return s;
    }

    var html = header('Every protocol that records no token — and is not a wrapped or staked form of one that trades — ranked by what its launch would be worth if its record stayed as it is. Click any row for its full workings and farm plan.') +
      accountingStrip() + methodStrip() +
      '<form class="controls" id="ctl">' +
      '<div class="ctl"><label for="f-q">Search</label><input id="f-q" type="search" placeholder="protocol name…" value="' + esc(q.q || '') + '"></div>' +
      '<div class="ctl"><label for="f-cat">Category</label><select id="f-cat">' + opts(Object.keys(cats), q.cat, 'All categories') + '</select></div>' +
      '<div class="ctl"><label for="f-chain">Chain</label><select id="f-chain">' + opts(Object.keys(chains), q.chain, 'All chains') + '</select></div>' +
      '<div class="ctl"><label for="f-tier">Set</label><select id="f-tier">' +
      '<option value="">Ranked board (all)</option>' +
      '<option value="watchlist"' + (q.tier === 'watchlist' ? ' selected' : '') + '>Watchlist (≥ $50M TVL)</option>' +
      '<option value="early"' + (q.tier === 'early' ? ' selected' : '') + '>Early radar (below the floor)</option></select></div>' +
      '<div class="ctl"><label for="f-sort">Sort by</label><select id="f-sort">' +
      '<option value="value"' + (sort === 'value' ? ' selected' : '') + '>Implied value</option>' +
      '<option value="tvl"' + (sort === 'tvl' ? ' selected' : '') + '>TVL</option>' +
      '<option value="growth"' + (sort === 'growth' ? ' selected' : '') + '>7-day growth</option>' +
      '<option value="age"' + (sort === 'age' ? ' selected' : '') + '>Tokenless tenure</option>' +
      '<option value="tight"' + (sort === 'tight' ? ' selected' : '') + '>Tightest range first</option></select></div>' +
      '<div class="count">' + sorted.length + ' of ' + R.rows.length + ' rows</div></form>' +
      '<table><thead><tr><th>#</th><th>Protocol</th><th>TVL</th><th>7d</th><th>Implied value</th><th>80% range</th><th>Range span</th><th>Farm plan</th></tr></thead><tbody>';

    sorted.forEach(function (r) {
      var w = Math.max(2, Math.round((r.tvl_usd / maxTvl) * 100));
      html +=
        '<tr data-slug="' + esc(r.slug) + '"><td class="rk">' + r.rank + '</td>' +
        '<td><span class="nm">' + esc(r.name) + '<span class="tag' + (r.tier === 'early' ? ' early' : '') + '">' + r.tier + '</span></span>' +
        '<small>' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + ' · ' + ageLabel(r.age_days) + '</small>' +
        '<span class="bar"><i style="left:0;width:' + w + '%"></i></span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="val">' + money(r.implied_value_usd) + '</td>' +
        '<td class="rng">' + money(r.model.range_low_usd) + ' – ' + money(r.model.range_high_usd) + '</td>' +
        '<td class="band">×' + Math.round(r.model.range_high_usd / r.model.range_low_usd) + '</td>' +
        '<td class="rng">' + r.farm_steps.length + ' steps · see detail</td></tr>';
    });
    html += '</tbody></table>';

    html += '<h2>Already trading — set aside, never ranked</h2><p class="note">These protocols record a live token in the same snapshot. They are the peer set the model learned from, shown with the market\u2019s own values — no model value is invented for them.</p>' +
      '<table class="live"><thead><tr><th>Protocol</th><th>Category</th><th>TVL</th><th>Market cap</th><th>7d</th></tr></thead><tbody>';
    R.live.forEach(function (p) {
      html += '<tr style="cursor:default"><td><span class="nm">' + esc(p.name) + '</span></td><td>' + esc(p.category || '—') +
        '</td><td class="num">' + money(p.tvl_usd) + '</td><td class="num">' + money(p.mcap_usd) + '</td><td class="num">' + pct(p.change_7d) + '</td></tr>';
    });
    html += '</tbody></table>' + footer();
    main.innerHTML = html;
    main.setAttribute('aria-busy', 'false');

    function apply() {
      var nq = {
        q: document.getElementById('f-q').value.trim(),
        cat: document.getElementById('f-cat').value,
        chain: document.getElementById('f-chain').value,
        tier: document.getElementById('f-tier').value,
        sort: document.getElementById('f-sort').value,
      };
      if (nq.sort === 'value') delete nq.sort;
      location.hash = boardHref(nq);
    }
    ['f-cat', 'f-chain', 'f-tier', 'f-sort'].forEach(function (id) {
      document.getElementById(id).addEventListener('change', apply);
    });
    var search = document.getElementById('f-q');
    var timer = null;
    search.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { apply(); var el = document.getElementById('f-q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 350);
    });
    document.getElementById('ctl').addEventListener('submit', function (e) { e.preventDefault(); apply(); });
    main.querySelectorAll('tbody tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { location.hash = '#/p/' + tr.getAttribute('data-slug'); });
    });
  }

  function footer() {
    return '<footer>Peerline · model ' + esc(R.model_version) + ' · Source: ' + esc(R.source) +
      '. Implied values are this entry\u2019s own model output from that frozen snapshot — a claim about value if a launch happened at today\u2019s record, never a prediction that one will. Farm plans state example capital, estimated fees at the stated gas classes, and an exit rule; principal stays withdrawable, fees and time are the sunk cost.</footer>';
  }

  function renderDetail(slug) {
    var r = bySlug(slug);
    if (!r) { renderBoard(); return; }
    var m = r.model;
    var lo = Math.log(m.range_low_usd), hi = Math.log(m.range_high_usd), mid = Math.log(r.implied_value_usd);
    var left = 0, width = 100, dot = 50;
    if (hi > lo) { dot = ((mid - lo) / (hi - lo)) * 100; }
    var steps = r.farm_steps.map(function (s, i) {
      return '<div class="step"><span class="no">' + (i + 1) + '</span><p>' + esc(s) + '</p></div>';
    }).join('');
    main.innerHTML =
      '<p><a class="back" href="#/">← back to the board</a></p>' +
      '<div class="dhead"><h1>' + esc(r.name) + '</h1><span class="tag' + (r.tier === 'early' ? ' early' : '') + '">' + r.tier + '</span>' +
      '<span class="rng">board rank #' + r.rank + ' of ' + R.rows.length + '</span></div>' +
      '<div><span class="bigval">' + money(r.implied_value_usd) + '</span> <span class="rng">implied launch value, if its record stayed as it is</span></div>' +
      '<div class="rangebar"><i style="left:' + left + '%;width:' + width + '%"></i><b style="left:' + dot + '%"></b></div>' +
      '<div class="rangelabels"><span>80% low ' + money(m.range_low_usd) + '</span><span>80% high ' + money(m.range_high_usd) + '</span></div>' +
      '<div class="grid">' +
      '<section class="card"><h3>The protocol, from the snapshot</h3>' +
      kv('Category', r.category || 'Uncategorised') + kv('Chains', r.chains.join(', ') || '—') +
      kv('TVL', money(r.tvl_usd)) + kv('TVL change, 7 days', r.change_7d == null ? 'not reported' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') +
      kv('Token', 'none recorded in the snapshot') +
      kv('Tracked since', r.listed_at || 'not reported') + kv('Tokenless tenure', ageLabel(r.age_days)) +
      kv('Watchlist', r.tier === 'watchlist' ? 'yes — at or above the $50M floor' : 'no — early radar, below the floor') +
      '</section>' +
      '<section class="card"><h3>How this value is made</h3>' +
      kv('Size-curve value (the price)', money(m.size_curve_usd)) +
      kv('Growth factor (7d momentum)', '× ' + m.growth_factor.toFixed(3)) +
      kv('Implied value', money(r.implied_value_usd)) +
      kv('Cross-check: category multiple', money(m.category_multiple_usd)) +
      kv('Category peers fitted', String(m.category_peers)) +
      kv('Row uncertainty σ', m.sigma.toFixed(3) + ' (log space)') +
      '<p class="note">The category multiple is a cross-check, not a second price: where it disagrees with the curve, the curve governs and the gap is part of this row\u2019s doubt. σ widens when the category has few traded peers or the snapshot leaves this protocol\u2019s age or 7-day change unreported.</p>' +
      '</section></div>' +
      '<section class="card" style="margin-top:14px"><h3>Farm plan — concrete, costed, with an exit rule</h3>' + steps + '</section>' +
      footer();
    main.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }

  function kv(k, v) { return '<div class="kv"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>'; }

  function render() {
    var route = parseHash();
    if (route.path.indexOf('p/') === 0) renderDetail(decodeURIComponent(route.path.slice(2)));
    else renderBoard();
  }
  window.addEventListener('hashchange', render);
  render();
})();
