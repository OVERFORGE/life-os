export type AvenBlobVariant = 'hero' | 'mini' | 'voice';

export interface AvenBlobHtmlOptions {
  variant?: AvenBlobVariant;
  interactive?: boolean;
  backgroundColor?: string;
}

const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uRotation;
uniform vec2 uReach;
uniform float uNear;
uniform float uAwake;
uniform vec3 uBackground;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform float uScale;
uniform float uWobble;
uniform float uGlow;
uniform float uBleed;
uniform float uHighlight;
uniform float uSwirl;
uniform float uOrbit;
uniform vec2 uEcho;
uniform float uReveal;
uniform float uOpacity;
uniform float uTrail;
uniform vec2 uTilt;
out vec4 outColor;

vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yxz + 19.19);
  return -1.0 + 2.0 * fract(vec3(p3.x + p3.y, p3.x + p3.z, p3.y + p3.z) * p3.zyx);
}

float snoise3(vec3 p) {
  const float K1 = 0.333333333;
  const float K2 = 0.166666667;
  vec3 i = floor(p + (p.x + p.y + p.z) * K1);
  vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
  vec3 e = step(vec3(0.0), d0 - d0.yzx);
  vec3 i1 = e * (1.0 - e.zxy);
  vec3 i2 = 1.0 - e.zxy * (1.0 - e);
  vec3 d1 = d0 - (i1 - K2);
  vec3 d2 = d0 - (i2 - K1);
  vec3 d3 = d0 - 0.5;
  vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
  vec4 n = h * h * h * h * vec4(dot(d0, hash33(i)), dot(d1, hash33(i + i1)), dot(d2, hash33(i + i2)), dot(d3, hash33(i + 1.0)));
  return dot(vec4(31.316), n);
}

float light1(float intensity, float attenuation, float dist) {
  return intensity / (1.0 + dist * attenuation);
}

float light2(float intensity, float attenuation, float dist) {
  return intensity / (1.0 + dist * dist * attenuation);
}

