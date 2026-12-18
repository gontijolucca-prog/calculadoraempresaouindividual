/* Trilho — leitura e escrita de ficheiros GPX 1.1. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GPX = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ── Escrita ──────────────────────────────────────────────────── */

  function xmlEscape(value) {
    return String(value == null ? '' : value)
      // caracteres de controlo inválidos em XML 1.0
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function coord(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) throw new Error('Coordenada inválida no GPX.');
    return v.toFixed(6);
  }

  function eleTag(ele, indent) {
    if (ele == null || !Number.isFinite(ele)) return '';
    return '\n' + indent + '  <ele>' + ele.toFixed(1) + '</ele>';
  }

  var WP_LABELS = {
    water: 'Água',
    fuel: 'Combustível',
    camp: 'Campismo',
    view: 'Miradouro',
    obstacle: 'Obstáculo',
    food: 'Comida',
    other: 'Outro'
  };

  /**
   * Constrói um GPX 1.1 válido.
   * route: { name, notes, points:[{lat,lon,ele}], waypoints:[{lat,lon,name,type}] }
   */
  function buildGpx(route) {
    route = route || {};
    var points = Array.isArray(route.points) ? route.points : [];
    var waypoints = Array.isArray(route.waypoints) ? route.waypoints : [];
    var name = String(route.name == null ? '' : route.name).trim() || 'Rota sem nome';
    var notes = String(route.notes == null ? '' : route.notes).trim();
    var stamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

    var out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<gpx version="1.1" creator="Trilho — editor de rotas off-road" ' +
      'xmlns="http://www.topografix.com/GPX/1/1" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
      'xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">');
    out.push('  <metadata>');
    out.push('    <name>' + xmlEscape(name) + '</name>');
    if (notes) out.push('    <desc>' + xmlEscape(notes) + '</desc>');
    out.push('    <time>' + stamp + '</time>');
    out.push('    <author><name>Trilho</name></author>');
    out.push('  </metadata>');

    waypoints.forEach(function (w) {
      var label = String(w.name == null ? '' : w.name).trim() || (WP_LABELS[w.type] || 'Marco');
      out.push('  <wpt lat="' + coord(w.lat) + '" lon="' + coord(w.lon) + '">');
      out.push('    <name>' + xmlEscape(label) + '</name>');
      out.push('    <sym>' + xmlEscape(WP_LABELS[w.type] || 'Outro') + '</sym>');
      out.push('    <type>' + xmlEscape(WP_LABELS[w.type] ? w.type : 'other') + '</type>');
      out.push('  </wpt>');
    });

    if (points.length) {
      out.push('  <trk>');
      out.push('    <name>' + xmlEscape(name) + '</name>');
      if (notes) out.push('    <desc>' + xmlEscape(notes) + '</desc>');
      out.push('    <type>off-road</type>');
      out.push('    <trkseg>');
      points.forEach(function (p) {
        out.push('      <trkpt lat="' + coord(p.lat) + '" lon="' + coord(p.lon) + '">' +
          eleTag(p.ele, '      ') + '</trkpt>');
      });
      out.push('    </trkseg>');
      out.push('  </trk>');
    }
    out.push('</gpx>');
    return out.join('\n') + '\n';
  }

  /* ── Leitura ──────────────────────────────────────────────────── */

  function guessWaypointType(text) {
    var t = String(text || '').toLowerCase();
    if (!t) return 'other';
    if (/água|agua|water|fonte|nascente|torneira|poço|poco/.test(t)) return 'water';
    if (/combust|fuel|gasol|gasóleo|gasoleo|diesel|posto|bomba/.test(t)) return 'fuel';
    if (/campismo|\bcamp\b|acamp|tenda|dormir|pernoita|bivak/.test(t)) return 'camp';
    if (/miradouro|vista|view|panoram|lookout/.test(t)) return 'view';
    if (/obstác|obstac|perigo|dific|dange|warning|caution|winch|guincho|barro|lama/.test(t)) return 'obstacle';
    if (/comida|restaurante|food|almoço|almoco|jantar|café|cafe|tasca/.test(t)) return 'food';
    return 'other';
  }

  function asNumber(value) {
    var n = parseFloat(String(value == null ? '' : value).trim().replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  function asCoord(value) {
    var n = asNumber(value);
    return n;
  }

  /** Lê um GPX (1.0 ou 1.1) a partir de texto XML. Requer DOMParser. */
  function parseGpx(text) {
    if (typeof text !== 'string' || !text.trim()) {
      throw new Error('O ficheiro está vazio.');
    }
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    var err = doc.getElementsByTagName('parsererror')[0] || doc.getElementsByTagNameNS('*', 'parsererror')[0];
    if (err) throw new Error('O ficheiro não é um XML válido.');
    var root = doc.documentElement;
    if (!root) throw new Error('O ficheiro não é um GPX válido.');
    var rootName = (root.localName || root.nodeName || '').toLowerCase();
    if (rootName !== 'gpx') throw new Error('O ficheiro não parece ser um GPX (falta o elemento <gpx>).');

    function child(el, localName) {
      if (!el || !el.childNodes) return null;
      for (var i = 0; i < el.childNodes.length; i++) {
        var node = el.childNodes[i];
        if (node.nodeType === 1 && node.localName === localName) return node;
      }
      return null;
    }
    function childText(el, localName) {
      var c = child(el, localName);
      return c ? c.textContent.trim() : '';
    }
    function all(node, localName) {
      return Array.prototype.slice.call(node.getElementsByTagNameNS('*', localName));
    }
    function pointFrom(el) {
      var lat = asCoord(el.getAttribute('lat'));
      var lon = asCoord(el.getAttribute('lon'));
      if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
      var ele = asNumber(childText(el, 'ele'));
      return { lat: lat, lon: lon, ele: ele };
    }

    var metadata = child(root, 'metadata');
    var docName = (metadata ? childText(metadata, 'name') : '') || childText(root, 'name') || '';
    var docDesc = (metadata ? childText(metadata, 'desc') : '') || childText(root, 'desc') || '';

    var tracks = [];
    var trkEls = all(root, 'trk');
    for (var t = 0; t < trkEls.length; t++) {
      var trk = trkEls[t];
      var pts = [];
      var ptEls = all(trk, 'trkpt');
      for (var p = 0; p < ptEls.length; p++) {
        var pt = pointFrom(ptEls[p]);
        if (pt) pts.push(pt);
      }
      if (pts.length) {
        tracks.push({
          name: childText(trk, 'name') || '',
          desc: childText(trk, 'desc') || '',
          points: pts
        });
      }
    }

    var rteEls = all(root, 'rte');
    for (var r = 0; r < rteEls.length; r++) {
      var rte = rteEls[r];
      var rpts = [];
      var rtePts = all(rte, 'rtept');
      for (var q = 0; q < rtePts.length; q++) {
        var rp = pointFrom(rtePts[q]);
        if (rp) rpts.push(rp);
      }
      if (rpts.length) {
        tracks.push({
          name: childText(rte, 'name') || '',
          desc: childText(rte, 'desc') || '',
          points: rpts
        });
      }
    }

    var waypoints = [];
    var wptEls = all(root, 'wpt');
    for (var w = 0; w < wptEls.length; w++) {
      var el = wptEls[w];
      var pos = pointFrom(el);
      if (!pos) continue;
      var wName = childText(el, 'name');
      var wDesc = childText(el, 'desc');
      var wType = childText(el, 'type');
      var wSym = childText(el, 'sym');
      waypoints.push({
        lat: pos.lat,
        lon: pos.lon,
        name: (wName || wDesc || 'Marco').slice(0, 60),
        type: guessWaypointType(wType + ' ' + wSym + ' ' + wName + ' ' + wDesc)
      });
    }

    if (!tracks.length && !waypoints.length) {
      throw new Error('O ficheiro GPX não tem trilhos nem marcos.');
    }

    return {
      name: docName.trim().slice(0, 160),
      desc: docDesc.trim(),
      tracks: tracks,
      waypoints: waypoints
    };
  }

  return {
    buildGpx: buildGpx,
    parseGpx: parseGpx,
    guessWaypointType: guessWaypointType,
    xmlEscape: xmlEscape,
    WP_LABELS: WP_LABELS
  };
});
