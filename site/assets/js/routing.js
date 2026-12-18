/* Trilho — traçado automático de rotas via BRouter Web API.
   O servidor público brouter.de tem CORS aberto e devolve GeoJSON com elevação.
   Cada troço (A→B, B→C …) é pedido em sequência e os resultados são cosidos. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Routing = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var GLOBAL = typeof globalThis !== 'undefined' ? globalThis : null;
  var BASE = 'https://brouter.de/brouter';
  var PAUSE_MS = 250; // pausa entre troços (servidor público)
  var MAX_POINTS = 30;

  /* Perfis instalados no servidor brouter.de, agrupados pela preferência do utilizador. */
  var MODES = {
    offroad: { label: 'Terra e caminhos', profile: 'hiking-mountain' },
    mixed: { label: 'Misto', profile: 'trekking' },
    paved: { label: 'Só alcatrão', profile: 'moped' },
    fast: { label: 'Asfalto rápido', profile: 'car-fast' }
  };

  function defaultWait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function failureMessage(status, segmentIndex) {
    var where = segmentIndex != null ? ' (troço ' + (segmentIndex + 1) + ')' : '';
    if (status === 429) return 'O servidor de rotas está ocupado (limite de pedidos)' + where + '. Tenta novamente dentro de 1 minuto.';
    if (status >= 500) return 'O servidor de rotas falhou' + where + ' (erro ' + status + '). Tenta outra vez ou muda a preferência de superfície.';
    if (status === 404) return 'Não encontrei caminho nesse troço' + where + '. Experimenta aproximar os pontos ou mudar a preferência de superfície.';
    return 'O servidor de rotas respondeu com erro (' + status + ')' + where + '.';
  }

  function buildUrl(a, b, profile, base) {
    var lonlats = a.lon.toFixed(6) + ',' + a.lat.toFixed(6) + '|' + b.lon.toFixed(6) + ',' + b.lat.toFixed(6);
    return (base || BASE) + '?lonlats=' + encodeURIComponent(lonlats) +
      '&profile=' + encodeURIComponent(profile) +
      '&alternativeidx=0&format=geojson';
  }

  function parseGeoJson(data) {
    if (!data || !Array.isArray(data.features)) throw new Error('Resposta inválida do servidor de rotas.');
    var out = [];
    data.features.forEach(function (feature) {
      var geom = feature && feature.geometry;
      if (!geom) return;
      var coordsList = [];
      if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) coordsList.push(geom.coordinates);
      else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) coordsList = geom.coordinates;
      coordsList.forEach(function (coords) {
        if (!Array.isArray(coords)) return;
        coords.forEach(function (c) {
          if (!Array.isArray(c) || c.length < 2) return;
          var lon = Number(c[0]), lat = Number(c[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
          var ele = c.length > 2 ? Number(c[2]) : NaN;
          out.push({ lat: lat, lon: lon, ele: Number.isFinite(ele) ? ele : null });
        });
      });
    });
    if (out.length < 2) throw new Error('O servidor de rotas não devolveu caminho suficiente.');
    return out;
  }

  function samePoint(a, b) {
    return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
  }

  function withExactEnds(segment, a, b) {
    if (!segment.length) return segment;
    var out = segment.slice();
    var first = out[0];
    var last = out[out.length - 1];
    var start = { lat: a.lat, lon: a.lon, ele: first.ele };
    var end = { lat: b.lat, lon: b.lon, ele: last.ele };
    if (!samePoint(start, first)) out.unshift(start);
    if (!samePoint(end, out[out.length - 1])) out.push(end);
    return out;
  }

  function stitchSegments(segments) {
    var out = [];
    (segments || []).forEach(function (segment) {
      (segment || []).forEach(function (p) {
        var last = out[out.length - 1];
        if (last && samePoint(last, p)) return;
        out.push(p);
      });
    });
    return out;
  }

  /**
   * Traça a rota entre points ([{lat, lon}, …]) no modo indicado.
   * Opções (para testes): { fetchImpl, wait, pauseMs, baseUrl, profile }.
   */
  async function lookup(points, mode, opts) {
    opts = opts || {};
    if (!Array.isArray(points) || points.length < 2) {
      throw new Error('Marca pelo menos dois pontos (A e B) para traçar a rota.');
    }
    if (points.length > MAX_POINTS) {
      throw new Error('Demasiados pontos de rota (máximo ' + MAX_POINTS + ').');
    }
    var modeDef = MODES[mode] || MODES.offroad;
    var profile = opts.profile || modeDef.profile;
    var fetchImpl = opts.fetchImpl || ((typeof fetch === 'function' && GLOBAL) ? fetch.bind(GLOBAL) : null);
    var wait = opts.wait || defaultWait;
    var pause = opts.pauseMs != null ? opts.pauseMs : PAUSE_MS;
    if (!fetchImpl) throw new Error('O browser não suporta pedidos de rotas.');

    var segments = [];
    for (var i = 0; i < points.length - 1; i++) {
      if (i > 0 && pause > 0) await wait(pause);
      var a = points[i], b = points[i + 1];
      if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon) || !Number.isFinite(b.lat) || !Number.isFinite(b.lon)) {
        throw new Error('Coordenadas inválidas num dos pontos de rota.');
      }
      var url = buildUrl(a, b, profile, opts.baseUrl);
      var res = null;
      // O servidor público é intermitente (400/500 transitórios): uma nova tentativa por troço.
      for (var attempt = 0; attempt < 2; attempt++) {
        var controller = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, 30000) : null;
        try {
          res = await fetchImpl(url, controller ? { signal: controller.signal } : undefined);
        } catch (err) {
          if (timer) clearTimeout(timer);
          if (attempt === 0) { await wait(800); continue; }
          if (err && err.name === 'AbortError') {
            throw new Error('O pedido de rota demorou demasiado (troço ' + (i + 1) + '). Tenta outra vez.');
          }
          throw new Error('Sem ligação ao servidor de rotas. Verifica a ligação à internet.');
        }
        if (timer) clearTimeout(timer);
        if (res.ok) break;
        var retryable = res.status === 400 || res.status === 408 || res.status === 429 || res.status >= 500;
        if (attempt === 0 && retryable) { await wait(900); continue; }
        throw new Error(failureMessage(res.status, i));
      }
      if (!res || !res.ok) throw new Error(failureMessage(res ? res.status : 0, i));
      var data;
      try { data = await res.json(); } catch (e) {
        throw new Error('Resposta inválida do servidor de rotas.');
      }
      try {
        segments.push(withExactEnds(parseGeoJson(data), a, b));
      } catch (err) {
        throw new Error(err.message + ' (troço ' + (i + 1) + ')');
      }
    }
    var stitched = stitchSegments(segments);
    if (stitched.length < 2) throw new Error('O servidor de rotas não devolveu caminho suficiente.');
    return stitched;
  }

  return {
    lookup: lookup,
    buildUrl: buildUrl,
    parseGeoJson: parseGeoJson,
    withExactEnds: withExactEnds,
    stitchSegments: stitchSegments,
    MODES: MODES,
    SOURCE: 'BRouter (OpenStreetMap)',
    MAX_POINTS: MAX_POINTS
  };
});