vec4 draw(vec2 uv) {
  float rawLen = length(uv);
  vec2 dir = rawLen > 0.0001 ? uv / rawLen : vec2(1.0, 0.0);
  float reachAmount = length(uReach);
  vec2 reachDir = reachAmount > 0.00001 ? uReach / reachAmount : vec2(1.0, 0.0);
  float facing = exp((dot(dir, reachDir) - 1.0) * 3.2);
  float len = max(rawLen - reachAmount * facing * smoothstep(0.25, 0.65, rawLen), 0.0);
  uv = dir * len;
  float ang = atan(dir.y, dir.x);
  float invLen = len > 0.0 ? 1.0 / len : 0.0;
  float near = facing * uNear;
  float bgLuminance = dot(uBackground, vec3(0.299, 0.587, 0.114));

  float n0 = snoise3(vec3(uv * 0.65, uTime * 0.5)) * 0.5 + 0.5;
  float r0 = mix(0.8 - 0.04 * uWobble, 0.8 + 0.04 * uWobble, n0);
  float d0 = distance(uv, (r0 * invLen) * uv);
  float v0 = light1(1.0, 10.0 / uGlow, d0);
  v0 *= smoothstep(r0 * 1.05, r0, len);
  float reach = max(uBleed, 0.04);
  float innerFade = smoothstep(r0 * (1.0 - 0.2 * reach), r0 * (1.0 - 0.05 * reach), len);
  v0 *= mix(innerFade, 1.0, bgLuminance * 0.7 * min(uBleed, 1.0));
  float body = smoothstep(0.8 - 0.2 * reach, 0.8, len);
  float cl = cos(ang + uSwirl) * 0.5 + 0.5;

  vec2 pos = vec2(cos(uOrbit), sin(uOrbit)) * r0;
  float d = distance(uv, pos);
  vec2 head = vec2(cos(uOrbit), sin(uOrbit));
  float lag = atan(head.x * dir.y - head.y * dir.x, dot(dir, head));
  float trail = uTrail > 0.0 ? smoothstep(0.0, 0.35, lag) * exp(-max(lag, 0.0) * 2.6 / uTrail) : 0.0;
  float v1 = (light2(1.5, 5.0, d) + trail * 0.6) * uHighlight;
  v1 *= light1(1.0, 50.0, d0);
  float band = v0 * smoothstep(1.0, mix(0.6, 1.0, n0 * 0.5), len) * body;
  float heat = pow(clamp(band / 0.82, 0.0, 1.0), 3.0);
  float bloom = light2(1.0, 160.0 / uGlow, max(len - r0, 0.0)) * smoothstep(0.4, 0.0, len - r0) * step(r0, len);

  float v2 = smoothstep(1.0, mix(0.6, 1.0, n0 * 0.5), len);
  float v3 = body;

  vec3 colBase = mix(uColor1, uColor2, cl);
  float fadeAmount = mix(1.0, 0.1, bgLuminance);

  float echoD = abs(len - r0 - uEcho.x);
  float echo = light1(1.0, 60.0, echoD) * smoothstep(0.12, 0.0, echoD) * uEcho.y;

  vec2 uvCore = uv - uReach * 0.35;
  float tC = uTime * 0.7;
  float cRad = length(uvCore);

  vec3 p1 = vec3(uvCore * 2.4, tC * 0.55);
  float n1 = snoise3(p1);
  vec3 p2 = vec3(uvCore * 4.5 + vec2(n1 * 0.45, -tC * 0.35), tC * 0.85);
  float n2 = snoise3(p2);

  float organicDist = cRad + (n1 * 0.14 + n2 * 0.06);

  float coreCutoff = r0 * 0.66;
  float coreMask = smoothstep(coreCutoff, coreCutoff * 0.32, cRad);

  float nebula = smoothstep(0.52, 0.06, organicDist) * (0.65 + 0.35 * n1);
  vec3 colNebula = mix(uColor3, uColor1, clamp(n1 * 0.5 + 0.5, 0.0, 1.0));

  float plume = smoothstep(0.32, 0.03, organicDist + n2 * 0.09);
  vec3 colPlume = mix(uColor1, uColor2, clamp(plume * 1.3, 0.0, 1.0));

  float hotspot = smoothstep(0.13, 0.0, cRad + n1 * 0.04);
  vec3 colHotspot = vec3(1.0, 0.97, 0.91);

  vec3 innerActivity = (colNebula * nebula * 0.7 + colPlume * plume * 1.05 + colHotspot * (hotspot * 1.5)) * coreMask;
  innerActivity *= (1.0 + uAwake * 0.35 + near * 0.25);

  vec3 darkCol = mix(uColor3, colBase, v0);
  darkCol = (darkCol + v1) * v2 * v3 * (1.0 + uAwake + near * 0.35) + mix(colBase, vec3(1.0), 0.25) * heat * (0.28 + near * 0.3);
  darkCol = clamp(darkCol + colBase * (bloom * 0.1 + echo) + innerActivity, 0.0, 1.0);

  vec3 lightCol = (colBase + v1) * mix(1.0, v2 * v3, fadeAmount);
  lightCol = mix(uBackground, lightCol, clamp(v0 + echo, 0.0, 1.0));
  lightCol = mix(lightCol, colBase, clamp(v0, 0.0, 1.0) * clamp(near * 0.4 + uAwake, 0.0, 0.6));
  lightCol = clamp(mix(lightCol, vec3(1.0), clamp(v1 * 0.35, 0.0, 0.6)) + innerActivity, 0.0, 1.0);

  vec3 finalCol = mix(darkCol, lightCol, bgLuminance);
  float alpha = max(max(finalCol.r, finalCol.g), finalCol.b);
  return vec4(finalCol / (alpha + 1e-5), alpha);
}

