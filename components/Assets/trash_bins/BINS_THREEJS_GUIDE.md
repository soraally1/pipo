# Three.js Guide — `trash_bins.glb` (4 Tong Sampah + 12 Animasi)

Panduan penggunaan **`trash_bins.glb`** yang berisi **4 tong sampah rigged (`base` + `lid`)** beserta **12 animasi** (`open_lid`, `close_lid`, `shake_insert` untuk tiap kategori sampah).

---

## 1. Daftar Objek & Nama Animasi

| Objek Mesh | Armature / Skin | Kategori | Animasi Tersedia |
|---|---|---|---|
| `bin_b3` | `Armature_bin_b3` (2 bones) | **B3** *(Merah — Tengkorak)* | `bin_b3_open_lid`, `bin_b3_close_lid`, `bin_b3_shake_insert` |
| `bin_anorganik` | `Armature_bin_anorganik` (2 bones) | **Anorganik** *(Kuning — Daur Ulang)* | `bin_anorganik_open_lid`, `bin_anorganik_close_lid`, `bin_anorganik_shake_insert` |
| `bin_residu` | `Armature_bin_residu` (2 bones) | **Residu** *(Abu — Tong Sampah)* | `bin_residu_open_lid`, `bin_residu_close_lid`, `bin_residu_shake_insert` |
| `bin_organik` | `Armature_bin_organik` (2 bones) | **Organik** *(Hijau — Daun)* | `bin_organik_open_lid`, `bin_organik_close_lid`, `bin_organik_shake_insert` |

- **`*_open_lid`** (`1–20` frame) — membuka tutup dari rapat ke terbuka dengan *overshoot bounce* lembut.
- **`*_close_lid`** (`1–20` frame) — menutup tutup rapat ke bibir tong dengan *squash* kecil.
- **`*_shake_insert`** (`1–26` frame) — animasi **getar + *squash & stretch* + tutup sedikit mengepak** saat sampah dimasukkan.

---

## 2. Contoh Implementasi Lengkap di Three.js

```js
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyChibiStyle } from './chibiShader.js'; // dari SHADER_GUIDE.md (opsional)

// Wajib agar warna sama persis dengan Blender
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const loader = new GLTFLoader();
const gltf = await loader.loadAsync('/export_threejs/trash_bins.glb');
const binsRoot = gltf.scene;
scene.add(binsRoot);

// Terapkan toon shader + outline (#5B2B2C) matching Blender
applyChibiStyle(binsRoot, { outlineThickness: 0.0042 });

// Buat AnimationMixer pada root agar ke-4 armature bisa dianimasikan independen
const mixer = new THREE.AnimationMixer(binsRoot);
const actions = {};

for (const clip of gltf.animations) {
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce);
  action.clampWhenFinished = true;
  actions[clip.name] = action;
}

// Helper: putar animasi untuk 1 tong tanpa mengganggu tong lainnya!
function playBinAnim(binName, animType, fade = 0.08) {
  const targetName = `${binName}_${animType}`; // 'open_lid' | 'close_lid' | 'shake_insert'
  const next = actions[targetName];
  if (!next) {
    console.warn('Animation not found:', targetName);
    return null;
  }
  // Hentikan hanya animasi milik tong yang sama
  for (const [name, act] of Object.entries(actions)) {
    if (name.startsWith(`${binName}_`) && act !== next && act.isRunning()) {
      act.fadeOut(fade);
    }
  }
  next.reset().fadeIn(fade).play();
  return next;
}

// Shortcut pemakaian
const openBin  = (binName) => playBinAnim(binName, 'open_lid');
const closeBin = (binName) => playBinAnim(binName, 'close_lid');
const shakeBin = (binName) => playBinAnim(binName, 'shake_insert');

// Contoh interaksi game:
// openBin('bin_organik');
// shakeBin('bin_organik');   // saat sampah organik berhasil masuk!
// closeBin('bin_organik');

// Contoh urutan otomatis: buka -> getar -> tutup
function dropTrashInto(binName) {
  const openAct = openBin(binName);
  setTimeout(() => {
    shakeBin(binName);
    setTimeout(() => {
      closeBin(binName);
    }, 900);
  }, (openAct?.getClip().duration ?? 0.65) * 1000);
}

// Update di dalam loop render
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  mixer.update(clock.getDelta());
  renderer.render(scene, camera);
}
animate();
```

---

## 3. Catatan Penting
- Gunakan **`applyChibiStyle`** dari [SHADER_GUIDE.md](file:///d:/LOCAL%20LLM/export_threejs/SHADER_GUIDE.md) agar **toon shader & normal-extrusion outline** ikut menekuk mulus bersama `lid` dan `base` (`SkinnedMesh`).
- Karena setiap tong adalah *child* di dalam `binsRoot`, Anda juga bisa memindahkan posisi masing-masing tong secara bebas lewat `binsRoot.getObjectByName('Armature_bin_b3').position.set(...)`.
- Semua texture (`bin_*_basecolor.png`) sudah **embedded** di dalam `trash_bins.glb`, tidak perlu file gambar eksternal.
