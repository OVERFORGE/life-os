export interface ObsidianGraphNode {
  entityId: string;
  displayName: string;
  kind?: string;
  summary?: string;
  mentionCount?: number;
}

export interface ObsidianGraphEdge {
  fromEntityId: string;
  toEntityId: string;
  relationType?: string;
  label?: string;
  validTo?: string | null;
  lifecycleStatus?: string;
}

export interface ObsidianGraphPayload {
  nodes: ObsidianGraphNode[];
  edges: ObsidianGraphEdge[];
}

export function buildObsidianGraphHtml(initialGraph?: ObsidianGraphPayload | null): string {
  const safeInitial = JSON.stringify(initialGraph || { nodes: [], edges: [] });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background-color: #111113;
    background-image: radial-gradient(rgba(255, 255, 255, 0.06) 1px, transparent 1px);
    background-size: 18px 18px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }
  svg {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
  }
  .hud {
    position: absolute;
    right: 10px;
    bottom: 10px;
    display: flex;
    gap: 6px;
    z-index: 10;
  }
  .hud-btn {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: rgba(23, 23, 26, 0.92);
    border: 1px solid #23242A;
    color: #C5C2BA;
    font-size: 14px;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .empty-state {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #85827A;
    font-size: 12px;
    pointer-events: none;
  }
</style>
</head>
<body>
<svg id="graph-svg" viewBox="0 0 600 420" preserveAspectRatio="xMidYMid meet">
  <defs>
    <radialGradient id="me-glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#D98B2B" stop-opacity="0.45" />
      <stop offset="60%" stop-color="#D98B2B" stop-opacity="0.12" />
      <stop offset="100%" stop-color="#D98B2B" stop-opacity="0" />
    </radialGradient>
  </defs>
  <g id="viewport">
    <g id="edges-layer"></g>
    <g id="nodes-layer"></g>
  </g>
</svg>
<div id="empty-msg" class="empty-state" style="display:none;">No connections mapped yet</div>
<div class="hud">
  <button id="zoom-in" class="hud-btn" type="button">+</button>
  <button id="zoom-out" class="hud-btn" type="button">−</button>
  <button id="zoom-reset" class="hud-btn" type="button">⟲</button>
</div>
<script>
(function () {
  var VIEW_W = 600;
  var VIEW_H = 420;
  var CENTER_X = VIEW_W / 2;
  var CENTER_Y = VIEW_H / 2;

  var KIND_COLOR = {
    person: '#F5E6C8',
    project: '#6B8E7B',
    place: '#7AA2B8',
    organization: '#B59268',
    org: '#B59268',
    goal: '#8BB09B',
    topic: '#C5C2BA',
    skill: '#C5C2BA',
    habit: '#6B8E7B',
    event: '#7AA2B8',
    other: '#9BA1A6'
  };

  function hashSeed(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  function getNodeColor(node) {
    var name = String(node.displayName || '').trim().toLowerCase();
    if (name === 'me') return '#D98B2B';
    var k = String(node.kind || 'other').toLowerCase();
    return KIND_COLOR[k] || '#9BA1A6';
  }

  var svg = document.getElementById('graph-svg');
  var viewport = document.getElementById('viewport');
  var edgesLayer = document.getElementById('edges-layer');
  var nodesLayer = document.getElementById('nodes-layer');
  var emptyMsg = document.getElementById('empty-msg');

  var graph = ${safeInitial};
  var bodies = new Map();
  var degreeMap = new Map();
  var bundledEdges = [];
  var selectedId = null;
  var zoom = 1;
  var pan = { x: 0, y: 0 };
  var energy = 1;
  var raf = 0;

  var dragState = {
    mode: null,
    nodeId: null,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
    moved: false
  };

  function svgPoint(clientX, clientY) {
    var rect = svg.getBoundingClientRect();
    var sx = ((clientX - rect.left) / Math.max(1, rect.width)) * VIEW_W;
    var sy = ((clientY - rect.top) / Math.max(1, rect.height)) * VIEW_H;
    return {
      x: (sx - CENTER_X - pan.x) / zoom + CENTER_X,
      y: (sy - CENTER_Y - pan.y) / zoom + CENTER_Y
    };
  }

  function applyTransform() {
    viewport.setAttribute(
      'transform',
      'translate(' + (CENTER_X + pan.x) + ',' + (CENTER_Y + pan.y) + ') scale(' + zoom + ') translate(' + (-CENTER_X) + ',' + (-CENTER_Y) + ')'
    );
  }

  function rebuildGraph(nextGraph) {
    graph = nextGraph || { nodes: [], edges: [] };
    var nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
    var edges = Array.isArray(graph.edges) ? graph.edges : [];

    emptyMsg.style.display = nodes.length === 0 ? 'flex' : 'none';

    degreeMap = new Map();
    var nodeIds = new Set();
    nodes.forEach(function (n) { nodeIds.add(n.entityId); });

    var validEdges = edges.filter(function (e) {
      return nodeIds.has(e.fromEntityId) && nodeIds.has(e.toEntityId);
    });

    validEdges.forEach(function (e) {
      degreeMap.set(e.fromEntityId, (degreeMap.get(e.fromEntityId) || 0) + 1);
      degreeMap.set(e.toEntityId, (degreeMap.get(e.toEntityId) || 0) + 1);
    });

    // Bundle parallel edges between same pair
    var bundleMap = new Map();
    validEdges.forEach(function (e) {
      var a = e.fromEntityId < e.toEntityId ? e.fromEntityId : e.toEntityId;
      var b = e.fromEntityId < e.toEntityId ? e.toEntityId : e.fromEntityId;
      var isPast = Boolean(e.validTo) || e.lifecycleStatus === 'superseded';
      var key = a + '::' + b + '::' + (isPast ? 'past' : 'active');
      if (!bundleMap.has(key)) {
        bundleMap.set(key, { key: key, a: a, b: b, isPast: isPast });
      }
    });
    bundledEdges = Array.from(bundleMap.values());

    var nextBodies = new Map();
    var count = Math.max(1, nodes.length);
    nodes.forEach(function (n, idx) {
      var existing = bodies.get(n.entityId);
      if (existing) {
        existing.node = n;
        nextBodies.set(n.entityId, existing);
      } else {
        var isMe = String(n.displayName || '').trim().toLowerCase() === 'me';
        var angle = (idx / count) * Math.PI * 2 + hashSeed(n.entityId) * 0.4;
        var rad = isMe ? 0 : 85 + (idx % 3) * 42;
        nextBodies.set(n.entityId, {
          id: n.entityId,
          node: n,
          x: CENTER_X + Math.cos(angle) * rad,
          y: CENTER_Y + Math.sin(angle) * rad,
          vx: 0,
          vy: 0
        });
      }
    });
    bodies = nextBodies;
    zoom = nodes.length > 18 ? 0.72 : nodes.length > 10 ? 0.86 : 1;
    pan = { x: 0, y: 0 };
    energy = 1;
    applyTransform();
    buildDom();
    startLoop();
  }

  function stepPhysics() {
    var list = Array.from(bodies.values());
    if (list.length === 0) return;

    var repulsion = 6500 + list.length * 160;
    var springLen = 115;
    var springK = 0.024;
    var gravity = 0.0085;
    var damping = 0.84;

    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      for (var j = i + 1; j < list.length; j++) {
        var b = list[j];
        var dx = b.x - a.x;
        var dy = b.y - a.y;
        var distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (hashSeed(a.id) - 0.5) * 2;
          dy = (hashSeed(b.id) - 0.5) * 2;
          distSq = dx * dx + dy * dy + 1;
        }
        var dist = Math.sqrt(distSq);
        var force = repulsion / Math.max(90, distSq);
        var fx = (dx / dist) * force;
        var fy = (dy / dist) * force;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    bundledEdges.forEach(function (edge) {
      var a = bodies.get(edge.a);
      var b = bodies.get(edge.b);
      if (!a || !b) return;
      var dx = b.x - a.x;
      var dy = b.y - a.y;
      var dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      var delta = (dist - springLen) * springK;
      var fx = (dx / dist) * delta;
      var fy = (dy / dist) * delta;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    });

    list.forEach(function (b) {
      if (b.fx !== undefined && b.fy !== undefined) {
        b.x = b.fx;
        b.y = b.fy;
        b.vx = 0;
        b.vy = 0;
        return;
      }
      b.vx = (b.vx + (CENTER_X - b.x) * gravity) * damping;
      b.vy = (b.vy + (CENTER_Y - b.y) * gravity) * damping;
      b.x += b.vx * Math.min(1, energy + 0.25);
      b.y += b.vy * Math.min(1, energy + 0.25);
    });
  }

  var edgeEls = [];
  var nodeEls = [];

  function buildDom() {
    edgesLayer.innerHTML = '';
    nodesLayer.innerHTML = '';
    edgeEls = [];
    nodeEls = [];

    bundledEdges.forEach(function (edge) {
      var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('stroke', '#32343D');
      line.setAttribute('stroke-width', '1.1');
      if (edge.isPast) line.setAttribute('stroke-dasharray', '4 4');
      edgesLayer.appendChild(line);
      edgeEls.push({ edge: edge, el: line });
    });

    bodies.forEach(function (body) {
      var n = body.node;
      var deg = degreeMap.get(n.entityId) || 0;
      var isMe = String(n.displayName || '').trim().toLowerCase() === 'me';
      var r = isMe ? 15 : Math.min(11, 5.5 + Math.sqrt(deg + (n.mentionCount || 1) * 0.35) * 1.6);
      var color = getNodeColor(n);

      var g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('data-entity-id', n.entityId);

      if (isMe) {
        var glow = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        glow.setAttribute('r', String(r + 12));
        glow.setAttribute('fill', 'url(#me-glow)');
        g.appendChild(glow);
      }

      var halo = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      halo.setAttribute('r', String(r + 4));
      halo.setAttribute('fill', color);
      halo.setAttribute('fill-opacity', '0');
      halo.setAttribute('stroke', color);
      halo.setAttribute('stroke-opacity', '0');
      halo.setAttribute('stroke-width', '1');
      g.appendChild(halo);

      var circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('r', String(r));
      circle.setAttribute('fill', color);
      circle.setAttribute('stroke', '#0B0B0C');
      circle.setAttribute('stroke-width', '1.4');
      g.appendChild(circle);

      var text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('y', String(r + 13));
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('fill', isMe ? '#F7F5F0' : '#C5C2BA');
      text.setAttribute('font-size', isMe ? '11' : '10');
      text.setAttribute('font-weight', isMe ? '700' : '500');
      var label = String(n.displayName || '');
      text.textContent = label.length > 18 ? label.slice(0, 16) + '…' : label;
      g.appendChild(text);

      g.addEventListener('touchstart', function (ev) {
        ev.stopPropagation();
        var t = ev.touches && ev.touches[0];
        if (!t) return;
        dragState.mode = 'node';
        dragState.nodeId = n.entityId;
        dragState.startX = t.clientX;
        dragState.startY = t.clientY;
        dragState.moved = false;
      }, { passive: true });

      nodesLayer.appendChild(g);
      nodeEls.push({ body: body, g: g, halo: halo, text: text, r: r, color: color });
    });
  }

  function updatePositions() {
    var connected = new Set();
    if (selectedId) {
      connected.add(selectedId);
      bundledEdges.forEach(function (e) {
        if (e.a === selectedId) connected.add(e.b);
        if (e.b === selectedId) connected.add(e.a);
      });
    }

    edgeEls.forEach(function (item) {
      var a = bodies.get(item.edge.a);
      var b = bodies.get(item.edge.b);
      if (!a || !b) return;
      item.el.setAttribute('x1', a.x.toFixed(1));
      item.el.setAttribute('y1', a.y.toFixed(1));
      item.el.setAttribute('x2', b.x.toFixed(1));
      item.el.setAttribute('y2', b.y.toFixed(1));

      var active = !selectedId || item.edge.a === selectedId || item.edge.b === selectedId;
      item.el.setAttribute('stroke', selectedId && active ? '#D98B2B' : '#32343D');
      item.el.setAttribute('stroke-opacity', selectedId ? (active ? '0.8' : '0.14') : '0.55');
    });

    nodeEls.forEach(function (item) {
      var b = item.body;
      item.g.setAttribute('transform', 'translate(' + b.x.toFixed(1) + ',' + b.y.toFixed(1) + ')');
      var isSel = selectedId === b.id;
      var isNeighbor = !selectedId || connected.has(b.id);
      item.g.setAttribute('opacity', isNeighbor ? '1' : '0.18');
      item.halo.setAttribute('fill-opacity', isSel ? '0.2' : '0');
      item.halo.setAttribute('stroke-opacity', isSel ? '0.7' : '0');
      item.text.setAttribute('fill', isSel ? '#F7F5F0' : '#C5C2BA');
    });
  }

  function tick() {
    raf = 0;
    stepPhysics();
    updatePositions();
    energy = Math.max(0.08, energy * 0.985);
    if (energy > 0.09 || dragState.mode === 'node') {
      raf = requestAnimationFrame(tick);
    }
  }

  function startLoop() {
    if (!raf) raf = requestAnimationFrame(tick);
  }

  svg.addEventListener('touchstart', function (ev) {
    var t = ev.touches && ev.touches[0];
    if (!t) return;
    dragState.mode = 'pan';
    dragState.nodeId = null;
    dragState.startX = t.clientX;
    dragState.startY = t.clientY;
    dragState.origPanX = pan.x;
    dragState.origPanY = pan.y;
    dragState.moved = false;
  }, { passive: true });

  window.addEventListener('touchmove', function (ev) {
    if (!dragState.mode) return;
    var t = ev.touches && ev.touches[0];
    if (!t) return;
    var dx = t.clientX - dragState.startX;
    var dy = t.clientY - dragState.startY;
    if (Math.hypot(dx, dy) > 5) dragState.moved = true;

    if (dragState.mode === 'node' && dragState.nodeId) {
      var body = bodies.get(dragState.nodeId);
      if (body) {
        var pt = svgPoint(t.clientX, t.clientY);
        body.fx = pt.x;
        body.fy = pt.y;
        energy = 0.7;
        startLoop();
      }
    } else if (dragState.mode === 'pan') {
      var rect = svg.getBoundingClientRect();
      pan.x = dragState.origPanX + (dx / Math.max(1, rect.width)) * VIEW_W;
      pan.y = dragState.origPanY + (dy / Math.max(1, rect.height)) * VIEW_H;
      applyTransform();
    }
  }, { passive: true });

  window.addEventListener('touchend', function () {
    if (dragState.mode === 'node' && dragState.nodeId) {
      var body = bodies.get(dragState.nodeId);
      if (body) {
        body.fx = undefined;
        body.fy = undefined;
      }
      if (!dragState.moved) {
        selectedId = selectedId === dragState.nodeId ? null : dragState.nodeId;
        updatePositions();
        if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
          var selNode = selectedId && bodies.get(selectedId) ? bodies.get(selectedId).node : null;
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'selectNode',
            node: selNode
          }));
        }
      }
    } else if (dragState.mode === 'pan' && !dragState.moved && selectedId) {
      selectedId = null;
      updatePositions();
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'selectNode', node: null }));
      }
    }
    dragState.mode = null;
    dragState.nodeId = null;
  }, { passive: true });

  document.getElementById('zoom-in').addEventListener('click', function () {
    zoom = Math.min(2.4, zoom * 1.2);
    applyTransform();
  });
  document.getElementById('zoom-out').addEventListener('click', function () {
    zoom = Math.max(0.45, zoom * 0.82);
    applyTransform();
  });
  document.getElementById('zoom-reset').addEventListener('click', function () {
    pan = { x: 0, y: 0 };
    selectedId = null;
    rebuildGraph(graph);
  });

  window.__setGraphData = function (nextGraph) {
    rebuildGraph(nextGraph);
  };

  rebuildGraph(graph);
})();
</script>
</body>
</html>`;
}
