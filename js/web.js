(function () {
  'use strict';

  var QUOTES = 5;
  var QLEN = 10;
  var CACHE_KEY = 'simcheck.webcache.v3';
  var TTL = 72 * 3600 * 1000;
  var MAX_ENTRIES = 400;

  function $(id) { return document.getElementById(id); }
  function opt(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function normWord(w) {
    return w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function clean(s) {
    return String(s).replace(/<\/?[^>]+>/g, ' ').replace(/[«»"“”„]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function pickQuotes(text) {
    var raw = String(text || '').split(/\s+/).filter(Boolean);
    var tk = raw.map(function (w) { return { raw: w, norm: normWord(w) }; }).filter(function (t) { return t.norm; });
    if (tk.length < QLEN) return [];
    var freq = new Map();
    tk.forEach(function (t) { freq.set(t.norm, (freq.get(t.norm) || 0) + 1); });
    var cand = [];
    for (var i = 0; i + QLEN <= tk.length; i++) {
      var score = 0;
      for (var j = i; j < i + QLEN; j++) score += 1 / freq.get(tk[j].norm);
      var q = clean(tk.slice(i, i + QLEN).map(function (t) { return t.raw; }).join(' ').replace(/[.,;:!?()\[\]{}–—]/g, ' '));
      if (q.split(' ').length < QLEN) continue;
      cand.push({ i: i, score: score, text: q });
    }
    cand.sort(function (a, b) { return b.score - a.score; });
    var chosen = [];
    for (var k = 0; k < cand.length && chosen.length < QUOTES; k++) {
      var c = cand[k];
      if (!chosen.some(function (u) { return Math.abs(u.i - c.i) < QLEN; })) chosen.push(c);
    }
    chosen.sort(function (a, b) { return a.i - b.i; });
    return chosen.map(function (c) { return c.text; });
  }

  function hash(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(36);
  }

  function cacheGet(label, q) {
    try {
      var all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
      var e = all[label + '|' + hash(q)];
      if (e && Date.now() - e.t < TTL) return e.hits;
    } catch (err) {}
    return null;
  }

  function cacheSet(label, q, hits) {
    try {
      var all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
      var keys = Object.keys(all);
      if (keys.length > MAX_ENTRIES) {
        keys.sort(function (a, b) { return all[a].t - all[b].t; });
        keys.slice(0, keys.length - MAX_ENTRIES).forEach(function (k) { delete all[k]; });
      }
      all[label + '|' + hash(q)] = { t: Date.now(), hits: hits };
      localStorage.setItem(CACHE_KEY, JSON.stringify(all));
    } catch (err) {}
  }

  async function fetchJSON(url, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 9000);
    try {
      var res = await fetch(url, { mode: 'cors', signal: ctrl.signal, headers: { 'Accept': 'application/json' } });
      if (!res.ok) throw new Error('http ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  var SOURCES = [
    { label: 'Wikipédia FR', fn: async function (q) {
        var d = await fetchJSON('https://fr.wikipedia.org/w/api.php?action=query&list=search&srsearch=' +
          encodeURIComponent('"' + q + '"') + '&srlimit=2&format=json&origin=*');
        return (((d.query || {}).search) || []).map(function (h) {
          return { kind: 'Wikipédia FR', title: h.title,
            url: 'https://fr.wikipedia.org/wiki/' + encodeURIComponent(h.title.replace(/ /g, '_')), snippet: clean(h.snippet) };
        });
      } },
    { label: 'Wikipédia EN', fn: async function (q) {
        var d = await fetchJSON('https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=' +
          encodeURIComponent('"' + q + '"') + '&srlimit=2&format=json&origin=*');
        return (((d.query || {}).search) || []).map(function (h) {
          return { kind: 'Wikipédia EN', title: h.title,
            url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(h.title.replace(/ /g, '_')), snippet: clean(h.snippet) };
        });
      } },
    { label: 'Wikisource', fn: async function (q) {
        var d = await fetchJSON('https://fr.wikisource.org/w/api.php?action=query&list=search&srsearch=' +
          encodeURIComponent('"' + q + '"') + '&srlimit=2&format=json&origin=*');
        return (((d.query || {}).search) || []).map(function (h) {
          return { kind: 'Wikisource', title: h.title,
            url: 'https://fr.wikisource.org/wiki/' + encodeURIComponent(h.title.replace(/ /g, '_')), snippet: clean(h.snippet) };
        });
      } },
    { label: 'HAL', fn: async function (q) {
        var d = await fetchJSON('https://api.archives-ouvertes.fr/search/?q=' + encodeURIComponent('text_t:"' + q + '"') +
          '&fl=title_s,uri_s,docType_s&rows=3&wt=json');
        return (((d.response || {}).docs) || []).map(function (x) {
          var t = Array.isArray(x.title_s) ? x.title_s[0] : x.title_s;
          return { kind: 'HAL', title: t || 'Publication', url: x.uri_s || 'https://hal.science/', snippet: x.docType_s || '' };
        });
      } },
    { label: 'OpenAlex', fn: async function (q) {
        var key = opt('simcheck.openalex');
        var d = await fetchJSON('https://api.openalex.org/works?search=' + encodeURIComponent('"' + q + '"') +
          '&per-page=3&select=title,doi,publication_year' + (key ? '&api_key=' + encodeURIComponent(key) : ''));
        return (d.results || []).map(function (w) {
          return { kind: 'OpenAlex', title: (w.title || 'Travail scientifique') + (w.publication_year ? ' (' + w.publication_year + ')' : ''),
            url: w.doi || 'https://openalex.org/', snippet: '' };
        });
      } },
    { label: 'SearXNG', optional: true, fn: async function (q) {
        var base = opt('simcheck.searx').replace(/\/+$/, '');
        if (!base) return [];
        var d = await fetchJSON(base + '/search?q=' + encodeURIComponent('"' + q + '"') + '&format=json');
        return (d.results || []).slice(0, 3).map(function (r) {
          return { kind: 'Web', title: r.title || r.url, url: r.url, snippet: clean(r.content || '') };
        });
      } }
  ];

  function activeSources() {
    return SOURCES.filter(function (s) { return !s.optional || opt('simcheck.searx'); });
  }

  async function query(label, fn, q) {
    var cached = cacheGet(label, q);
    if (cached) return { hits: cached, status: 'cache' };
    try {
      var hits = await fn(q);
      cacheSet(label, q, hits);
      return { hits: hits, status: 'ok' };
    } catch (e) {
      try {
        await sleep(700);
        var hits2 = await fn(q);
        cacheSet(label, q, hits2);
        return { hits: hits2, status: 'ok' };
      } catch (e2) {
        return { hits: [], status: 'ko' };
      }
    }
  }

  function enc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function clear() {
    if ($('web')) $('web').innerHTML = '<p class="hint">Recherche web non lancée.</p>';
    if ($('webScore')) $('webScore').textContent = '—';
  }

  async function run(text) {
    var box = $('web'), scoreEl = $('webScore');
    if (!box) return;
    var quotes = pickQuotes(text);
    if (!quotes.length) {
      box.innerHTML = '<p class="hint">Texte trop court : dix mots minimum.</p>';
      if (scoreEl) scoreEl.textContent = '—';
      return;
    }
    var srcs = activeSources();
    box.innerHTML = '<p class="hint">Recherche de ' + quotes.length + ' extraits dans ' + srcs.length + ' sources…</p>';
    if (scoreEl) scoreEl.textContent = '…';

    var stats = {};
    srcs.forEach(function (s) { stats[s.label] = { ok: 0, ko: 0, cache: 0 }; });

    var perQuote = [];
    for (var i = 0; i < quotes.length; i++) {
      var q = quotes[i];
      var res = await Promise.all(srcs.map(function (s) { return query(s.label, s.fn, q); }));
      res.forEach(function (r, idx) { stats[srcs[idx].label][r.status === 'cache' ? 'cache' : r.status]++; });
      var hits = [];
      res.forEach(function (r) { hits = hits.concat(r.hits || []); });
      perQuote.push({ q: q, hits: hits });
      if (i < quotes.length - 1) await sleep(250);
    }

    var found = 0, blocks = [];
    perQuote.forEach(function (item) {
      var seen = new Set(), uniq = [];
      item.hits.forEach(function (h) {
        var key = h.kind + '|' + h.title;
        if (!seen.has(key)) { seen.add(key); uniq.push(h); }
      });
      if (uniq.length) found++;
      var d = document.createElement('div');
      d.className = 'excerpt' + (uniq.length ? '' : ' miss');
      var inner = '<span class="src">' + (uniq.length ? 'Retrouvé' : 'Aucun résultat') + '</span>' + enc(item.q);
      uniq.slice(0, 3).forEach(function (h) {
        inner += '<div class="hit"><a href="' + h.url + '" target="_blank" rel="noopener">' + enc(h.kind + ' · ' + h.title) + '</a>' +
          (h.snippet ? '<div class="snippet">' + enc(h.snippet) + '</div>' : '') + '</div>';
      });
      d.innerHTML = inner;
      blocks.push(d);
    });

    box.innerHTML = '';
    blocks.forEach(function (b) { box.appendChild(b); });
    if (scoreEl) scoreEl.textContent = Math.round(found / quotes.length * 100) + ' %';

    var parts = Object.keys(stats).map(function (k) {
      var s = stats[k];
      var good = s.ok + s.cache;
      var mark = s.ko === 0 ? '✓' : (good === 0 ? '✗' : '~');
      return k + ' ' + mark + ' ' + good + '/' + quotes.length;
    });
    var note = document.createElement('p');
    note.className = 'srcstatus';
    note.innerHTML = '<b>' + found + ' extrait(s) sur ' + quotes.length + '</b> retrouvés. ' + enc(parts.join(' · ')) +
      '<br>✓ source complète · ~ partielle · ✗ indisponible. Résultats mis en cache 72 h sur cet appareil.';
    box.appendChild(note);
  }

  document.addEventListener('DOMContentLoaded', function () {
    var k = $('openalexKey'), s = $('searxUrl'), b = $('saveOpts'), msg = $('optsMsg');
    if (!b) return;
    if (k) k.value = opt('simcheck.openalex');
    if (s) s.value = opt('simcheck.searx');
    b.addEventListener('click', function () {
      try {
        localStorage.setItem('simcheck.openalex', (k.value || '').trim());
        localStorage.setItem('simcheck.searx', (s.value || '').trim());
        if (msg) msg.textContent = 'Enregistré dans ce navigateur.';
      } catch (e) {
        if (msg) msg.textContent = 'Enregistrement impossible dans ce navigateur.';
      }
    });
  });

  window.WebCheck = { run: run, clear: clear, pickQuotes: pickQuotes };
})();
