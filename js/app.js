(function () {
  'use strict';

  var VERSION = '3.0';
  var K = 4;                 // mots pleins par empreinte
  var MIN_PASSAGE = 5;       // mots minimum pour afficher un passage
  var MAX_TOKENS = 150000;
  var LS_CORPUS = 'simcheck.corpus.v3';
  var LS_TARGET = 'simcheck.target.v3';

  var corpus = [];
  var lastReport = null;
  var uid = 0;
  var saveTimer = null;

  function $(id) { return document.getElementById(id); }

  var STOP = new Set(('le la les un une des du de d au aux a et ou ni mais donc or car que qui quoi dont ou ' +
    'il elle ils elles je tu nous vous on se sa son ses leur leurs ce cet cette ces cela celui celle ' +
    'pour par sur sous avec sans dans en entre vers chez est sont etait etaient ete etre avoir a ont avait ' +
    'plus moins tres tout tous toute toutes meme aussi comme si alors ainsi donc deja encore ne pas non ' +
    'y lui eux mon ma mes ton ta tes notre votre nos vos ' + 
    'the a an and or but of to in on at for with from by as is are was were be been being this that these ' +
    'those it its they them we you i he she his her their our not no so if then than more most such can ' +
    'will would should could may might do does did have has had').split(/\s+/).filter(Boolean));

  function normWord(w) {
    return w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function tokenize(text) {
    var raw = String(text || '').split(/\s+/).filter(function (w) { return w.length > 0; });
    var tokens = [], content = [];
    for (var i = 0; i < raw.length; i++) {
      var n = normWord(raw[i]);
      tokens.push({ raw: raw[i], norm: n, stop: !n || STOP.has(n) || n.length < 2 });
      if (n && !STOP.has(n) && n.length > 1) content.push(i);
    }
    return { tokens: tokens, content: content };
  }

  function shingles(tk) {
    var out = [], c = tk.content, t = tk.tokens;
    for (var i = 0; i + K <= c.length; i++) {
      var keys = [];
      for (var j = 0; j < K; j++) keys.push(t[c[i + j]].norm);
      out.push({ key: keys.join(' '), start: c[i], end: c[i + K - 1] });
    }
    return out;
  }

  function freqMap(tk) {
    var m = new Map();
    tk.content.forEach(function (idx) {
      var n = tk.tokens[idx].norm;
      m.set(n, (m.get(n) || 0) + 1);
    });
    return m;
  }

  function cosine(a, b) {
    var dot = 0, na = 0, nb = 0;
    a.forEach(function (v, k) { na += v * v; var w = b.get(k); if (w) dot += v * w; });
    b.forEach(function (v) { nb += v * v; });
    return (na && nb) ? dot / Math.sqrt(na * nb) : 0;
  }

  function runs(tk, flags, minRun, maxRuns) {
    var out = [], i = 0, n = flags.length;
    while (i < n) {
      if (flags[i]) {
        var j = i;
        while (j < n && flags[j]) j++;
        if (j - i >= minRun) {
          out.push({ start: i, end: j, words: j - i, text: tk.tokens.slice(i, j).map(function (t) { return t.raw; }).join(' ') });
          if (maxRuns && out.length >= maxRuns) break;
        }
        i = j;
      } else { i++; }
    }
    return out;
  }

  function pct(x) { return Math.round(x * 1000) / 10; }

  function makeDoc(name, text) {
    var tk = tokenize(text);
    var sh = shingles(tk);
    var set = new Set(), keys = [];
    sh.forEach(function (s) { if (!set.has(s.key)) { set.add(s.key); keys.push(s.key); } });
    return {
      id: ++uid, name: name, text: text, words: tk.tokens.length,
      tokenCount: tk.tokens.length, set: set, keys: keys, freq: freqMap(tk)
    };
  }

  function analyze(text) {
    var tk = tokenize(text);
    if (tk.tokens.length > MAX_TOKENS) {
      var keep = tk.tokens.slice(0, MAX_TOKENS).map(function (t) { return t.raw; }).join(' ');
      tk = tokenize(keep);
      alert('Texte long : l\'analyse porte sur les ' + MAX_TOKENS.toLocaleString('fr-FR') + ' premiers mots.');
    }
    var n = tk.tokens.length;
    if (!n) return null;
    var sh = shingles(tk);
    var tset = new Set(), tkeys = [];
    sh.forEach(function (s) { if (!tset.has(s.key)) { tset.add(s.key); tkeys.push(s.key); } });
    var tfreq = freqMap(tk);

    var results = [], union = new Array(n).fill(false);

    corpus.forEach(function (doc) {
      var cov = new Array(n).fill(false);
      sh.forEach(function (s) {
        if (doc.set.has(s.key)) { for (var i = s.start; i <= s.end; i++) cov[i] = true; }
      });
      var covered = 0;
      for (var i = 0; i < n; i++) if (cov[i]) { covered++; union[i] = true; }

      var inter = 0;
      tkeys.forEach(function (k) { if (doc.set.has(k)) inter++; });
      var uni = tkeys.length + doc.keys.length - inter;

      results.push({
        name: doc.name,
        coverage: covered / n,
        words: covered,
        jaccard: uni ? inter / uni : 0,
        lexical: cosine(tfreq, doc.freq),
        passages: runs(tk, cov, MIN_PASSAGE, 40)
      });
    });

    var globalCovered = union.filter(Boolean).length;
    results.sort(function (a, b) { return b.coverage - a.coverage; });

    var allPassages = [];
    results.forEach(function (r) {
      r.passages.forEach(function (p) { allPassages.push({ source: r.name, text: p.text, words: p.words, ratio: r.coverage }); });
    });
    allPassages.sort(function (a, b) { return b.words - a.words; });

    return {
      words: n,
      contentWords: tk.content.length,
      unique: new Set(tk.tokens.filter(function (t) { return !t.stop; }).map(function (t) { return t.norm; })).size,
      global: globalCovered / n,
      coveredWords: globalCovered,
      sources: results.filter(function (r) { return r.coverage > 0.005; }),
      passages: allPassages.slice(0, 12),
      form: formSignals(text, tk)
    };
  }

  var CONNECTORS = ['en outre', 'de plus', 'par ailleurs', 'il est important de noter', 'en effet', 'cependant', 'toutefois',
    'neanmoins', 'par consequent', 'en conclusion', 'd une part', 'd autre part', 'notamment', 'en definitive',
    'il convient de souligner', 'force est de constater', 'dans un premier temps', 'dans un second temps', 'en somme'];

  function formSignals(text, tk) {
    var sentences = String(text).split(/[.!?]+/).map(function (s) { return s.trim(); }).filter(function (s) { return s.split(/\s+/).length > 2; });
    var lens = sentences.map(function (s) { return s.split(/\s+/).length; });
    var avg = lens.length ? lens.reduce(function (a, b) { return a + b; }, 0) / lens.length : 0;
    var variance = lens.length ? lens.reduce(function (a, b) { return a + (b - avg) * (b - avg); }, 0) / lens.length : 0;
    var sd = Math.sqrt(variance);
    var flat = ' ' + tk.tokens.map(function (t) { return t.norm; }).filter(Boolean).join(' ') + ' ';
    var conn = 0;
    CONNECTORS.forEach(function (c) {
      var needle = ' ' + c + ' ', idx = flat.indexOf(needle);
      while (idx !== -1) { conn++; idx = flat.indexOf(needle, idx + 1); }
    });
    var starts = 0;
    sentences.forEach(function (s) {
      var n = normWord(s);
      CONNECTORS.forEach(function (c) { if (n.indexOf(c) === 0) starts++; });
    });
    var ttr = tk.content.length ? new Set(tk.content.map(function (i) { return tk.tokens[i].norm; })).size / tk.content.length : 0;
    var seen = new Map(), reps = 0;
    for (var i = 0; i + 7 <= tk.tokens.length; i++) {
      var key = [];
      for (var j = 0; j < 7; j++) key.push(tk.tokens[i + j].norm);
      var s2 = key.join(' ');
      var c2 = (seen.get(s2) || 0) + 1;
      seen.set(s2, c2);
      if (c2 === 2) reps++;
    }
    return { sentences: sentences.length, avgLen: avg, sd: sd, ttr: ttr, connectors: conn,
      connStart: sentences.length ? starts / sentences.length : 0, repeats: reps };
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function verdictFor(g) {
    if (g >= 0.3) return 'Reprises importantes : ' + pct(g) + ' % du texte se retrouve dans le corpus. Vérifiez chaque passage avant toute conclusion.';
    if (g >= 0.1) return 'Reprises partielles : ' + pct(g) + ' % du texte. Souvent des formules ou des définitions recopiées, à citer.';
    if (g > 0) return 'Reprises marginales : ' + pct(g) + ' % du texte, quelques suites de mots seulement.';
    return 'Aucune reprise détectée dans le corpus fourni.';
  }

  function render(r) {
    lastReport = r;
    $('results').classList.remove('hidden');
    $('globalScore').textContent = pct(r.global);
    $('globalMeta').textContent = r.words.toLocaleString('fr-FR') + ' mots · ' + r.coveredWords.toLocaleString('fr-FR') +
      ' repris · ' + r.contentWords.toLocaleString('fr-FR') + ' mots pleins · ' + r.unique.toLocaleString('fr-FR') + ' formes distinctes.';
    $('verdict').textContent = verdictFor(r.global);

    var box = $('sources');
    if (!r.sources.length) {
      box.innerHTML = '<p class="hint">Aucune reprise dans le corpus.</p>';
    } else {
      var h = '<table class="tbl"><thead><tr><th>Document</th><th>Repris</th><th>Similarité lexicale</th><th>Mots</th><th>Passages</th></tr></thead><tbody>';
      r.sources.forEach(function (s) {
        var p = pct(s.coverage);
        h += '<tr><td class="nm">' + esc(s.name) + '</td>' +
          '<td class="num">' + p + ' %' + (p >= 15 ? '<span class="badge hi">élevé</span>' : '') + '</td>' +
          '<td class="num">' + pct(s.lexical) + ' %</td>' +
          '<td class="num">' + s.words.toLocaleString('fr-FR') + '</td>' +
          '<td class="num">' + s.passages.length + '</td></tr>';
      });
      box.innerHTML = h + '</tbody></table>';
    }

    var ex = $('excerpts');
    if (!r.passages.length) {
      ex.innerHTML = '<p class="hint">Aucun passage de ' + MIN_PASSAGE + ' mots ou plus repris à l\'identique.</p>';
    } else {
      ex.innerHTML = '';
      r.passages.forEach(function (p) {
        var d = document.createElement('div');
        d.className = 'excerpt';
        d.innerHTML = '<span class="src">' + esc(p.source) + ' · ' + p.words + ' mots</span>' + esc(p.text);
        ex.appendChild(d);
      });
    }

    var f = r.form, fb = $('form');
    fb.innerHTML = '';
    flag(fb, 'Phrases', f.sentences, 'longueur moyenne ' + Math.round(f.avgLen) + ' mots');
    flag(fb, 'Écart-type des longueurs', f.sd.toFixed(1), f.sd < 4 ? 'très régulier' : 'varié');
    flag(fb, 'Richesse lexicale', pct(f.ttr) + ' %', 'mots pleins distincts / total');
    flag(fb, 'Connecteurs logiques', f.connectors, 'pour ' + r.words + ' mots');
    flag(fb, 'Phrases ouvertes par un connecteur', Math.round(f.connStart * 100) + ' %', f.connStart > 0.25 ? 'marqué' : 'normal');
    flag(fb, 'Séquences de 7 mots répétées', f.repeats, f.repeats > 3 ? 'auto-répétition' : 'faible');

    $('method').textContent = 'Comparaison par empreintes de ' + K + ' mots pleins consécutifs, articles, pronoms et prépositions exclus, ' +
      'accents et ponctuation neutralisés. Une suite est signalée à partir de ' + MIN_PASSAGE + ' mots. ' +
      'Le pourcentage est la part du texte couverte par au moins une reprise. ' +
      'Limites : les reformulations profondes et les traductions ne sont pas détectées ; le corpus ne contient que les documents fournis ; ' +
      'la recherche web porte sur cinq extraits seulement. SimCheck ' + VERSION + '.';

    $('printBtn').disabled = false;
    $('txtBtn').disabled = false;
  }

  function flag(box, k, v, n) {
    var d = document.createElement('div');
    d.className = 'flag';
    d.innerHTML = '<span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span><span class="n">' + esc(n) + '</span>';
    box.appendChild(d);
  }

  function renderCorpus() {
    var ul = $('corpusList');
    ul.innerHTML = '';
    corpus.forEach(function (d) {
      var li = document.createElement('li');
      li.innerHTML = '<span>' + esc(d.name) + '<br><span class="meta">' + d.words.toLocaleString('fr-FR') + ' mots</span></span>';
      var b = document.createElement('button');
      b.textContent = '\u00d7';
      b.title = 'Retirer';
      b.addEventListener('click', function () {
        corpus = corpus.filter(function (x) { return x.id !== d.id; });
        renderCorpus(); save();
      });
      li.appendChild(b);
      ul.appendChild(li);
    });
    var total = corpus.reduce(function (a, d) { return a + d.words; }, 0);
    $('corpusInfo').textContent = corpus.length ? corpus.length + ' document(s), ' + total.toLocaleString('fr-FR') + ' mots' : '';
    updateRun();
  }

  function updateRun() {
    var has = tokenize($('target').value).tokens.length >= 10;
    $('runBtn').disabled = !has;
    $('targetInfo').textContent = tokenize($('target').value).tokens.length.toLocaleString('fr-FR') + ' mots';
  }

  function save() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(LS_CORPUS, JSON.stringify(corpus.map(function (d) { return { name: d.name, text: d.text }; })));
        localStorage.setItem(LS_TARGET, $('target').value || '');
      } catch (e) { /* quota atteint : on n'interrompt pas le travail */ }
    }, 400);
  }

  function restore() {
    try {
      var raw = localStorage.getItem(LS_CORPUS);
      if (raw) {
        JSON.parse(raw).forEach(function (d) { if (d && d.text) corpus.push(makeDoc(d.name || 'Document', d.text)); });
      }
      var t = localStorage.getItem(LS_TARGET);
      if (t) $('target').value = t;
    } catch (e) { /* corpus illisible : on repart vide */ }
    renderCorpus();
  }

  function addDoc(name, text) {
    if (!text || tokenize(text).tokens.length < 10) return false;
    corpus.push(makeDoc(name, text));
    renderCorpus();
    save();
    return true;
  }

  function readFiles(files, cb) {
    var list = Array.prototype.slice.call(files);
    var pending = list.length;
    if (!pending) return;
    var ignored = [];
    list.forEach(function (f) {
      if (!/\.(txt|md|csv|text)$/i.test(f.name)) {
        ignored.push(f.name);
        if (--pending === 0) finish();
        return;
      }
      var fr = new FileReader();
      fr.onload = function () { addDoc(f.name.replace(/\.[^.]+$/, ''), String(fr.result)); if (--pending === 0) finish(); };
      fr.onerror = function () { if (--pending === 0) finish(); };
      fr.readAsText(f, 'UTF-8');
    });
    function finish() {
      if (ignored.length) alert('Fichiers ignorés : ' + ignored.join(', ') + '\nSeuls .txt, .md et .csv sont lus. Un .docx ou un PDF doit être copié-collé.');
      cb();
    }
  }

  $('fileInput').addEventListener('change', function (e) { readFiles(e.target.files, function () { e.target.value = ''; }); });
  $('targetFile').addEventListener('change', function (e) {
    var f = e.target.files[0];
    if (!f) return;
    var fr = new FileReader();
    fr.onload = function () { $('target').value = String(fr.result); updateRun(); save(); };
    fr.readAsText(f, 'UTF-8');
  });

  var drop = $('drop');
  ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { readFiles(e.dataTransfer.files, function () {}); });

  $('pasteBtn').addEventListener('click', function () {
    var t = $('pasteArea').value;
    if (tokenize(t).tokens.length < 10) { alert('Texte trop court.'); return; }
    addDoc($('pasteName').value.trim() || ('Document ' + (corpus.length + 1)), t);
    $('pasteArea').value = ''; $('pasteName').value = '';
  });

  $('clearCorpus').addEventListener('click', function () {
    if (corpus.length && !confirm('Vider le corpus ?')) return;
    corpus = []; renderCorpus(); save();
  });

  $('target').addEventListener('input', function () { updateRun(); save(); });

  $('runBtn').addEventListener('click', function () {
    var text = $('target').value;
    var r = analyze(text);
    if (!r) { alert('Texte trop court pour être analysé.'); return; }
    render(r);
    if (window.WebCheck) {
      if ($('webCheck').checked) window.WebCheck.run(text);
      else window.WebCheck.clear();
    }
    $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  $('printBtn').addEventListener('click', function () { window.print(); });

  function reportLines() {
    var r = lastReport, L = [];
    L.push('RAPPORT SIMCHECK ' + VERSION);
    L.push('Établi le ' + new Date().toLocaleString('fr-FR'));
    L.push('');
    L.push('Texte analysé : ' + r.words + ' mots, ' + r.contentWords + ' mots pleins, ' + r.unique + ' formes distinctes');
    L.push('Part reprise dans le corpus : ' + pct(r.global) + ' %');
    L.push('Verdict : ' + verdictFor(r.global));
    L.push('');
    L.push('DÉTAIL PAR SOURCE');
    if (!r.sources.length) L.push('- aucune reprise');
    r.sources.forEach(function (s) {
      L.push('- ' + s.name + ' : repris ' + pct(s.coverage) + ' %, similarité lexicale ' + pct(s.lexical) + ' %, ' + s.words + ' mots, ' + s.passages.length + ' passage(s)');
    });
    L.push('');
    L.push('PASSAGES REPRIS');
    if (!r.passages.length) L.push('- aucun passage de ' + MIN_PASSAGE + ' mots');
    r.passages.forEach(function (p) { L.push('- [' + p.source + ', ' + p.words + ' mots] ' + p.text); });
    L.push('');
    L.push('RECHERCHE WEB');
    var w = $('web');
    L.push(w && w.innerText.trim() ? w.innerText.trim() : 'non lancée');
    L.push('');
    L.push('SIGNAUX DE FORME (descriptifs, sans valeur de preuve)');
    var f = r.form;
    L.push('- phrases : ' + f.sentences + ', longueur moyenne ' + Math.round(f.avgLen) + ' mots, écart-type ' + f.sd.toFixed(1));
    L.push('- richesse lexicale : ' + pct(f.ttr) + ' %');
    L.push('- connecteurs : ' + f.connectors + ' ; phrases ouvertes par un connecteur : ' + Math.round(f.connStart * 100) + ' %');
    L.push('- séquences de 7 mots répétées : ' + f.repeats);
    L.push('');
    L.push($('method').textContent);
    return L.join('\n');
  }

  function download(name, content, type) {
    var blob = new Blob([content], { type: type || 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  $('txtBtn').addEventListener('click', function () {
    if (!lastReport) return;
    download('simcheck-rapport-' + new Date().toISOString().slice(0, 10) + '.txt', reportLines());
  });

  $('jsonBtn').addEventListener('click', function () {
    var data = {
      app: 'SimCheck', version: VERSION, date: new Date().toISOString(),
      target: $('target').value,
      corpus: corpus.map(function (d) { return { name: d.name, text: d.text }; })
    };
    download('simcheck-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(data, null, 2), 'application/json');
  });

  $('jsonIn').addEventListener('change', function (e) {
    var f = e.target.files[0];
    if (!f) return;
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var d = JSON.parse(String(fr.result));
        if (!d || !Array.isArray(d.corpus)) throw new Error('format');
        corpus = [];
        d.corpus.forEach(function (x) { if (x && x.text) corpus.push(makeDoc(x.name || 'Document', x.text)); });
        if (typeof d.target === 'string') $('target').value = d.target;
        renderCorpus(); save();
        alert('Sauvegarde importée : ' + corpus.length + ' document(s).');
      } catch (err) {
        alert('Fichier illisible : ce n\'est pas une sauvegarde SimCheck.');
      }
      e.target.value = '';
    };
    fr.readAsText(f, 'UTF-8');
  });

  $('ver').textContent = 'v' + VERSION;
  $('verFoot').textContent = 'v' + VERSION;
  restore();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      reg.addEventListener('updatefound', function () {
        var w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', function () {
          if (w.state === 'installed' && navigator.serviceWorker.controller) {
            $('updateBar').classList.remove('hidden');
          }
        });
      });
    }).catch(function () {});
    $('reloadBtn').addEventListener('click', function () { location.reload(); });
  }

  window.SimCheck = { analyze: analyze, tokenize: tokenize, shingles: shingles, addDocument: addDoc, VERSION: VERSION };
})();