vec2 toPlane(vec2 p, out float hit) {
  float cx = cos(uTilt.x);
  float sx = sin(uTilt.x);
  float cy = cos(uTilt.y);
  float sy = sin(uTilt.y);
  vec3 ex = vec3(cy, 0.0, -sy);
  vec3 ey = vec3(sy * sx, cx, cy * sx);
  vec3 normal = vec3(sy * cx, -sx, cy * cx);
  vec3 origin = vec3(0.0, 0.0, 3.2);
  vec3 ray = vec3(p, -3.2);
  float denom = dot(normal, ray);
  float t = -dot(normal, origin) / (abs(denom) > 0.00001 ? denom : -0.00001);
  hit = t > 0.0 ? 1.0 : 0.0;
  vec3 q = origin + ray * t;
  return vec2(dot(q, ex), dot(q, ey));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - uResolution * 0.5) / min(uResolution.x, uResolution.y) * 2.0;
  uv *= uScale;
  float hit = 1.0;
  if (abs(uTilt.x) + abs(uTilt.y) > 0.0001) uv = toPlane(uv, hit);

  float s = sin(uRotation);
  float c = cos(uRotation);
  uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);

  vec4 col = draw(uv);
  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  float alpha = clamp(col.a * hit * uReveal * uOpacity + dither, 0.0, 1.0);
  outColor = vec4(col.rgb * alpha * alpha, alpha);
}`;

export function buildAvenBlobHtml(options: AvenBlobHtmlOptions = {}): string {
  const variant = options.variant ?? 'hero';
  const interactive = Boolean(options.interactive);
  const bg = options.backgroundColor || '#111113';
  const isMini = variant === 'mini';

  const initialSettings = isMini
    ? {
        colors: ['#D98B2B', '#F5E6C8', '#8C5212'],
        hue: 0,
        backgroundColor: bg,
        size: 1.22,
        glow: 1.35,
        bleed: 0.9,
        wobble: 0.85,
        highlight: 1.4,
        trail: 1.15,
        tiltX: 0,
        tiltY: 0,
        speed: 0.95,
        hoverIntensity: 1.0,
        rotateOnHover: true,
        forceHoverState: false,
        followCursor: false,
        clickPulse: false,
        intro: false,
        opacity: 1,
        paused: false,
      }
    : {
        colors: ['#D98B2B', '#F5E6C8', '#8C5212'],
        hue: 0,
        backgroundColor: bg,
        size: 1.05,
        glow: 1.2,
        bleed: 1.0,
        wobble: 0.85,
        highlight: 1.3,
        trail: 1.1,
        tiltX: 0,
        tiltY: 0,
        speed: 0.9,
        hoverIntensity: 1.25,
        rotateOnHover: true,
        forceHoverState: false,
        followCursor: true,
        clickPulse: true,
        intro: true,
        opacity: 1,
        paused: false,
      };

  const configJson = JSON.stringify({
    interactive,
    circularClip: isMini,
    settings: initialSettings,
  });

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
    background: ${bg};
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: ${interactive ? 'none' : 'auto'};
    ${isMini ? 'border-radius: 50%;' : ''}
  }
</style>
</head>
<body>
<canvas id="aven-canvas"></canvas>
<script>
(function () {
  var CONFIG = ${configJson};
  var VERTEX = ${JSON.stringify(VERTEX_SHADER)};
  var FRAGMENT = ${JSON.stringify(FRAGMENT_SHADER)};
  var INTRO_SECONDS = 1.1;
  var FOCAL = 3.2;

  var canvas = document.getElementById('aven-canvas');
  if (!canvas) return;

  var baseSettings = Object.assign({}, CONFIG.settings);
  var settings = Object.assign({}, CONFIG.settings);
  var tapBoostUntil = 0;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function postMessageToNative(type) {
    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: type }));
    }
  }

  var gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false
  });

  if (!gl) {
    // Clean 2D Canvas fallback if WebGL2 is unavailable
    var ctx = canvas.getContext('2d');
    var start2d = performance.now();
    function resize2d() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var w = Math.max(1, window.innerWidth);
      var h = Math.max(1, window.innerHeight);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    function draw2d(now) {
      if (!ctx) return;
      var w = canvas.width;
      var h = canvas.height;
      var cx = w / 2;
      var cy = h / 2;
      var r = Math.min(w, h) * 0.34;
      var t = (now - start2d) / 1000;
      ctx.clearRect(0, 0, w, h);
      var bloom = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r * 1.3);
      bloom.addColorStop(0, 'rgba(255, 247, 232, 0.35)');
      bloom.addColorStop(0.5, 'rgba(217, 139, 43, 0.25)');
      bloom.addColorStop(1, 'rgba(17, 17, 19, 0)');
      ctx.fillStyle = bloom;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#D98B2B';
      ctx.lineWidth = Math.max(2, r * 0.14);
      ctx.beginPath();
      ctx.arc(cx, cy, r, t * 0.8, t * 0.8 + Math.PI * 1.65);
      ctx.stroke();
      requestAnimationFrame(draw2d);
    }
    window.addEventListener('resize', resize2d);
    resize2d();
    requestAnimationFrame(draw2d);
    window.__setAvenState = function () {};
    return;
  }

  function compile(type, source) {
    var shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    gl.deleteShader(shader);
    return null;
  }

  function linkProgram() {
    var vertex = compile(gl.VERTEX_SHADER, VERTEX);
    var fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    var program = gl.createProgram();
    if (!vertex || !fragment || !program) return null;
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, 'aPosition');
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    var uniforms = {};
    var count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < count; i++) {
      var info = gl.getActiveUniform(program, i);
      if (info) {
        var loc = gl.getUniformLocation(program, info.name);
        if (loc) uniforms[info.name] = loc;
      }
    }
    return { program: program, uniforms: uniforms };
  }

  var prog = linkProgram();
  if (!prog) return;
  var u = prog.uniforms;

  var buffer = gl.createBuffer();
  var vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  var probeCanvas = document.createElement('canvas');
  probeCanvas.width = 1;
  probeCanvas.height = 1;
  var probe = probeCanvas.getContext('2d', { willReadFrequently: true });
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var colorCache = new Map();

  function parseColor(value) {
    var cached = colorCache.get(value);
    if (cached) return cached;
    var rgb = [0, 0, 0];
    if (probe) {
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = '#000000';
      probe.fillStyle = value;
      probe.fillRect(0, 0, 1, 1);
      var data = probe.getImageData(0, 0, 1, 1).data;
      rgb = data[3] ? [data[0] / 255, data[1] / 255, data[2] / 255] : [0, 0, 0];
    }
    colorCache.set(value, rgb);
    return rgb;
  }

  function shiftHue(rgb, degrees) {
    if (!degrees) return rgb;
    var angle = (degrees * Math.PI) / 180;
    var cos = Math.cos(angle);
    var sin = Math.sin(angle);
    var r = rgb[0], g = rgb[1], b = rgb[2];
    var y = 0.299 * r + 0.587 * g + 0.114 * b;
    var i = 0.596 * r - 0.274 * g - 0.322 * b;
    var q = 0.211 * r - 0.523 * g + 0.312 * b;
    var ni = i * cos - q * sin;
    var nq = i * sin + q * cos;
    return [
      y + 0.956 * ni + 0.621 * nq,
      y - 0.272 * ni - 0.647 * nq,
      y - 1.106 * ni + 1.703 * nq
    ];
  }

  var view = { width: 1, height: 1 };
  var pointer = { x: 0, y: 0, inside: false };
  var stateAnim = {
    time: 0,
    swirl: 0,
    orbit: 0,
    echo: 1,
    rotation: 0,
    hover: 0,
    near: 0,
    reachX: 0,
    reachY: 0,
    reachSpeedX: 0,
    reachSpeedY: 0,
    pulse: 0,
    pulseSpeed: 0,
    kick: settings.intro && !reduce ? 2.5 : 0,
    reveal: settings.intro && !reduce ? 0 : 1
  };

  var raf = 0;
  var last = 0;

  function toOrb(x, y) {
    var side = Math.min(view.width, view.height);
    var scale = 1 / (settings.size * (1 + stateAnim.pulse));
    var ux = ((x - view.width / 2) / side) * 2 * scale;
    var uy = ((view.height / 2 - y) / side) * 2 * scale;
    if (settings.tiltX || settings.tiltY) {
      var ax = (-settings.tiltX * Math.PI) / 180;
      var ay = (settings.tiltY * Math.PI) / 180;
      var cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay);
      var normal = [sy * cx, -sx, cy * cx];
      var ray = [ux, uy, -FOCAL];
      var denom = normal[0] * ray[0] + normal[1] * ray[1] + normal[2] * ray[2];
      var t = -(normal[2] * FOCAL) / (Math.abs(denom) > 0.00001 ? denom : -0.00001);
      if (t <= 0) return [99, 99];
      var q = [ray[0] * t, ray[1] * t, FOCAL + ray[2] * t];
      ux = q[0] * cy - q[2] * sy;
      uy = q[0] * sy * sx + q[1] * cx + q[2] * cy * sx;
    }
    var sin = Math.sin(stateAnim.rotation);
    var cos = Math.cos(stateAnim.rotation);
    return [cos * ux - sin * uy, sin * ux + cos * uy];
  }

  function render() {
    var nowMs = performance.now();
    var boost = nowMs < tapBoostUntil ? 1 : 0;
    var activeGlow = clamp(settings.glow + (boost ? 0.55 : 0), 0.1, 5);
    var activeWobble = Math.max(0, settings.wobble + (boost ? 0.35 : 0));

    var c1 = shiftHue(parseColor(settings.colors[0]), settings.hue);
    var c2 = shiftHue(parseColor(settings.colors[1]), settings.hue);
    var c3 = shiftHue(parseColor(settings.colors[2]), settings.hue);

    var reveal = stateAnim.reveal;
    var back = reveal - 1;
    var grow = 1 + 2.2 * back * back * back + 1.2 * back * back;
    var revealNorm = Math.min(1, reveal / 0.55);

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(prog.program);
    gl.bindVertexArray(vao);
    if (u.uResolution) gl.uniform2f(u.uResolution, canvas.width, canvas.height);
    if (u.uTime) gl.uniform1f(u.uTime, stateAnim.time);
    if (u.uReach) gl.uniform2f(u.uReach, stateAnim.reachX, stateAnim.reachY);
    if (u.uNear) gl.uniform1f(u.uNear, stateAnim.near);
    if (u.uAwake) gl.uniform1f(u.uAwake, stateAnim.hover * settings.hoverIntensity * 0.18);
    if (u.uRotation) gl.uniform1f(u.uRotation, stateAnim.rotation);
    if (u.uBackground) gl.uniform3fv(u.uBackground, parseColor(settings.backgroundColor));
    if (u.uColor1) gl.uniform3fv(u.uColor1, c1);
    if (u.uColor2) gl.uniform3fv(u.uColor2, c2);
    if (u.uColor3) gl.uniform3fv(u.uColor3, c3);
    if (u.uScale) gl.uniform1f(u.uScale, 1 / (settings.size * (1 + stateAnim.pulse) * (0.62 + 0.38 * grow)));
    if (u.uWobble) gl.uniform1f(u.uWobble, activeWobble);
    if (u.uGlow) gl.uniform1f(u.uGlow, activeGlow);
    if (u.uBleed) gl.uniform1f(u.uBleed, settings.bleed);
    if (u.uHighlight) gl.uniform1f(u.uHighlight, settings.highlight);
    if (u.uEcho) {
      gl.uniform2f(
        u.uEcho,
        stateAnim.echo * 0.55,
        stateAnim.echo < 1 ? (1 - stateAnim.echo) * (1 - stateAnim.echo) : 0
      );
    }
    if (u.uSwirl) gl.uniform1f(u.uSwirl, stateAnim.swirl);
    if (u.uOrbit) gl.uniform1f(u.uOrbit, stateAnim.orbit);
    if (u.uReveal) gl.uniform1f(u.uReveal, revealNorm * revealNorm * (3 - 2 * revealNorm));
    if (u.uOpacity) gl.uniform1f(u.uOpacity, settings.opacity);
    if (u.uTrail) gl.uniform1f(u.uTrail, settings.trail);
    if (u.uTilt) gl.uniform2f(u.uTilt, (-settings.tiltX * Math.PI) / 180, (settings.tiltY * Math.PI) / 180);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function frame(now) {
    raf = 0;
    if (document.hidden) return;
    var dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60;
    last = now;
    if (settings.paused) {
      stateAnim.reveal = 1;
      render();
      last = 0;
      return;
    }

    var motion = reduce ? 0 : 1;
    var orbPt = toOrb(pointer.x, pointer.y);
    var px = orbPt[0], py = orbPt[1];
    var distance = Math.hypot(px, py);
    var region = pointer.inside && motion ? clamp((1.45 - distance) / 0.4, 0, 1) : 0;
    var zone = region * region * (3 - 2 * region);
    var aimed = zone * clamp((distance - 0.15) / 0.45, 0, 1);
    var near = zone > 0.5;
    var target = settings.forceHoverState ? 1 : zone;

    stateAnim.hover += (target - stateAnim.hover) * (1 - Math.exp(-dt / 0.16));
    var reach = 0.075 * settings.hoverIntensity * aimed;
    var goalX = distance > 0.0001 ? (px / distance) * reach : 0;
    var goalY = distance > 0.0001 ? (py / distance) * reach : 0;
    stateAnim.reachSpeedX += (70 * (goalX - stateAnim.reachX) - 7 * stateAnim.reachSpeedX) * dt;
    stateAnim.reachSpeedY += (70 * (goalY - stateAnim.reachY) - 7 * stateAnim.reachSpeedY) * dt;
    stateAnim.reachX += stateAnim.reachSpeedX * dt;
    stateAnim.reachY += stateAnim.reachSpeedY * dt;
    stateAnim.near += (aimed * settings.hoverIntensity - stateAnim.near) * (1 - Math.exp(-dt / 0.12));

    var step = dt * settings.speed * motion;
    stateAnim.time += step;
    stateAnim.swirl += step * 2 * (1 + stateAnim.kick);
    stateAnim.echo = Math.min(1, stateAnim.echo + dt / 1.2);
    if (settings.rotateOnHover) stateAnim.rotation += dt * 0.3 * stateAnim.hover * motion;

    var aim = Math.atan2(py, px);
    if (settings.followCursor && near && motion) {
      var delta = Math.atan2(Math.sin(aim - stateAnim.orbit), Math.cos(aim - stateAnim.orbit));
      stateAnim.orbit += delta * (1 - Math.exp(-dt * 6));
    } else {
      stateAnim.orbit -= step;
    }
    stateAnim.orbit = Math.atan2(Math.sin(stateAnim.orbit), Math.cos(stateAnim.orbit));

    stateAnim.pulseSpeed += (-170 * stateAnim.pulse - 11 * stateAnim.pulseSpeed) * dt;
    stateAnim.pulse += stateAnim.pulseSpeed * dt;
    stateAnim.kick *= Math.exp(-dt * 2.5);

    if (!settings.intro || reduce) {
      stateAnim.reveal = 1;
    } else if (stateAnim.reveal < 1) {
      stateAnim.reveal = Math.min(1, stateAnim.reveal + dt / INTRO_SECONDS);
    }

    render();
    raf = requestAnimationFrame(frame);
  }

  function wake() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function resize() {
    var width = window.innerWidth || canvas.clientWidth || (document.body ? document.body.clientWidth : 0);
    var height = window.innerHeight || canvas.clientHeight || (document.body ? document.body.clientHeight : 0);
    if (!width || !height) return;
    var ratio = Math.min(window.devicePixelRatio || 1, 2);
    view.width = width;
    view.height = height;
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    render();
    wake();
  }

  if (CONFIG.interactive) {
    var gesture = {
      active: false,
      startTime: 0,
      startX: 0,
      startY: 0,
      moved: false,
      longPressed: false,
      timer: 0
    };

    function clearLongPressTimer() {
      if (gesture.timer) {
        clearTimeout(gesture.timer);
        gesture.timer = 0;
      }
    }

    function updatePointerFromClient(clientX, clientY) {
      var rect = canvas.getBoundingClientRect();
      pointer.x = clientX - rect.left;
      pointer.y = clientY - rect.top;
      pointer.inside =
        pointer.x >= 0 &&
        pointer.y >= 0 &&
        pointer.x <= rect.width &&
        pointer.y <= rect.height;
    }

    canvas.addEventListener('touchstart', function (e) {
      var touch = e.touches && e.touches[0];
      if (!touch) return;
      updatePointerFromClient(touch.clientX, touch.clientY);
      gesture.active = true;
      gesture.startTime = Date.now();
      gesture.startX = touch.clientX;
      gesture.startY = touch.clientY;
      gesture.moved = false;
      gesture.longPressed = false;
      clearLongPressTimer();

      if (settings.clickPulse && !settings.paused && !reduce) {
        stateAnim.pulseSpeed += 0.55;
        stateAnim.kick = 1.4;
        stateAnim.echo = 0;
      }

      gesture.timer = setTimeout(function () {
        if (!gesture.active || gesture.moved) return;
        gesture.longPressed = true;
        if (settings.clickPulse && !settings.paused && !reduce) {
          stateAnim.pulseSpeed += 0.9;
          stateAnim.kick = 2.2;
          stateAnim.echo = 0;
          tapBoostUntil = performance.now() + 200;
        }
        postMessageToNative('longPress');
      }, 420);
      wake();
    }, { passive: true });

    canvas.addEventListener('touchmove', function (e) {
      var touch = e.touches && e.touches[0];
      if (!touch) return;
      updatePointerFromClient(touch.clientX, touch.clientY);
      if (gesture.active && !gesture.moved) {
        var dist = Math.hypot(touch.clientX - gesture.startX, touch.clientY - gesture.startY);
        if (dist >= 14) {
          gesture.moved = true;
          clearLongPressTimer();
        }
      }
      wake();
    }, { passive: true });

    canvas.addEventListener('touchend', function () {
      clearLongPressTimer();
      pointer.inside = false;
      var elapsed = Date.now() - gesture.startTime;
      var shouldTap = gesture.active && !gesture.moved && !gesture.longPressed && elapsed < 350;
      gesture.active = false;
      if (shouldTap) {
        if (settings.clickPulse && !settings.paused && !reduce) {
          stateAnim.pulseSpeed += 0.9;
          stateAnim.kick = 2.2;
          stateAnim.echo = 0;
          tapBoostUntil = performance.now() + 180;
        }
        wake();
        setTimeout(function () {
          postMessageToNative('tap');
        }, 150);
      }
    }, { passive: true });

    canvas.addEventListener('touchcancel', function () {
      clearLongPressTimer();
      gesture.active = false;
      pointer.inside = false;
    }, { passive: true });

    // Desktop / pointer fallback when previewed in web browser
    canvas.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      updatePointerFromClient(e.clientX, e.clientY);
      wake();
    }, { passive: true });

    canvas.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch') return;
      updatePointerFromClient(e.clientX, e.clientY);
      if (settings.clickPulse && !settings.paused && !reduce) {
        stateAnim.pulseSpeed += 0.9;
        stateAnim.kick = 2.2;
        stateAnim.echo = 0;
        tapBoostUntil = performance.now() + 180;
      }
      wake();
      setTimeout(function () {
        postMessageToNative('tap');
      }, 150);
    }, { passive: true });

    canvas.addEventListener('pointerleave', function () {
      pointer.inside = false;
    }, { passive: true });
  }

  window.__setAvenState = function (patch) {
    if (!patch || typeof patch !== 'object') return;
    var nextState = patch.state || 'IDLE';
    var vol = typeof patch.volume === 'number' ? clamp(patch.volume, 0, 1) : 0;

    settings.colors = baseSettings.colors.slice();
    settings.glow = baseSettings.glow;
    settings.wobble = baseSettings.wobble;
    settings.speed = baseSettings.speed;
    settings.highlight = baseSettings.highlight;
    settings.trail = baseSettings.trail;

    if (nextState === 'ERROR' || nextState === 'PERMISSION_DENIED') {
      settings.colors = ['#EF4444', '#FCA5A5', '#7F1D1D'];
      settings.wobble = 0.65;
      settings.speed = 0.6;
    } else if (nextState === 'LISTENING') {
      settings.glow = 1.25 + vol * 0.65;
      settings.wobble = 0.95 + vol * 0.5;
      settings.speed = 1.0 + vol * 0.6;
      if (vol > 0.14) {
        settings.colors = ['#6B8E7B', '#F5E6C8', '#3F5E4D'];
      }
    } else if (nextState === 'THINKING' || nextState === 'TRANSCRIBING') {
      settings.speed = 1.85;
      settings.wobble = 1.15;
      settings.glow = 1.45;
      settings.trail = 1.35;
    } else if (nextState === 'SPEAKING') {
      settings.speed = 1.55;
      settings.wobble = 1.1 + vol * 0.35;
      settings.glow = 1.55 + vol * 0.35;
      settings.highlight = 1.5;
    }
    wake();
  };

  window.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined' && document.body) {
    var ro = new ResizeObserver(function () { resize(); });
    ro.observe(document.body);
  }
  document.addEventListener('visibilitychange', function () {
    last = 0;
    wake();
  });

  resize();
  requestAnimationFrame(resize);
  setTimeout(resize, 80);
})();
</script>
</body>
</html>`;
}
