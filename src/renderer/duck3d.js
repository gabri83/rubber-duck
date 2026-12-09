// A 3D rubber duck drawn with Three.js.
// Idles with a gentle bob, glances around, and every few seconds turns its
// head to look straight at you. Moods: talking, listening, thinking.
import * as THREE from '../../node_modules/three/build/three.module.js';

const YELLOW = 0xffd23f;
const ORANGE = 0xff8c1a;

// The duck faces -X in its own space. Turning the body by BODY_YAW points it
// three quarters towards the camera; LOOK_AT_YOU turns the head the rest of the way.
const BODY_YAW = 0.5;
const LOOK_AT_YOU = Math.PI / 2 - BODY_YAW;

const rand = (a, b) => a + Math.random() * (b - a);
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));

function rubber(color, extra = {}) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.25, ...extra });
}

function blob(material, scale, position, rotation = [0, 0, 0], radius = 1) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 40, 28), material);
  mesh.scale.set(...scale);
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  return mesh;
}

function softShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.35)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 1.6),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.86;
  return mesh;
}

function buildDuck() {
  const body = rubber(YELLOW);
  const wingMat = rubber(0xf5b800);
  const beakMat = rubber(ORANGE);
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 });
  const black = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.1 });

  const duck = new THREE.Group();

  // Body, tail and wings
  duck.add(blob(body, [1.35, 0.82, 1.0], [0, 0, 0]));
  duck.add(blob(body, [0.5, 0.32, 0.5], [1.12, 0.32, 0], [0, 0, -0.7]));
  for (const side of [1, -1]) {
    duck.add(blob(wingMat, [0.72, 0.38, 0.16], [0.2, 0.12, side * 0.86], [side * 0.12, 0, -0.25]));
  }

  // Head on a neck pivot so it turns naturally
  const neck = new THREE.Group();
  neck.position.set(-0.6, 0.62, 0);
  duck.add(neck);

  const head = new THREE.Group();
  neck.add(head);
  head.add(blob(body, [1, 1, 1], [-0.05, 0.45, 0], [0, 0, 0], 0.62));

  // Beak: upper fixed, lower on a hinge so it can quack
  head.add(blob(beakMat, [0.44, 0.12, 0.3], [-0.64, 0.36, 0]));
  const jaw = new THREE.Group();
  jaw.position.set(-0.36, 0.29, 0);
  jaw.add(blob(beakMat, [0.34, 0.08, 0.24], [-0.24, -0.02, 0]));
  head.add(jaw);

  // Eyes, each with a pupil and a highlight
  const eyes = [];
  for (const side of [1, -1]) {
    const eye = new THREE.Group();
    eye.position.set(-0.4, 0.62, side * 0.36);
    eye.add(blob(white, [1, 1, 0.7], [0, 0, 0], [0, side * 0.5, 0], 0.14));
    eye.add(blob(black, [1, 1, 0.6], [-0.06, 0.01, side * 0.07], [0, side * 0.6, 0], 0.08));
    eye.add(blob(white, [1, 1, 1], [-0.1, 0.05, side * 0.11], [0, 0, 0], 0.022));
    head.add(eye);
    eyes.push(eye);
  }

  duck.rotation.y = BODY_YAW;
  return { duck, neck, head, jaw, eyes };
}

export function createDuck(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, canvas.clientWidth / canvas.clientHeight, 0.1, 50);
  camera.position.set(0, 0.95, 6.4);
  camera.lookAt(0, 0.35, 0);

  scene.add(new THREE.HemisphereLight(0xfff6e0, 0x6a5a40, 1.4));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xbfd8ff, 1.0);
  rim.position.set(4, 2, -3);
  scene.add(rim);

  const parts = buildDuck();
  const rig = new THREE.Group(); // bob and lean happen here
  rig.add(parts.duck);
  scene.add(rig);
  scene.add(softShadow());

  // Animation state: each value eases towards its target
  const s = { yaw: 0, pitch: 0, roll: 0, lean: 0, jaw: 0, blink: 1 };
  const target = { yaw: 0, pitch: 0, roll: 0, lean: 0 };
  let mood = null;
  let lookingUntil = 0; // looking at you until this time
  let nextLook = performance.now() + rand(2500, 5000);
  let nextGlance = performance.now() + rand(1500, 3000);
  let nextBlink = performance.now() + rand(2000, 5000);
  let blinkStart = -1;

  function lookAtYou(ms = rand(1600, 2800)) {
    lookingUntil = performance.now() + ms;
  }

  function setMood(m) {
    if (m === mood) return;
    mood = m;
    if (m === 'talking' || m === 'listening') lookAtYou(4000);
  }

  let last = performance.now();
  let lastFrame = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (now - lastFrame < 1000 / 40) return; // about 40 fps is plenty for a desk toy
    lastFrame = now;
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    const t = now / 1000;

    // Decide where to look
    if (mood === 'talking' || mood === 'listening') lookingUntil = Math.max(lookingUntil, now + 300);
    if (now > nextLook) {
      lookAtYou();
      nextLook = now + rand(6000, 12000);
    }
    const lookingAtYou = now < lookingUntil;
    if (lookingAtYou) {
      target.yaw = LOOK_AT_YOU;
      target.pitch = -0.08;
      target.roll = mood === 'listening' ? 0.22 : 0.08;
    } else if (now > nextGlance) {
      target.yaw = rand(-0.5, 0.45);
      target.pitch = rand(-0.12, 0.15);
      target.roll = 0;
      nextGlance = now + rand(1800, 4200);
    }
    if (mood === 'thinking') {
      target.yaw = 0.25;
      target.pitch = 0.32; // gaze up, pondering
      target.roll = -0.18 + Math.sin(t * 1.5) * 0.05;
    }
    target.lean = mood === 'listening' ? 0.12 : 0;

    s.yaw = damp(s.yaw, target.yaw, 6, dt);
    s.pitch = damp(s.pitch, target.pitch, 6, dt);
    s.roll = damp(s.roll, target.roll, 5, dt);
    s.lean = damp(s.lean, target.lean, 4, dt);

    parts.neck.rotation.set(s.roll, s.yaw, s.pitch);

    // Beak flaps while talking
    const jawTarget = mood === 'talking' ? Math.max(0, Math.sin(t * 18)) * 0.45 : 0;
    s.jaw = damp(s.jaw, jawTarget, 25, dt);
    parts.jaw.rotation.z = s.jaw;

    // Blink every few seconds
    if (now > nextBlink) {
      blinkStart = now;
      nextBlink = now + rand(2500, 6000);
    }
    if (blinkStart >= 0) {
      const p = (now - blinkStart) / 160;
      s.blink = p >= 1 ? 1 : Math.abs(1 - 2 * p) * 0.9 + 0.1;
      if (p >= 1) blinkStart = -1;
    }
    for (const eye of parts.eyes) eye.scale.y = s.blink;

    // Float on the water
    rig.position.y = Math.sin(t * 2) * 0.05;
    rig.rotation.z = Math.sin(t * 1.6) * 0.03 - s.lean;
    rig.rotation.x = Math.sin(t * 1.3) * 0.02;

    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);

  return { setMood, lookAtYou };
}
