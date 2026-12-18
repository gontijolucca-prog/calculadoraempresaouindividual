/* ════════════════════════════════════════════════════════════════
   Trilho — editor de rotas off-road (aplicação)
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const Geo = window.Geo;
  const GPX = window.GPX;
  const Elevation = window.Elevation;
  const Routing = window.Routing;

  const STORAGE_KEY = 'trilho.v1';
  const MAX_HISTORY = 80;
  const EDIT_POINT_LIMIT = 300;
  const DEFAULT_VIEW = { center: [39.52, -8.15], zoom: 7 };

  const HINTS = {
    draw: 'Clica no mapa para acrescentar pontos ao fim da rota. Arrasta o mapa para navegar; Ctrl+Z anula.',
    edit: 'Arrastra os pontos para os mover. Clica num ponto «+» para inserir um vértice. Seleciona um ponto e carrega em Delete para o apagar.',
    free: 'Prime e arrasta sobre o mapa para desenhar um troço à mão. Para mover o mapa, muda para Editar ou Desenhar.',
    mark: 'Clica no mapa para colocares um marco (água, combustível, campismo…). Clica num marco existente para o editares.',
    route: 'Clica no mapa para marcares A, B, C… A rota é traçada pelas estradas e caminhos entre os pontos. Arrasta um ponto para o mover e traçar outra vez.'
  };

  const ROUTE_MODE_KEYS = ['offroad', 'mixed', 'paved', 'fast'];
  const ROUTE_MODE_HELP = {
    offroad: 'Usa trilhos, caminhos de terra e estradas pequenas — ideal para off-road. Alguns caminhos podem ser estreitos ou não existirem no mapa.',
    mixed: 'Prefere o caminho mais curto e usa terra quando encurta a rota, mas evita trilhos desnecessários.',
    paved: 'Evita caminhos de terra. Usa estradas alcatroadas, preferindo as secundárias às autoestradas.',
    fast: 'Usa estradas principais e autoestradas sempre que existirem. Rede de segurança quando o destino é longe.'
  };

  /* ── Ícones e tipos de marco ──────────────────────────────────── */

  function svgWrap(inner) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
  }

  const WP_TYPES = {
    water: {
      label: 'Água', color: '#1f6a94',
      icon: svgWrap('<path d="M12 3.2c3.1 4 5.4 6.7 5.4 9.8a5.4 5.4 0 0 1-10.8 0c0-3.1 2.3-5.8 5.4-9.8z"/>')
    },
    fuel: {
      label: 'Combustível', color: '#9a6412',
      icon: svgWrap('<path d="M4 20V5.5A1.5 1.5 0 0 1 5.5 4h6A1.5 1.5 0 0 1 13 5.5V20M2.5 20h12M6.5 8h4v4h-4zM13 9h1.8a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V9.5L18 7.5"/>')
    },
    camp: {
      label: 'Campismo', color: '#2c6f4c',
      icon: svgWrap('<path d="M12 4L3 20h18L12 4zM12 4v16M12 11.5l4.2 8.5M12 11.5L7.8 20"/>')
    },
    view: {
      label: 'Miradouro', color: '#0f7288',
      icon: svgWrap('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>')
    },
    obstacle: {
      label: 'Obstáculo', color: '#b83c18',
      icon: svgWrap('<path d="M12 3.5L2.5 20h19L12 3.5zM12 9.5v4.5M12 17h.01"/>')
    },
    food: {
      label: 'Comida', color: '#8a4b2a',
      icon: svgWrap('<path d="M7 3v7M5 3v4a2 2 0 0 0 4 0V3M7 10v11M16 3c-2 2-2 6 0 8v10M16 3c1.6 1.4 1.6 6 0 8"/>')
    },
    other: {
      label: 'Outro', color: '#48594f',
      icon: svgWrap('<path d="M6 21V4M6 4h11l-2.2 4L17 12H6"/>')
    }
  };

  /* ── Pequenos utilitários ─────────────────────────────────────── */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function uid() { return Math.random().toString(36).slice(2, 10); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function isMobile() { return !!(window.matchMedia && window.matchMedia('(max-width: 860px)').matches); }
  function isCoarse() { return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); }

  /* ── Estado ───────────────────────────────────────────────────── */

  const state = {
    name: '',
    notes: '',
    points: [],       // [{lat, lon, ele}]
    waypoints: [],    // [{id, lat, lon, name, type}]
    routePoints: [],  // [{id, lat, lon}] pontos A, B, C… da rota automática
    routeMode: 'offroad',
    tool: 'draw',
    basemap: 'sat',
    selected: null    // índice do vértice selecionado (modo Editar)
  };
  const history = { past: [], future: [] };

  let map = null;
  let baseLayers = {};
  let labelsLayer = null;
  let currentBaseKey = null;
  let routeGroup = null;
  let waypointGroup = null;
  let routePinsGroup = null;
  let routeBusy = false;
  let routeQueued = false;
  let routeRequestSeq = 0;
  let casingLine = null;
  let routeLine = null;
  let vertexMarkers = [];
  let dragSnapshot = null;
  let freehand = null;        // traço de mão livre a decorrer
  let emptyDismissed = false;
  let elevBusy = false;
  let profile = null;         // dados do perfil para hover: {series, total}
  let modalCleanup = null;
  let fitAfterRestore = false;
  let tileWarned = false;
  let dragDepth = 0;
  const dom = {};

  /* ── Toasts ───────────────────────────────────────────────────── */

  function toast(message, type, duration) {
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' is-' + type : '');
    el.textContent = message;
    dom.toasts.appendChild(el);
    while (dom.toasts.children.length > 3) dom.toasts.removeChild(dom.toasts.firstElementChild);
    setTimeout(function () {
      el.classList.add('is-out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 240);
    }, duration || 3600);
  }

  /* ── Diálogos (nativos <dialog>) ──────────────────────────────── */

  function openModal(html, opts) {
    opts = opts || {};
    dom.modal.innerHTML = '<div class="modal-card">' + html + '</div>';
    modalCleanup = opts.onClose || null;
    dom.modal.showModal();
    const target = opts.autofocus || dom.modal.querySelector('[data-autofocus]') ||
      dom.modal.querySelector('input:not([type="radio"]):not([type="hidden"]), select, textarea, button');
    if (target) {
      setTimeout(function () {
        if (!dom.modal.open) return;
        try {
          target.focus({ preventScroll: false });
          if (target.tagName === 'INPUT' && target.type === 'text') target.select();
        } catch (e) { /* elemento já substituído */ }
      }, 0);
    }
    if (opts.onMount) opts.onMount(dom.modal.firstElementChild);
  }

  function closeModal() {
    if (dom.modal && dom.modal.open) dom.modal.close();
  }

  function confirmDialog(o) {
    return new Promise(function (resolve) {
      let result = false;
      openModal(
        '<p class="eyebrow">' + esc(o.eyebrow || 'Confirmar') + '</p>' +
        '<h2 id="modalTitle">' + esc(o.title) + '</h2>' +
        '<p class="modal-text">' + (o.bodyHtml || esc(o.body || '')) + '</p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn-quiet" data-act="cancel"' + (o.danger ? ' data-autofocus' : '') + '>' + esc(o.cancelLabel || 'Cancelar') + '</button>' +
          '<button type="button" class="btn-primary' + (o.danger ? ' is-danger' : '') + '" data-act="confirm"' + (!o.danger ? ' data-autofocus' : '') + '>' + esc(o.confirmLabel || 'Confirmar') + '</button>' +
        '</div>',
        {
          onMount: function (card) {
            card.querySelector('[data-act="cancel"]').addEventListener('click', function () { result = false; closeModal(); });
            card.querySelector('[data-act="confirm"]').addEventListener('click', function () { result = true; closeModal(); });
          },
          onClose: function () { resolve(result); }
        }
      );
    });
  }

  function alertDialog(o) {
    return new Promise(function (resolve) {
      openModal(
        '<p class="eyebrow">' + esc(o.eyebrow || 'Aviso') + '</p>' +
        '<h2 id="modalTitle">' + esc(o.title) + '</h2>' +
        '<p class="modal-text">' + esc(o.message) + '</p>' +
        '<div class="modal-actions"><button type="button" class="btn-primary" data-act="ok" data-autofocus>Entendi</button></div>',
        {
          onMount: function (card) {
            card.querySelector('[data-act="ok"]').addEventListener('click', closeModal);
          },
          onClose: function () { resolve(); }
        }
      );
    });
  }

  function chooseTrackDialog(tracks) {
    return new Promise(function (resolve) {
      let result = null;
      const optionsHtml = tracks.map(function (t, i) {
        const nm = t.name || ('Trilho ' + (i + 1));
        const km = Geo.formatDistance(Geo.totalDistance(t.points));
        const nPts = plural(t.points.length, 'ponto', 'pontos');
        return '<label class="track-option">' +
          '<input type="radio" name="trackPick" value="' + i + '"' + (i === 0 ? ' checked data-autofocus' : '') + '>' +
          '<span class="track-info"><strong>' + esc(nm) + '</strong><em>' + nPts + ' · ' + km + '</em></span>' +
          '</label>';
      }).join('');
      openModal(
        '<p class="eyebrow">Ficheiro GPX</p>' +
        '<h2 id="modalTitle">Escolher trilho</h2>' +
        '<p class="modal-text">O ficheiro tem ' + tracks.length + ' trilhos. Escolhe qual queres editar.</p>' +
        '<form id="trackForm" novalidate>' +
          '<div class="track-list" role="radiogroup" aria-label="Trilhos do ficheiro">' + optionsHtml + '</div>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn-quiet" data-act="cancel">Cancelar</button>' +
            '<button type="submit" class="btn-primary">Importar trilho</button>' +
          '</div>' +
        '</form>',
        {
          onMount: function (card) {
            card.querySelector('[data-act="cancel"]').addEventListener('click', function () { result = null; closeModal(); });
            card.querySelector('#trackForm').addEventListener('submit', function (ev) {
              ev.preventDefault();
              const picked = card.querySelector('input[name="trackPick"]:checked');
              const idx = picked ? parseInt(picked.value, 10) : 0;
              result = tracks[idx] || null;
              closeModal();
            });
          },
          onClose: function () { resolve(result); }
        }
      );
    });
  }

  function openWaypointDialog(o) {
    const editing = o.mode === 'edit';
    const existing = editing ? state.waypoints[o.index] : null;
    if (editing && !existing) return;
    const lat = editing ? existing.lat : o.lat;
    const lon = editing ? existing.lon : o.lon;
    const preSnap = editing ? snapshot() : null;
    const defaultType = editing && WP_TYPES[existing.type] ? existing.type : 'other';
    const defaultName = editing ? existing.name : 'Marco ' + (state.waypoints.length + 1);
    const typesHtml = Object.keys(WP_TYPES).map(function (key) {
      const t = WP_TYPES[key];
      return '<label class="wp-type">' +
        '<input type="radio" name="wpType" value="' + key + '"' + (key === defaultType ? ' checked' : '') + '>' +
        '<span class="chip" style="--wp-color:' + t.color + '">' + t.icon + esc(t.label) + '</span>' +
        '</label>';
    }).join('');

    openModal(
      '<form id="wpForm" novalidate>' +
        '<p class="eyebrow">' + (editing ? 'Editar marco' : 'Novo marco') + '</p>' +
        '<h2 id="modalTitle">' + (editing ? 'Marco no mapa' : 'Ponto de interesse') + '</h2>' +
        '<label class="modal-field"><span>Nome</span>' +
          '<input class="modal-input" id="wpName" type="text" maxlength="60" required value="' + esc(defaultName) + '" autocomplete="off" data-autofocus>' +
        '</label>' +
        '<fieldset><legend>Tipo de marco</legend><div class="wp-type-grid">' + typesHtml + '</div></fieldset>' +
        '<p class="modal-coords">' + Geo.formatPair(lat, lon) + '</p>' +
        '<div class="modal-actions">' +
          (editing ? '<button type="button" class="btn-quiet is-danger push-left" data-act="delete">Apagar marco</button>' : '') +
          '<button type="button" class="btn-quiet" data-act="cancel">Cancelar</button>' +
          '<button type="submit" class="btn-primary">' + (editing ? 'Guardar marco' : 'Adicionar marco') + '</button>' +
        '</div>' +
      '</form>',
      {
        onMount: function (card) {
          const form = card.querySelector('#wpForm');
          const nameInput = card.querySelector('#wpName');
          card.querySelector('[data-act="cancel"]').addEventListener('click', closeModal);
          const del = card.querySelector('[data-act="delete"]');
          if (del) {
            del.addEventListener('click', function () {
              pushUndo(preSnap || snapshot());
              state.waypoints.splice(o.index, 1);
              afterMutation();
              closeModal();
              toast('Marco apagado.', 'info', 2200);
            });
          }
          form.addEventListener('submit', function (ev) {
            ev.preventDefault();
            const picked = card.querySelector('input[name="wpType"]:checked');
            const type = picked && WP_TYPES[picked.value] ? picked.value : 'other';
            const name = (nameInput.value || '').trim().slice(0, 60) || WP_TYPES[type].label;
            if (editing) {
              if (name === existing.name && type === existing.type) { closeModal(); return; }
              pushUndo(preSnap || snapshot());
              existing.name = name;
              existing.type = type;
            } else {
              pushUndo(snapshot());
              state.waypoints.push({ id: uid(), lat: lat, lon: lon, name: name, type: type });
            }
            afterMutation();
            closeModal();
          });
        }
      }
    );
  }

  /* ── Snapshot / histórico ─────────────────────────────────────── */

  function snapshot() {
    return JSON.stringify({
      name: state.name,
      notes: state.notes,
      points: state.points,
      waypoints: state.waypoints
    });
  }

  function pushUndo(snap) {
    history.past.push(snap);
    if (history.past.length > MAX_HISTORY) history.past.shift();
    history.future.length = 0;
    updateActionStates();
  }

  function restoreSnapshot(json) {
    let data;
    try { data = JSON.parse(json); } catch (e) { return; }
    state.name = typeof data.name === 'string' ? data.name : '';
    state.notes = typeof data.notes === 'string' ? data.notes : '';
    state.points = (Array.isArray(data.points) ? data.points : []).map(function (p) {
      return {
        lat: Number(p.lat), lon: Number(p.lon),
        ele: (typeof p.ele === 'number' && Number.isFinite(p.ele)) ? p.ele : null
      };
    });
    state.waypoints = (Array.isArray(data.waypoints) ? data.waypoints : []).map(function (w) {
      return {
        id: w.id || uid(), lat: Number(w.lat), lon: Number(w.lon),
        name: String(w.name == null ? 'Marco' : w.name),
        type: WP_TYPES[w.type] ? w.type : 'other'
      };
    });
    state.selected = null;
    dom.routeName.value = state.name;
    dom.routeNotes.value = state.notes;
    afterMutation();
    if (fitAfterRestore) { fitAfterRestore = false; fitToContent(); }
  }

  function undo() {
    if (!history.past.length || dragSnapshot || freehand) return;
    history.future.push(snapshot());
    const prev = history.past.pop();
    restoreSnapshot(prev);
  }

  function redo() {
    if (!history.future.length || dragSnapshot || freehand) return;
    history.past.push(snapshot());
    const next = history.future.pop();
    restoreSnapshot(next);
  }

  /* ── Persistência local ───────────────────────────────────────── */

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        v: 1, name: state.name, notes: state.notes,
        points: state.points, waypoints: state.waypoints,
        routePoints: state.routePoints, routeMode: state.routeMode,
        basemap: state.basemap
      }));
    } catch (e) { /* armazenamento indisponível */ }
  }

  function loadStored() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      return data && typeof data === 'object' ? data : null;
    } catch (e) { return null; }
  }

  function sanitizeStored(data) {
    const out = { name: '', notes: '', points: [], waypoints: [], routePoints: [], routeMode: 'offroad', basemap: 'sat' };
    if (!data) return out;
    if (typeof data.name === 'string') out.name = data.name.slice(0, 80);
    if (typeof data.notes === 'string') out.notes = data.notes.slice(0, 400);
    if (Array.isArray(data.points)) {
      for (let i = 0; i < data.points.length && i < 20000; i++) {
        const p = data.points[i];
        if (!p) continue;
        const lat = Number(p.lat), lon = Number(p.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
        out.points.push({
          lat: lat, lon: lon,
          ele: (typeof p.ele === 'number' && Number.isFinite(p.ele)) ? p.ele : null
        });
      }
    }
    if (Array.isArray(data.waypoints)) {
      for (let i = 0; i < data.waypoints.length && i < 500; i++) {
        const w = data.waypoints[i];
        if (!w) continue;
        const lat = Number(w.lat), lon = Number(w.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
        out.waypoints.push({
          id: (typeof w.id === 'string' && w.id) ? w.id : uid(),
          lat: lat, lon: lon,
          name: String(w.name == null ? 'Marco' : w.name).slice(0, 60) || 'Marco',
          type: WP_TYPES[w.type] ? w.type : 'other'
        });
      }
    }
    if (Array.isArray(data.routePoints)) {
      for (let i = 0; i < data.routePoints.length && i < 30; i++) {
        const rp = data.routePoints[i];
        if (!rp) continue;
        const lat = Number(rp.lat), lon = Number(rp.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
        out.routePoints.push({
          id: (typeof rp.id === 'string' && rp.id) ? rp.id : uid(),
          lat: lat, lon: lon
        });
      }
    }
    if (ROUTE_MODE_KEYS.indexOf(data.routeMode) !== -1) out.routeMode = data.routeMode;
    if (data.basemap === 'sat' || data.basemap === 'topo' || data.basemap === 'map') out.basemap = data.basemap;
    return out;
  }

  /* ── Mapa e camadas base ──────────────────────────────────────── */

  const BASE_DEFS = {
    sat: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      options: {
        maxZoom: 21, maxNativeZoom: 18,
        attribution: 'Imagem &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a>, Maxar, Earthstar Geographics'
      }
    },
    topo: {
      url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      options: {
        subdomains: 'abc', maxZoom: 21, maxNativeZoom: 17,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>, SRTM · estilo <a href="https://opentopomap.org" target="_blank" rel="noopener">OpenTopoMap</a> (CC-BY-SA)'
      }
    },
    map: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      options: {
        subdomains: 'abc', maxZoom: 21, maxNativeZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }
    }
  };
  const LABELS_URL = 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';

  function handleTileError() {
    if (tileWarned || navigator.onLine !== false) return;
    tileWarned = true;
    toast('Sem ligação: o mapa base não está a carregar, mas podes continuar a editar a rota.', 'error', 5200);
  }

  function syncCoordPill() {
    if (!dom.coordPill || !map) return;
    const c = map.getCenter();
    dom.coordPill.textContent = Geo.formatCoord(c.lat, Geo.normalizeLon(c.lng));
  }

  function initMap() {
    map = L.map('map', {
      zoomControl: false,
      doubleClickZoom: false,
      minZoom: 3,
      maxZoom: 21,
      worldCopyJump: true,
      zoomSnap: 1,
      wheelDebounceTime: 30
    });
    L.control.zoom({ position: 'bottomright', zoomInTitle: 'Aproximar', zoomOutTitle: 'Afastar' }).addTo(map);
    L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 130 }).addTo(map);
    map.setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom);

    map.createPane('routeCasing');
    map.getPane('routeCasing').style.zIndex = 405;
    map.createPane('routeLine');
    map.getPane('routeLine').style.zIndex = 410;
    map.createPane('routePreview');
    map.getPane('routePreview').style.zIndex = 412;
    map.createPane('routeHandles');
    map.getPane('routeHandles').style.zIndex = 600;

    routeGroup = L.layerGroup().addTo(map);
    waypointGroup = L.layerGroup().addTo(map);
    routePinsGroup = L.layerGroup().addTo(map);

    baseLayers = {};
    Object.keys(BASE_DEFS).forEach(function (key) {
      const def = BASE_DEFS[key];
      const layer = L.tileLayer(def.url, Object.assign({}, def.options));
      layer.on('tileerror', handleTileError);
      baseLayers[key] = layer;
    });
    labelsLayer = L.tileLayer(LABELS_URL, {
      maxZoom: 21, maxNativeZoom: 18, pane: 'overlayPane', interactive: false,
      attribution: 'Nomes &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a>'
    });

    map.on('click', onMapClick);
    map.on('zoomend', function () { if (state.tool === 'edit') renderRoute(); });
    map.on('mousemove', function (e) {
      if (dom.coordPill) dom.coordPill.textContent = Geo.formatCoord(e.latlng.lat, Geo.normalizeLon(e.latlng.lng));
    });
    map.on('mouseout', syncCoordPill);
    map.on('moveend', function () { if (!map.getContainer().matches(':hover')) syncCoordPill(); });

    const container = map.getContainer();
    container.addEventListener('pointerdown', onFreePointerDown);
    container.addEventListener('pointermove', onFreePointerMove);
    container.addEventListener('pointerup', onFreePointerUp);
    container.addEventListener('pointercancel', onFreePointerUp);
    syncCoordPill();
  }

  function setBasemap(key) {
    if (!BASE_DEFS[key]) key = 'sat';
    const changed = currentBaseKey !== key;
    if (changed) {
      if (currentBaseKey && baseLayers[currentBaseKey]) map.removeLayer(baseLayers[currentBaseKey]);
      baseLayers[key].addTo(map);
      if (key === 'sat') labelsLayer.addTo(map);
      else if (map.hasLayer(labelsLayer)) map.removeLayer(labelsLayer);
      currentBaseKey = key;
    }
    state.basemap = key;
    $$('.basemap-btn').forEach(function (btn) {
      const on = btn.dataset.base === key;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (changed) persist();
  }

  /* ── Desenho da rota e dos marcos ─────────────────────────────── */

  function pointsLatLngs() {
    return state.points.map(function (p) { return [p.lat, p.lon]; });
  }

  function attachVertexHandlers(marker, i) {
    marker.on('click', function () { selectVertex(i); });
    marker.on('contextmenu', function (ev) {
      if (ev.originalEvent) ev.originalEvent.preventDefault();
      if (dragSnapshot) return;
      deleteVertex(i);
    });
    marker.on('dragstart', function () {
      dragSnapshot = snapshot();
      selectVertex(i);
      map.getContainer().classList.add('is-dragging-vertex');
      const p = state.points[i];
      if (p) p.ele = null;
    });
    marker.on('drag', function (ev) {
      const ll = ev.target.getLatLng();
      const p = state.points[i];
      if (!p) return;
      p.lat = Geo.round6(ll.lat);
      p.lon = Geo.round6(Geo.normalizeLon(ll.lng));
      p.ele = null;
      const lls = pointsLatLngs();
      if (casingLine) casingLine.setLatLngs(lls);
      if (routeLine) routeLine.setLatLngs(lls);
      updateMetrics();
    });
    marker.on('dragend', function (ev) {
      const ll = ev.target.getLatLng();
      const p = state.points[i];
      const before = dragSnapshot;
      dragSnapshot = null;
      map.getContainer().classList.remove('is-dragging-vertex');
      if (!p) { afterMutation(); return; }
      p.lat = Geo.round6(ll.lat);
      p.lon = Geo.round6(Geo.normalizeLon(ll.lng));
      p.ele = null;
      if (before) pushUndo(before);
      afterMutation();
    });
  }

  function renderRoute() {
    routeGroup.clearLayers();
    casingLine = null;
    routeLine = null;
    vertexMarkers = [];
    const pts = state.points;
    if (!pts.length) return;

    const latlngs = pointsLatLngs();
    casingLine = L.polyline(latlngs, {
      pane: 'routeCasing', color: '#fffdf8', weight: 7.5, opacity: .92,
      lineCap: 'round', lineJoin: 'round', interactive: false
    }).addTo(routeGroup);
    routeLine = L.polyline(latlngs, {
      pane: 'routeLine', color: '#f05a26', weight: 3.8, opacity: 1,
      lineCap: 'round', lineJoin: 'round', interactive: false, className: 'route-line'
    }).addTo(routeGroup);

    if (state.tool === 'free' || state.tool === 'route') return; // sem vértices na mão livre / rota automática

    const edit = state.tool === 'edit';
    // Em ecrãs de toque os vértices e os «+» têm uma área de toque maior (30 px).
    const hit = isCoarse() ? 30 : 18;
    const half = hit / 2;
    for (let i = 0; i < pts.length; i++) {
      const isSel = edit && state.selected === i;
      const icon = L.divIcon({
        className: 'vertex-wrap ' + (edit ? 'is-handle' : 'is-dot'),
        html: '<span class="vertex ' + (edit ? '' : 'is-ro ') + (isSel ? 'is-selected' : '') + '"></span>',
        iconSize: [hit, hit],
        iconAnchor: [half, half]
      });
      const marker = L.marker([pts[i].lat, pts[i].lon], {
        icon: icon, pane: 'routeHandles', draggable: edit, interactive: edit,
        keyboard: false, bubblingMouseEvents: false, autoPan: false,
        zIndexOffset: isSel ? 1000 : 0
      });
      if (edit) attachVertexHandlers(marker, i);
      marker.addTo(routeGroup);
      vertexMarkers.push(marker);
    }

    if (edit) {
      for (let j = 0; j < pts.length - 1; j++) {
        const a = map.latLngToLayerPoint([pts[j].lat, pts[j].lon]);
        const b = map.latLngToLayerPoint([pts[j + 1].lat, pts[j + 1].lon]);
        if (a.distanceTo(b) < (isCoarse() ? 46 : 28)) continue;
        const mid = map.layerPointToLatLng(a.add(b).divideBy(2));
        const icon = L.divIcon({
          className: 'vertex-wrap is-mid',
          html: '<span class="mid-dot">+</span>',
          iconSize: [hit, hit],
          iconAnchor: [half, half]
        });
        const mm = L.marker(mid, {
          icon: icon, pane: 'routeHandles', interactive: true,
          keyboard: false, bubblingMouseEvents: false, zIndexOffset: 100
        });
        mm.on('click', function () { insertMidpoint(j); });
        mm.addTo(routeGroup);
      }
    }
  }

  function renderWaypoints() {
    waypointGroup.clearLayers();
    state.waypoints.forEach(function (w, i) {
      const t = WP_TYPES[w.type] || WP_TYPES.other;
      const icon = L.divIcon({
        className: 'wp-wrap',
        html: '<span class="wp" style="--wp-color:' + t.color + '">' + t.icon + '</span>' +
              '<span class="wp-tag">' + esc(w.name) + '</span>',
        iconSize: [30, 30],
        iconAnchor: [15, 15]
      });
      const marker = L.marker([w.lat, w.lon], {
        icon: icon, pane: 'routeHandles', keyboard: true,
        bubblingMouseEvents: false, riseOnHover: true, zIndexOffset: 300
      });
      marker.on('click', function () {
        if (dragSnapshot) return;
        openWaypointDialog({ mode: 'edit', index: i });
      });
      marker.addTo(waypointGroup);
      const el = marker.getElement();
      if (el) el.setAttribute('aria-label', w.name + ' — ' + t.label + ' (marco)');
    });
  }

  /* ── Seleção de vértice ───────────────────────────────────────── */

  function selectVertex(i) {
    if (state.tool !== 'edit') return;
    if (!state.points[i]) return;
    state.selected = i;
    updateSelectionUI();
  }

  function updateSelectionUI() {
    const sel = state.tool === 'edit' ? state.selected : null;
    for (let idx = 0; idx < vertexMarkers.length; idx++) {
      const el = vertexMarkers[idx].getElement();
      const dot = el ? el.querySelector('.vertex') : null;
      if (dot) dot.classList.toggle('is-selected', idx === sel);
      vertexMarkers[idx].setZIndexOffset(idx === sel ? 1000 : 0);
    }
    const p = sel !== null ? state.points[sel] : null;
    if (p) {
      dom.contextBar.hidden = false;
      dom.toolHint.hidden = true;
      dom.ctxLabel.textContent = 'Ponto ' + (sel + 1) + ' de ' + state.points.length;
      dom.ctxCoords.textContent = Geo.formatPair(p.lat, p.lon);
    } else {
      dom.contextBar.hidden = true;
      dom.toolHint.hidden = false;
    }
  }

  /* ── Perfil de elevação ───────────────────────────────────────── */

  function emptyProfileHtml(pts, validCount) {
    let title, sub;
    if (pts.length === 0) {
      title = 'Sem rota ainda';
      sub = 'Desenha ou importa um traçado para veres o perfil de elevação.';
    } else if (pts.length < 2) {
      title = 'Falta um ponto';
      sub = 'Acrescenta mais um ponto à rota para começares a ver o perfil.';
    } else if (validCount === 0) {
      title = 'Sem dados de elevação';
      sub = 'Clica em «Calcular elevação» para obteres o perfil desta rota.';
    } else {
      title = 'Elevação incompleta';
      sub = 'Faltam elevações em alguns pontos. Atualiza para completar o perfil.';
    }
    return '<div class="elev-empty"><strong>' + title + '</strong><span>' + sub + '</span></div>';
  }

  function renderProfile(pts, total, summary) {
    profile = null;
    let dist = 0;
    const series = [];
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) dist += Geo.haversine(pts[i - 1], pts[i]);
      const e = pts[i].ele;
      if (e != null && Number.isFinite(e)) series.push({ d: dist, e: e });
    }
    if (series.length < 2 || dist <= 0) {
      dom.elevChart.innerHTML = emptyProfileHtml(pts, series.length);
      return;
    }
    let minE = Infinity, maxE = -Infinity;
    for (let s = 0; s < series.length; s++) {
      if (series[s].e < minE) minE = series[s].e;
      if (series[s].e > maxE) maxE = series[s].e;
    }
    const lo = Math.floor(minE / 5) * 5;
    let hi = Math.ceil(maxE / 5) * 5;
    if (hi - lo < 15) hi = lo + 15;
    const range = hi - lo;
    const W = 320, H = 86, PT = 6, PB = 5;
    const coords = series.map(function (s) {
      const x = Math.max(0, Math.min(1, s.d / dist));
      const y = (s.e - lo) / range;
      const px = x * W;
      const py = PT + (1 - y) * (H - PT - PB);
      return { px: px, py: py, xPct: x * 100, yPct: py / H * 100 };
    });
    let lineD = 'M' + coords[0].px.toFixed(1) + ' ' + coords[0].py.toFixed(1);
    for (let k = 1; k < coords.length; k++) {
      lineD += ' L' + coords[k].px.toFixed(1) + ' ' + coords[k].py.toFixed(1);
    }
    const lastC = coords[coords.length - 1];
    const areaD = lineD + ' L' + lastC.px.toFixed(1) + ' ' + H + ' L' + coords[0].px.toFixed(1) + ' ' + H + ' Z';
    let grid = '';
    [0.25, 0.5, 0.75].forEach(function (f) {
      const gy = (PT + f * (H - PT - PB)).toFixed(1);
      grid += '<line x1="0" y1="' + gy + '" x2="' + W + '" y2="' + gy + '" stroke="#d6cebc" stroke-width="1" stroke-dasharray="2 5" vector-effect="non-scaling-stroke"/>';
    });
    const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Perfil de elevação da rota" focusable="false">' +
      '<defs><linearGradient id="elevFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f7d57" stop-opacity=".38"/><stop offset="1" stop-color="#2f7d57" stop-opacity=".03"/></linearGradient></defs>' +
      grid +
      '<line x1="0" y1="' + (H - 0.5) + '" x2="' + W + '" y2="' + (H - 0.5) + '" stroke="#b9b09d" stroke-width="1" vector-effect="non-scaling-stroke"/>' +
      '<path d="' + areaD + '" fill="url(#elevFill)" stroke="none"/>' +
      '<path d="' + lineD + '" fill="none" stroke="#23654a" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>' +
      '</svg>';
    const gain = summary ? Math.round(summary.gain) : 0;
    dom.elevChart.innerHTML =
      '<div class="elev-badges">' +
        '<span><b>' + Math.round(minE) + '</b> m mín</span>' +
        '<span class="elev-readout" id="elevReadout" hidden></span>' +
        '<span><b>' + Math.round(maxE) + '</b> m máx</span>' +
      '</div>' +
      '<div class="elev-plot" id="elevPlot">' + svg +
        '<span class="elev-cursor" id="elevCursor" hidden></span>' +
      '</div>' +
      '<div class="elev-axis"><span>0 km</span><span>+ ' + gain + ' m de subida</span><span>' + Geo.formatKm(dist) + ' km</span></div>';
    profile = {
      total: dist,
      series: series.map(function (s, idx) {
        return { d: s.d, e: s.e, xPct: coords[idx].xPct, yPct: coords[idx].yPct };
      })
    };
  }

  function onProfileMove(ev) {
    if (!profile) return;
    const plot = document.getElementById('elevPlot');
    if (!plot) return;
    const rect = plot.getBoundingClientRect();
    if (!rect.width) return;
    const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const target = frac * profile.total;
    const arr = profile.series;
    let lo = 0, hi = arr.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].d < target) lo = mid; else hi = mid;
    }
    const point = Math.abs(arr[lo].d - target) <= Math.abs(arr[hi].d - target) ? arr[lo] : arr[hi];
    const cursor = document.getElementById('elevCursor');
    const readout = document.getElementById('elevReadout');
    if (cursor) {
      cursor.hidden = false;
      cursor.style.left = point.xPct.toFixed(2) + '%';
      cursor.style.top = point.yPct.toFixed(2) + '%';
    }
    if (readout) {
      readout.hidden = false;
      readout.textContent = Geo.formatDistance(point.d) + ' · ' + Math.round(point.e) + ' m';
    }
  }

  function onProfileLeave() {
    const cursor = document.getElementById('elevCursor');
    const readout = document.getElementById('elevReadout');
    if (cursor) cursor.hidden = true;
    if (readout) readout.hidden = true;
  }

  /* ── Métricas e estados da interface ──────────────────────────── */

  function updateElevationButton(pts) {
    const btn = dom.btnElev;
    if (elevBusy) {
      btn.hidden = false;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> A calcular…';
      return;
    }
    let missing = 0;
    for (let i = 0; i < pts.length; i++) if (pts[i].ele == null) missing++;
    if (pts.length < 2 || missing === 0) { btn.hidden = true; return; }
    btn.hidden = false;
    btn.disabled = false;
    btn.textContent = missing < pts.length ? 'Atualizar elevação' : 'Calcular elevação';
    btn.title = 'Faltam elevações em ' + plural(missing, 'ponto', 'pontos');
  }

  function updateActionStates() {
    dom.btnUndo.disabled = history.past.length === 0;
    dom.btnRedo.disabled = history.future.length === 0;
    dom.btnReverse.disabled = state.points.length < 2;
    const nothing = state.points.length === 0 && state.waypoints.length === 0 &&
      state.routePoints.length === 0 &&
      state.name.trim() === '' && state.notes.trim() === '';
    dom.btnClear.disabled = nothing;
  }

  function updateMetrics() {
    const pts = state.points;
    const total = Geo.totalDistance(pts);
    dom.statDist.textContent = Geo.formatKm(total);
    dom.statPts.textContent = String(pts.length);
    dom.statWps.textContent = String(state.waypoints.length);
    const summary = Geo.elevationSummary(pts);
    dom.statGain.textContent = summary ? '+' + Math.round(summary.gain) + ' m' : '—';
    dom.statLoss.textContent = summary ? '−' + Math.round(summary.loss) + ' m' : '—';
    updateElevationButton(pts);
    renderProfile(pts, total, summary);
    if (dom.mtDist) dom.mtDist.textContent = Geo.formatKm(total) + ' km';
    updateActionStates();
  }

  function updateEmptyState() {
    const empty = state.points.length === 0 && state.waypoints.length === 0 && state.routePoints.length === 0;
    dom.emptyCard.hidden = !(empty && !emptyDismissed);
  }

  function updateHint() {
    dom.toolHint.textContent = HINTS[state.tool] || '';
  }

  function afterMutation() {
    renderRoute();
    renderWaypoints();
    renderRoutePoints();
    updateRouteUI();
    updateSelectionUI();
    updateMetrics();
    updateEmptyState();
    persist();
  }

  /* ── Rota automática ──────────────────────────────────────────── */

  function routePointLabel(i) {
    return i >= 0 && i < 26 ? String.fromCharCode(65 + i) : String(i + 1);
  }

  function routeModeLabel() {
    const def = Routing && Routing.MODES ? Routing.MODES[state.routeMode] : null;
    return def ? def.label : state.routeMode;
  }

  function setRouteStatus(message) {
    if (dom.routeStatus) dom.routeStatus.textContent = message || '';
  }

  function renderRoutePoints() {
    if (!routePinsGroup) return;
    routePinsGroup.clearLayers();
    if (state.tool !== 'route') return;
    const hit = isCoarse() ? 34 : 30;
    state.routePoints.forEach(function (p, i) {
      const label = routePointLabel(i);
      const cls = i === 0 ? ' is-start' : (i === state.routePoints.length - 1 ? ' is-end' : '');
      const icon = L.divIcon({
        className: 'route-pin-wrap',
        html: '<span class="route-pin' + cls + '">' + label + '</span>',
        iconSize: [hit, hit],
        iconAnchor: [hit / 2, hit / 2]
      });
      const marker = L.marker([p.lat, p.lon], {
        icon: icon, pane: 'routeHandles', draggable: true, interactive: true,
        keyboard: true, bubblingMouseEvents: false, autoPan: false,
        zIndexOffset: 800
      });
      marker.on('drag', function (ev) {
        const ll = ev.target.getLatLng();
        p.lat = Geo.round6(ll.lat);
        p.lon = Geo.round6(Geo.normalizeLon(ll.lng));
      });
      marker.on('dragend', function (ev) {
        const ll = ev.target.getLatLng();
        p.lat = Geo.round6(ll.lat);
        p.lon = Geo.round6(Geo.normalizeLon(ll.lng));
        renderRoutePoints();
        updateRouteUI();
        persist();
        if (state.routePoints.length >= 2) scheduleRouteTrace();
      });
      marker.on('contextmenu', function (ev) {
        if (ev.originalEvent) ev.originalEvent.preventDefault();
        removeRoutePoint(i);
      });
      marker.addTo(routePinsGroup);
      const el = marker.getElement();
      if (el) el.setAttribute('aria-label', 'Ponto ' + label + ' da rota (' + Geo.formatPair(p.lat, p.lon) + ')');
    });
  }

  function updateRouteUI() {
    if (!dom.routePanel) return;
    const show = state.tool === 'route' || state.routePoints.length > 0;
    dom.routePanel.hidden = !show;
    if (!show) return;
    dom.routeMode.value = state.routeMode;
    dom.routeModeHelp.textContent = ROUTE_MODE_HELP[state.routeMode] || '';
    const pts = state.routePoints;
    dom.routePointsList.innerHTML = pts.map(function (p, i) {
      const cls = i === 0 ? ' is-start' : (i === pts.length - 1 ? ' is-end' : '');
      return '<li class="route-point">' +
        '<span class="pin-letter' + cls + '">' + routePointLabel(i) + '</span>' +
        '<span class="route-point-coords">' + Geo.formatPair(p.lat, p.lon) + '</span>' +
        '<button type="button" class="pin-remove" data-remove-route-point="' + i + '" aria-label="Remover ponto ' + routePointLabel(i) + '" title="Remover ponto ' + routePointLabel(i) + '">×</button>' +
        '</li>';
    }).join('');
    dom.routePointsEmpty.hidden = pts.length > 0;
    dom.btnClearRoutePoints.hidden = pts.length === 0;
    dom.btnTraceRoute.disabled = routeBusy || pts.length < 2;
  }

  function addRoutePoint(lat, lon) {
    if (state.routePoints.length >= Routing.MAX_POINTS) {
      toast('Máximo de ' + Routing.MAX_POINTS + ' pontos de rota.', 'error', 3600);
      return false;
    }
    const p = {
      id: uid(),
      lat: Geo.round6(Math.max(-85, Math.min(85, lat))),
      lon: Geo.round6(Geo.normalizeLon(lon))
    };
    const last = state.routePoints[state.routePoints.length - 1];
    if (last && Geo.haversine(last, p) < 2) return false;
    state.routePoints.push(p);
    renderRoutePoints();
    updateRouteUI();
    persist();
    updateEmptyState();
    updateActionStates();
    if (state.routePoints.length === 1) {
      setRouteStatus('Ponto A marcado. Clica no mapa para marcar B.');
    } else {
      scheduleRouteTrace();
    }
    return true;
  }

  function removeRoutePoint(i) {
    if (!state.routePoints[i]) return;
    state.routePoints.splice(i, 1);
    renderRoutePoints();
    updateRouteUI();
    persist();
    updateEmptyState();
    updateActionStates();
    if (state.routePoints.length >= 2) {
      scheduleRouteTrace();
    } else {
      routeRequestSeq++;
      routeQueued = false;
      setRouteStatus(state.routePoints.length === 1 ? 'Só falta outro ponto para traçar a rota.' : 'Pontos de rota apagados.');
    }
  }

  function clearRoutePoints() {
    if (!state.routePoints.length) return;
    routeRequestSeq++;
    routeQueued = false;
    state.routePoints = [];
    renderRoutePoints();
    updateRouteUI();
    setRouteStatus('Pontos de rota limpos. A rota desenhada mantém-se.');
    persist();
    updateEmptyState();
    updateActionStates();
  }

  function scheduleRouteTrace() {
    if (state.routePoints.length < 2) return;
    if (routeBusy) {
      routeRequestSeq++; // invalida o pedido em curso
      routeQueued = true;
      updateRouteUI();
      return;
    }
    traceRoute();
  }

  async function traceRoute() {
    if (routeBusy) { routeQueued = true; return; }
    if (!Routing) {
      toast('O módulo de rotas não carregou. Recarrega a página.', 'error', 5000);
      return;
    }
    if (state.routePoints.length < 2) return;
    const seq = ++routeRequestSeq;
    const before = snapshot();
    const pts = state.routePoints.map(function (p) { return { lat: p.lat, lon: p.lon }; });
    const mode = state.routeMode;
    routeBusy = true;
    setRouteStatus('A traçar entre ' + routePointLabel(0) + ' e ' + routePointLabel(pts.length - 1) + ' (' + routeModeLabel().toLowerCase() + ')…');
    updateRouteUI();
    try {
      const raw = await Routing.lookup(pts, mode);
      if (seq !== routeRequestSeq) return;
      const prep = Geo.simplifyForEditing(raw, EDIT_POINT_LIMIT);
      const newPoints = prep.points.map(function (p) {
        return {
          lat: Geo.round6(p.lat),
          lon: Geo.round6(Geo.normalizeLon(p.lon)),
          ele: (typeof p.ele === 'number' && Number.isFinite(p.ele)) ? p.ele : null
        };
      });
      if (newPoints.length < 2) throw new Error('Não foi possível traçar caminho entre estes pontos.');
      if (JSON.stringify(newPoints) !== JSON.stringify(state.points)) {
        pushUndo(before);
        state.points = newPoints;
        state.selected = null;
      }
      afterMutation();
      const bounds = L.latLngBounds(newPoints.map(function (p) { return [p.lat, p.lon]; }));
      if (bounds.isValid() && !map.getBounds().contains(bounds)) fitToContent();
      const dist = Geo.formatDistance(Geo.totalDistance(state.points));
      setRouteStatus('Rota traçada · ' + dist + ' · ' + plural(state.points.length, 'ponto', 'pontos') + ' (' + routeModeLabel().toLowerCase() + ').');
      toast('Rota traçada pelas estradas/caminhos · ' + dist, 'success', 3800);
    } catch (err) {
      if (seq !== routeRequestSeq) return;
      const msg = (err && err.message) || 'Não foi possível traçar a rota.';
      setRouteStatus(msg);
      toast(msg, 'error', 6400);
    } finally {
      const stale = seq !== routeRequestSeq;
      routeBusy = false;
      updateRouteUI();
      if (!stale && routeQueued) {
        routeQueued = false;
        if (state.routePoints.length >= 2) traceRoute();
      }
    }
  }

  /* ── Ferramentas e edição ─────────────────────────────────────── */

  function setTool(tool) {
    if (!HINTS[tool] || !map) return;
    cancelFreehand();
    state.tool = tool;
    state.selected = null;
    const container = map.getContainer();
    container.dataset.tool = tool;
    if (tool === 'free') map.dragging.disable(); else map.dragging.enable();
    $$('.tool').forEach(function (btn) {
      const on = btn.dataset.tool === tool;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderRoute();
    renderRoutePoints();
    updateRouteUI();
    updateSelectionUI();
    updateHint();
  }

  function onMapClick(e) {
    if (!dom.modal || dom.modal.open) return;
    if (state.tool === 'route') {
      addRoutePoint(e.latlng.lat, e.latlng.lng);
    } else if (state.tool === 'draw') {
      const lat = Geo.round6(Math.max(-85, Math.min(85, e.latlng.lat)));
      const lon = Geo.round6(Geo.normalizeLon(e.latlng.lng));
      const last = state.points[state.points.length - 1];
      if (last && Geo.haversine(last, { lat: lat, lon: lon }) < 1.2) return;
      pushUndo(snapshot());
      state.points.push({ lat: lat, lon: lon, ele: null });
      state.selected = null;
      afterMutation();
    } else if (state.tool === 'edit') {
      if (state.selected !== null) { state.selected = null; updateSelectionUI(); }
    } else if (state.tool === 'mark') {
      openWaypointDialog({
        mode: 'new',
        lat: Geo.round6(e.latlng.lat),
        lon: Geo.round6(Geo.normalizeLon(e.latlng.lng))
      });
    }
  }

  function deleteVertex(i) {
    if (!state.points[i]) return;
    pushUndo(snapshot());
    state.points.splice(i, 1);
    state.selected = null;
    afterMutation();
  }

  function insertMidpoint(i) {
    const a = state.points[i];
    const b = state.points[i + 1];
    if (!a || !b) return;
    pushUndo(snapshot());
    state.points.splice(i + 1, 0, {
      lat: Geo.round6((a.lat + b.lat) / 2),
      lon: Geo.round6((a.lon + b.lon) / 2),
      ele: null
    });
    state.selected = i + 1;
    afterMutation();
  }

  function reverseRoute() {
    if (state.points.length < 2) return;
    pushUndo(snapshot());
    state.points.reverse();
    if (state.routePoints.length >= 2) state.routePoints.reverse();
    state.selected = null;
    afterMutation();
    toast('Sentido da rota invertido.', 'info', 2200);
  }

  async function clearRoute() {
    if (dom.btnClear.disabled) return;
    const ok = await confirmDialog({
      eyebrow: 'Limpar',
      title: 'Apagar esta rota?',
      body: 'Vais apagar ' + plural(state.points.length, 'ponto', 'pontos') + ' e ' +
        plural(state.waypoints.length, 'marco', 'marcos') + ' do mapa. Podes anular com Ctrl+Z.',
      confirmLabel: 'Limpar tudo',
      cancelLabel: 'Cancelar',
      danger: true
    });
    if (!ok) return;
    pushUndo(snapshot());
    routeRequestSeq++;
    routeQueued = false;
    state.points = [];
    state.waypoints = [];
    state.routePoints = [];
    state.name = '';
    state.notes = '';
    state.selected = null;
    emptyDismissed = false;
    dom.routeName.value = '';
    dom.routeNotes.value = '';
    setTool('draw');
    map.setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom, { animate: false });
    syncCoordPill();
    afterMutation();
    fitAfterRestore = true;
    toast('Rota limpa. Podes anular com Ctrl+Z.', 'info', 3000);
  }

  /* ── Mão livre (Pointer Events com captura) ───────────────────── */

  function pointerToPosition(ev) {
    const container = map.getContainer();
    const rect = container.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const latlng = map.containerPointToLatLng(L.point(x, y));
    return { x: x, y: y, lat: latlng.lat, lon: Geo.normalizeLon(latlng.lng) };
  }

  function onFreePointerDown(ev) {
    if (state.tool !== 'free' || freehand || !dom.modal || dom.modal.open) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (ev.isPrimary === false) return;
    if (!map.dragging.enabled()) { /* já desativado pelo modo free */ }
    const pos = pointerToPosition(ev);
    ev.preventDefault();
    const preview = L.polyline([[pos.lat, pos.lon]], {
      pane: 'routePreview', color: '#15271e', weight: 3, opacity: .9,
      dashArray: '1 7', lineCap: 'round', interactive: false
    }).addTo(map);
    freehand = {
      pointerId: ev.pointerId,
      snap: snapshot(),
      samples: [{ x: pos.x, y: pos.y, lat: pos.lat, lon: pos.lon }],
      preview: preview
    };
    const container = map.getContainer();
    try { container.setPointerCapture(ev.pointerId); } catch (e) { /* sem captura */ }
    container.classList.add('is-freehand');
  }

  function addFreeSample(ev) {
    if (!freehand) return;
    const pos = pointerToPosition(ev);
    const samples = freehand.samples;
    const last = samples[samples.length - 1];
    if (last) {
      const dx = pos.x - last.x, dy = pos.y - last.y;
      if (dx * dx + dy * dy < 16) return; // amostra a menos de 4 px
    }
    samples.push({ x: pos.x, y: pos.y, lat: pos.lat, lon: pos.lon });
    if (samples.length > 9000) { finishFreehand(); return; }
    if (freehand.preview) {
      freehand.preview.setLatLngs(samples.map(function (s) { return [s.lat, s.lon]; }));
    }
  }

  function onFreePointerMove(ev) {
    if (!freehand || ev.pointerId !== freehand.pointerId) return;
    if (ev.pointerType === 'mouse' && ev.buttons === 0) { finishFreehand(); return; }
    ev.preventDefault();
    addFreeSample(ev);
  }

  function onFreePointerUp(ev) {
    if (!freehand || ev.pointerId !== freehand.pointerId) return;
    finishFreehand();
  }

  function releaseFreehand(container, fh) {
    try {
      if (container.hasPointerCapture && container.hasPointerCapture(fh.pointerId)) {
        container.releasePointerCapture(fh.pointerId);
      }
    } catch (e) { /* ignorar */ }
    container.classList.remove('is-freehand');
    if (fh.preview) map.removeLayer(fh.preview);
  }

  function cancelFreehand() {
    if (!freehand) return;
    const fh = freehand;
    freehand = null;
    if (map) releaseFreehand(map.getContainer(), fh);
  }

  function finishFreehand() {
    if (!freehand) return;
    const fh = freehand;
    freehand = null;
    releaseFreehand(map.getContainer(), fh);
    if (!fh.samples || fh.samples.length < 2) return;

    const simplified = Geo.rdp(fh.samples, 2.4);
    const newPts = [];
    for (let i = 0; i < simplified.length; i++) {
      const s = simplified[i];
      const lat = Geo.round6(s.lat);
      const lon = Geo.round6(s.lon);
      const prev = newPts.length ? newPts[newPts.length - 1] : state.points[state.points.length - 1];
      if (prev && Geo.haversine(prev, { lat: lat, lon: lon }) < 1.2) continue;
      newPts.push({ lat: lat, lon: lon, ele: null });
    }
    if (!newPts.length) return;
    pushUndo(fh.snap);
    for (let k = 0; k < newPts.length; k++) state.points.push(newPts[k]);
    state.selected = null;
    afterMutation();
  }

  /* ── Elevação (OpenTopoData) ──────────────────────────────────── */

  async function handleElevation() {
    if (elevBusy) return;
    const targets = state.points.filter(function (p) { return p.ele == null; });
    if (!targets.length) return;
    elevBusy = true;
    updateMetrics();
    try {
      const eles = await Elevation.lookup(targets);
      elevBusy = false;
      let applied = 0;
      for (let i = 0; i < targets.length; i++) {
        const val = eles[i];
        if (val != null && Number.isFinite(val) && state.points.indexOf(targets[i]) !== -1) {
          targets[i].ele = val;
          applied++;
        }
      }
      afterMutation();
      if (applied === 0) {
        toast('Não foi possível obter elevação para estes pontos.', 'error', 5200);
      } else if (applied < targets.length) {
        toast('Elevação obtida para ' + applied + ' de ' + targets.length + ' pontos.', 'info', 4600);
      } else {
        toast('Elevação calculada para ' + plural(applied, 'ponto', 'pontos') + '.', 'success', 3200);
      }
    } catch (err) {
      elevBusy = false;
      updateMetrics();
      toast((err && err.message) || 'Não foi possível calcular a elevação.', 'error', 6500);
    }
  }

  /* ── Importar / exportar GPX ──────────────────────────────────── */

  function fitToContent() {
    const coords = state.points.map(function (p) { return [p.lat, p.lon]; })
      .concat(state.waypoints.map(function (w) { return [w.lat, w.lon]; }))
      .concat(state.routePoints.map(function (p) { return [p.lat, p.lon]; }));
    if (!coords.length) return;
    const bounds = L.latLngBounds(coords);
    if (!bounds.isValid()) return;
    const north = bounds.getNorth(), south = bounds.getSouth();
    const east = bounds.getEast(), west = bounds.getWest();
    if ((north - south) < 1e-6 && (east - west) < 1e-6) {
      map.setView(bounds.getCenter(), 15, { animate: false });
    } else {
      map.fitBounds(bounds, { padding: [58, 58], maxZoom: 16, animate: false });
    }
    syncCoordPill();
  }

  function applyImport(parsed, track, fileName) {
    let newPoints = [];
    let tolerance = 0;
    let originalCount = 0;
    if (track) {
      originalCount = track.points.length;
      const simplified = Geo.simplifyForEditing(track.points, EDIT_POINT_LIMIT);
      tolerance = simplified.tolerance;
      newPoints = simplified.points.map(function (p) {
        return {
          lat: Geo.round6(p.lat),
          lon: Geo.round6(Geo.normalizeLon(p.lon)),
          ele: (typeof p.ele === 'number' && Number.isFinite(p.ele)) ? p.ele : null
        };
      });
    }
    const newWps = parsed.waypoints.slice(0, 500).map(function (w) {
      return {
        id: uid(),
        lat: Geo.round6(w.lat),
        lon: Geo.round6(Geo.normalizeLon(w.lon)),
        name: String(w.name || 'Marco').slice(0, 60) || 'Marco',
        type: WP_TYPES[w.type] ? w.type : 'other'
      };
    });

    const base = String(fileName || '').replace(/\.gpx$/i, '').replace(/[_-]+/g, ' ').trim();
    const rawName = (track && track.name ? track.name.trim() : '') || parsed.name || base || 'Rota importada';

    pushUndo(snapshot());
    routeRequestSeq++;
    routeQueued = false;
    state.points = newPoints;
    state.waypoints = newWps;
    state.routePoints = [];
    state.name = rawName.slice(0, 80);
    state.notes = String((track && track.desc) || parsed.desc || '').trim().slice(0, 400);
    dom.routeName.value = state.name;
    dom.routeNotes.value = state.notes;
    state.selected = null;
    emptyDismissed = false;
    setTool('edit');
    afterMutation();
    fitToContent();

    let msg;
    if (!track) {
      msg = 'GPX importado · ' + plural(newWps.length, 'marco', 'marcos') + ' (sem trilho)';
    } else {
      msg = 'GPX importado · ' + plural(newPoints.length, 'ponto', 'pontos');
      if (originalCount > newPoints.length) {
        const tolText = Geo.formatDecimal(tolerance, tolerance % 1 === 0 ? 0 : 1);
        msg += ' (de ' + originalCount + ' pontos, simplificado para edição · tolerância ' + tolText + ' m)';
      }
      if (newWps.length) msg += ' · ' + plural(newWps.length, 'marco', 'marcos');
    }
    toast(msg, 'success', 6800);
  }

  async function handleFile(file) {
    if (!file) return;
    if (!/\.gpx$/i.test(file.name) && file.type !== 'application/gpx+xml') {
      await alertDialog({
        eyebrow: 'Importar', title: 'Ficheiro não suportado',
        message: 'Escolhe um ficheiro com extensão .gpx (por exemplo, um track exportado do Wikiloc, OsmAnd ou Garmin).'
      });
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      await alertDialog({
        eyebrow: 'Importar', title: 'Ficheiro demasiado grande',
        message: 'O GPX tem mais de 30 MB. Exporta apenas o trilho que queres editar e tenta outra vez.'
      });
      return;
    }
    let text;
    try {
      text = await file.text();
    } catch (e) {
      await alertDialog({
        eyebrow: 'Importar', title: 'Não foi possível abrir',
        message: 'Não consegui ler o ficheiro. Verifica se não está a ser usado por outro programa e tenta novamente.'
      });
      return;
    }
    let parsed;
    try {
      parsed = GPX.parseGpx(text);
    } catch (err) {
      await alertDialog({
        eyebrow: 'Importar GPX', title: 'GPX inválido',
        message: (err && err.message) || 'O ficheiro não pôde ser lido como GPX.'
      });
      return;
    }

    const tracks = parsed.tracks.filter(function (t) { return t.points.length >= 1; });
    let track = null;
    if (tracks.length > 1) {
      track = await chooseTrackDialog(tracks);
      if (!track) return;
    } else if (tracks.length === 1) {
      track = tracks[0];
    }

    const hasExisting = state.points.length > 0 || state.waypoints.length > 0;
    if (hasExisting) {
      const ok = await confirmDialog({
        eyebrow: 'Importar GPX',
        title: 'Substituir a rota atual?',
        bodyHtml: 'O ficheiro <strong>' + esc(file.name) + '</strong> vai substituir o traçado e os marcos que tens no mapa. Podes anular com <strong>Ctrl+Z</strong>.',
        confirmLabel: 'Substituir',
        cancelLabel: 'Cancelar'
      });
      if (!ok) return;
    }
    applyImport(parsed, track, file.name);
  }

  async function exportRoute() {
    const pts = state.points;
    const wps = state.waypoints;
    const wpsOnly = pts.length === 0 && wps.length > 0;
    if (pts.length < 2 && !wpsOnly) {
      toast(pts.length === 0
        ? 'Adiciona pontos à rota antes de exportar em GPX.'
        : 'Adiciona pelo menos 2 pontos à rota para exportar em GPX.', 'error', 4400);
      return;
    }
    let xml;
    try {
      xml = GPX.buildGpx({ name: state.name, notes: state.notes, points: pts, waypoints: wps });
    } catch (err) {
      toast('Não foi possível gerar o GPX: ' + ((err && err.message) || 'erro inesperado.'), 'error', 5200);
      return;
    }
    const filename = Geo.slugify(state.name && state.name.trim() ? state.name : 'rota') + '.gpx';
    const blob = new Blob([xml], { type: 'application/gpx+xml;charset=utf-8' });

    // Telemóvel: folha de partilha nativa (guardar em Ficheiros, enviar por email,
    // abrir no OsmAnd/Google Earth…). Se não estiver disponível, descarrega o ficheiro.
    if (isCoarse() && typeof navigator.canShare === 'function' && typeof navigator.share === 'function') {
      try {
        const shareFile = new File([blob], filename, { type: 'application/gpx+xml' });
        if (navigator.canShare({ files: [shareFile] })) {
          await navigator.share({ files: [shareFile], title: (state.name && state.name.trim()) ? state.name.trim() : 'Rota GPX' });
          toast('GPX pronto a guardar ou partilhar · ' + filename, 'success', 3600);
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return; // o utilizador cancelou a partilha
        // qualquer outra falha segue para o descarregamento normal
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    toast('GPX exportado · ' + filename, 'success', 3600);
  }

  /* ── Gaveta do editor em ecrãs pequenos ───────────────────────── */

  function openPanel() {
    dom.app.classList.add('is-panel-open');
    dom.mobileToggle.setAttribute('aria-expanded', 'true');
    setTimeout(function () { if (dom.app.classList.contains('is-panel-open')) dom.btnClosePanel.focus(); }, 60);
    if (state.tool === 'route' && dom.panelScroll && dom.routePanel && !dom.routePanel.hidden) {
      setTimeout(function () {
        if (!dom.app.classList.contains('is-panel-open')) return;
        const top = dom.routePanel.offsetTop - dom.panelScroll.offsetTop - 8;
        dom.panelScroll.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }, 340);
    }
  }

  function closePanel() {
    dom.app.classList.remove('is-panel-open');
    dom.mobileToggle.setAttribute('aria-expanded', 'false');
    if (dom.sidebar.contains(document.activeElement)) dom.mobileToggle.focus();
  }

  /* ── Arrastar e largar GPX ────────────────────────────────────── */

  function isFileDrag(ev) {
    if (!ev.dataTransfer) return false;
    const types = ev.dataTransfer.types;
    if (!types) return false;
    for (let i = 0; i < types.length; i++) if (types[i] === 'Files') return true;
    return false;
  }

  function hideDrop() {
    dragDepth = 0;
    dom.dropOverlay.classList.remove('is-active');
    dom.dropOverlay.setAttribute('aria-hidden', 'true');
  }

  /* ── Ligações da interface ────────────────────────────────────── */

  function bindUI() {
    $$('.tool').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setTool(btn.dataset.tool);
        if (isMobile()) closePanel();
      });
    });
    $$('.basemap-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { setBasemap(btn.dataset.base); });
    });

    dom.routeName.addEventListener('input', function () { state.name = dom.routeName.value; persist(); updateActionStates(); });
    dom.routeNotes.addEventListener('input', function () { state.notes = dom.routeNotes.value; persist(); updateActionStates(); });
    dom.routeName.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); dom.routeName.blur(); } });

    dom.btnUndo.addEventListener('click', undo);
    dom.btnRedo.addEventListener('click', redo);
    dom.btnReverse.addEventListener('click', reverseRoute);
    dom.btnClear.addEventListener('click', clearRoute);
    dom.btnExport.addEventListener('click', exportRoute);
    dom.btnImport.addEventListener('click', function () { dom.fileInput.click(); });
    dom.emptyImport.addEventListener('click', function () { dom.fileInput.click(); });
    dom.emptyDraw.addEventListener('click', function () {
      emptyDismissed = true;
      setTool('draw');
      updateEmptyState();
    });
    dom.fileInput.addEventListener('change', function () {
      const file = dom.fileInput.files && dom.fileInput.files[0];
      dom.fileInput.value = '';
      if (file) handleFile(file);
    });
    dom.btnElev.addEventListener('click', handleElevation);
    dom.routeMode.addEventListener('change', function () {
      state.routeMode = ROUTE_MODE_KEYS.indexOf(dom.routeMode.value) !== -1 ? dom.routeMode.value : 'offroad';
      dom.routeMode.value = state.routeMode;
      persist();
      updateRouteUI();
      if (state.routePoints.length >= 2) scheduleRouteTrace();
      else setRouteStatus('Preferência guardada: ' + routeModeLabel().toLowerCase() + '.');
    });
    dom.btnTraceRoute.addEventListener('click', function () { traceRoute(); });
    dom.btnClearRoutePoints.addEventListener('click', clearRoutePoints);
    dom.routePointsList.addEventListener('click', function (ev) {
      const btn = ev.target.closest ? ev.target.closest('[data-remove-route-point]') : null;
      if (!btn) return;
      removeRoutePoint(parseInt(btn.getAttribute('data-remove-route-point'), 10));
    });
    dom.ctxDelete.addEventListener('click', function () {
      if (state.selected !== null) deleteVertex(state.selected);
    });

    dom.elevChart.addEventListener('pointermove', onProfileMove);
    dom.elevChart.addEventListener('pointerleave', onProfileLeave);

    dom.mobileToggle.addEventListener('click', openPanel);
    dom.btnClosePanel.addEventListener('click', closePanel);
    dom.panelScrim.addEventListener('click', closePanel);

    dom.modal.addEventListener('close', function () {
      const cb = modalCleanup;
      modalCleanup = null;
      if (typeof cb === 'function') cb();
    });
    dom.modal.addEventListener('click', function (ev) {
      if (ev.target === dom.modal) dom.modal.close(); // clique no fundo escurecido
    });

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', function () { if (freehand) finishFreehand(); });

    window.addEventListener('dragenter', function (ev) {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      dragDepth++;
      dom.dropOverlay.classList.add('is-active');
      dom.dropOverlay.setAttribute('aria-hidden', 'false');
    });
    window.addEventListener('dragover', function (ev) {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', function (ev) {
      if (!isFileDrag(ev)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) hideDrop();
    });
    window.addEventListener('drop', function (ev) {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      hideDrop();
      if (dom.modal && dom.modal.open) return;
      const files = ev.dataTransfer && ev.dataTransfer.files;
      if (files && files.length) handleFile(files[0]);
    });
  }

  function onKeyDown(ev) {
    if (dom.modal && dom.modal.open) return;
    const t = ev.target || {};
    const tag = (t.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable) return;
    const key = (ev.key || '').toLowerCase();
    const mod = ev.ctrlKey || ev.metaKey;

    if (mod && key === 'z') {
      ev.preventDefault();
      if (ev.shiftKey) redo(); else undo();
      return;
    }
    if (mod && key === 'y') { ev.preventDefault(); redo(); return; }
    if (mod || ev.altKey) return;

    if (key === 'r') { setTool('route'); }
    else if (key === 'd') { setTool('draw'); }
    else if (key === 'e') { setTool('edit'); }
    else if (key === 'l') { setTool('free'); }
    else if (key === 'w') { setTool('mark'); }
    else if (key === 'delete' || key === 'backspace') {
      if (state.tool === 'edit' && state.selected !== null) {
        ev.preventDefault();
        deleteVertex(state.selected);
      } else if (state.tool === 'route' && state.routePoints.length) {
        ev.preventDefault();
        removeRoutePoint(state.routePoints.length - 1);
      }
    } else if (key === 'escape') {
      if (freehand) { cancelFreehand(); return; }
      if (state.tool === 'edit' && state.selected !== null) {
        state.selected = null;
        updateSelectionUI();
        return;
      }
      if (dom.app.classList.contains('is-panel-open')) closePanel();
    }
  }

  /* ── Arranque ─────────────────────────────────────────────────── */

  function cacheDom() {
    const ids = [
      'app', 'sidebar', 'panelScrim', 'panelScroll', 'btnClosePanel', 'routeName', 'routeNotes',
      'statDist', 'statGain', 'statLoss', 'statPts', 'statWps', 'btnElev', 'elevChart',
      'toolHint', 'contextBar', 'ctxLabel', 'ctxCoords', 'ctxDelete',
      'routePanel', 'routeMode', 'routeModeHelp', 'routePointsList', 'routePointsEmpty',
      'btnTraceRoute', 'btnClearRoutePoints', 'routeStatus',
      'btnUndo', 'btnRedo', 'btnReverse', 'btnClear', 'btnExport', 'btnImport', 'fileInput',
      'coordPill', 'emptyCard', 'emptyDraw', 'emptyImport', 'dropOverlay',
      'mobileToggle', 'mtDist', 'modal', 'toasts'
    ];
    ids.forEach(function (id) { dom[id] = document.getElementById(id); });
  }

  function init() {
    cacheDom();
    initMap();
    bindUI();

    const stored = sanitizeStored(loadStored());
    state.name = stored.name;
    state.notes = stored.notes;
    state.points = stored.points;
    state.waypoints = stored.waypoints;
    state.routePoints = stored.routePoints;
    state.routeMode = stored.routeMode;
    dom.routeName.value = state.name;
    dom.routeNotes.value = state.notes;

    setBasemap(stored.basemap || 'sat');
    setTool('draw');
    afterMutation();
    if (state.points.length || state.waypoints.length || state.routePoints.length) fitToContent();
  }

  function registerOffline() {
    if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline é opcional */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  if (document.readyState === 'complete') registerOffline();
  else window.addEventListener('load', registerOffline);
})();
