# Three.js Implementation Guide — `classroom.glb`

Complete guide to load **`classroom.glb`** in Three.js with the **baked messy procedural grime textures**, matching **chibi toon outlines (`#5B2B2C`)**, reference camera framing, and optional placement for your **4 trash bins** and **12 trash items**.

---

## 1. File Summary
- **File:** `d:\LOCAL LLM\export_threejs\classroom.glb` (`3.92 MB`)
- **Meshes:** `66` modular objects (walls, floor, ceiling, window + mullions, door + window + knob, chalkboard + eraser + chalk, clock, air vent, cork bulletin board + notes, hanging lamp, cobwebs, scattered papers, rubble)
- **Embedded Textures:** `12` baked images (including messy procedural grime, water streaks, chalk dust haze, and corner AO baked directly from Blender!)
- **Room Bounds (Three.js Y-up):**
  - Width (`X`): `-3.0` to `+3.0` (`6.0 m`)
  - Height (`Y`): `0.0` (floor) to `+3.0` (ceiling)
  - Depth (`Z`): `-2.4` (back wall) to `+2.4` (open front camera side)

---

## 2. Renderer & Camera Setup (Matches Reference View)

```js
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Match Blender Standard view transform (critical for accurate colors!)
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2e2424);

// Front view matching the reference illustration (looking into the open front side)
const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0.0, 1.48, 3.5);
camera.lookAt(0.0, 1.38, -2.2);
```

---

## 3. Loading `classroom.glb` with Toon Shading & Outlines

```js
const loader = new GLTFLoader();
const gltf = await loader.loadAsync('/export_threejs/classroom.glb');
const room = gltf.scene;
scene.add(room);

// Optional espresso-brown outline material (#5B2B2C) for 3D props
// (Skip thin flat planes like walls/floor/ceiling/cobwebs/notes!)
const outlineMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  uniforms: {
    uThickness: { value: 0.009 },
    uColor: { value: new THREE.Color(0x5b2b2c) },
  },
  vertexShader: /* glsl */ `
    uniform float uThickness;
    void main() {
      vec3 pos = position + normal * uThickness;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uColor;
    void main() {
      gl_FragColor = vec4(uColor, 1.0);
      #include <colorspace_fragment>
    }
  `,
});

const NO_OUTLINE_PREFIXES = [
  'floor', 'ceiling', 'wall_', 'outside_sky',
  'cobweb_', 'chalkboard_surface', 'clock_dial',
  'note_', 'floor_paper_',
];

const outlines = [];
room.traverse((obj) => {
  if (!obj.isMesh) return;

  // Keep baked procedural textures crisp & un-washed out
  const mat = obj.material;
  const map = mat?.map ?? null;
  if (map) {
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
  }

  // Use MeshBasicMaterial so the exact baked messy grime + sunlight patch
  // renders identically to Blender without extra harsh lighting shifts
  obj.material = new THREE.MeshBasicMaterial({
    map,
    color: map ? 0xffffff : (mat?.color ?? 0xffffff),
  });

  const skipOutline = NO_OUTLINE_PREFIXES.some((p) => obj.name.startsWith(p));
  if (!skipOutline) {
    const outMesh = new THREE.Mesh(obj.geometry, outlineMat);
    outMesh.position.copy(obj.position);
    outMesh.rotation.copy(obj.rotation);
    outMesh.scale.copy(obj.scale);
    outlines.push([obj.parent, outMesh]);
  }
});

for (const [parent, outMesh] of outlines) {
  parent.add(outMesh);
}
```

---

## 4. Placing Your 4 Trash Bins Inside the Classroom

```js
// Floor is at Y = 0.0, back wall is at Z = -2.4
const binConfigs = [
  { file: 'bin_b3.glb',        x: -1.5, z: -1.65 }, // Red (B3)
  { file: 'bin_anorganik.glb', x: -0.5, z: -1.65 }, // Yellow (Anorganik)
  { file: 'bin_residu.glb',    x:  0.5, z: -1.65 }, // Gray (Residu)
  { file: 'bin_organik.glb',   x:  1.5, z: -1.65 }, // Green (Organik)
];

for (const cfg of binConfigs) {
  const binGltf = await loader.loadAsync(`/export_threejs/trash_bins/${cfg.file}`);
  const bin = binGltf.scene;
  bin.position.set(cfg.x, 0.215, cfg.z); // lifts bin bottom cleanly onto floor Y=0
  scene.add(bin);
}
```

---

## 5. Related Files
- **Shader & Outline Guide:** [SHADER_GUIDE.md](file:///d:/LOCAL%20LLM/export_threejs/SHADER_GUIDE.md)
- **Trash Bins Guide (12 animations):** [BINS_THREEJS_GUIDE.md](file:///d:/LOCAL%20LLM/export_threejs/BINS_THREEJS_GUIDE.md)
- **Trash Items Manifest (4 categories):** [trash_manifest.json](file:///d:/LOCAL%20LLM/export_threejs/trash/trash_manifest.json)
- **Chibi Girl Expressions Guide:** [THREEJS_GUIDE.md](file:///d:/LOCAL%20LLM/export_threejs/THREEJS_GUIDE.md)
- **Chibi Hands Animations Guide:** [HANDS_THREEJS_GUIDE.md](file:///d:/LOCAL%20LLM/export_threejs/HANDS_THREEJS_GUIDE.md)
