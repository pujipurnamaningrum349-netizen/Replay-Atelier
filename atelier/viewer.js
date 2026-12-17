import * as THREE from "./vendor/build/three.module.js";
import { OrbitControls } from "./vendor/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "./vendor/examples/jsm/loaders/GLTFLoader.js";
import { GLTFExporter } from "./vendor/examples/jsm/exporters/GLTFExporter.js";

const $ = (id) => document.getElementById(id);
const presets = {
  studio: { key: 0xfff0dc, fill: 0x8bb6f2, ambient: 0xa2b2c4, keyPower: 3.4 },
  cold: { key: 0xd4e9ff, fill: 0x4b7eff, ambient: 0x8ca6c9, keyPower: 3.2 },
  warm: { key: 0xffd596, fill: 0xec7848, ambient: 0xbfa074, keyPower: 3.6 },
};
const finishes = {
  gold: { base: 0xd48e3a, trim: 0xffd89c, frame: 0x3a3f4a, core: 0x22262e, metal: 0.72, rough: 0.22 },
  blue: { base: 0x3b76bd, trim: 0x9ed4ff, frame: 0x4c5462, core: 0x202733, metal: 0.80, rough: 0.20 },
  silver: { base: 0xd7dce4, trim: 0xf4f6f9, frame: 0x2d3138, core: 0x191b20, metal: 0.48, rough: 0.18 },
};

function originalModel(materials) {
  const model = new THREE.Group();
  const [primary, trim, frame, interior] = materials;

  // Machined faceted tactical core (CS2 precision emblem)
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 2), primary);
  core.scale.set(1, 1.06, 0.82);
  model.add(core);

  // Inner chamfered collar ring
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.036, 20, 120), trim);
  collar.rotation.set(0.42, -0.22, 0.15);
  model.add(collar);

  // Precision outer azimuth ring
  const outer = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.056, 24, 140), frame);
  outer.rotation.set(1.14, 0.26, -0.32);
  model.add(outer);

  const outerBevel = new THREE.Mesh(new THREE.TorusGeometry(1.11, 0.016, 12, 140), trim);
  outerBevel.rotation.copy(outer.rotation);
  model.add(outerBevel);

  // Four CS:GO tactical crosshair reticle ticks around outer ring
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.042, 0.072), trim);
    const radius = 1.08;
    tick.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
    tick.rotation.z = angle;
    outer.add(tick);
  }

  // Secondary gyroscopic arc with tactical counterweights
  const gyro = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.042, 18, 120, Math.PI * 1.42), interior);
  gyro.rotation.set(-0.34, 0.86, 0.44);
  model.add(gyro);

  for (const angle of [0, Math.PI * 1.42]) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 16), primary);
    cap.position.set(Math.cos(angle) * 0.95, Math.sin(angle) * 0.95, 0);
    gyro.add(cap);
  }

  // Machined calibration rivets anchored on the collar ring
  for (const sign of [-1, 1]) {
    const pip = new THREE.Mesh(new THREE.SphereGeometry(0.056, 20, 16), trim);
    pip.position.set(0.84 * sign, 0, 0);
    collar.add(pip);
  }

  model.rotation.set(0.14, -0.32, 0.08);
  return model;
}

function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x16181e);

  const addPanel = (color, w, h, pos, look) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
    );
    mesh.position.set(...pos);
    mesh.lookAt(...look);
    envScene.add(mesh);
  };
  // Overhead Apple-style softbox + warm key + cool rim panels
  addPanel(new THREE.Color(2.6, 2.55, 2.45), 14, 14, [0, 8, 0], [0, 0, 0]);
  addPanel(new THREE.Color(2.8, 2.1, 1.4), 8, 6, [7, 3, 6], [0, 0, 0]);
  addPanel(new THREE.Color(1.2, 1.8, 2.8), 8, 6, [-7, 2, 4], [0, 0, 0]);
  addPanel(new THREE.Color(1.6, 1.7, 1.9), 10, 4, [0, 3, -7], [0, 0, 0]);

  const target = pmrem.fromScene(envScene, 0.045);
  envScene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  });
  pmrem.dispose();
  return target;
}

function createContactShadow() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 124);
  grad.addColorStop(0, "rgba(0,0,0,0.45)");
  grad.addColorStop(0.45, "rgba(0,0,0,0.18)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const texture = new THREE.CanvasTexture(canvas);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 3.4),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0.85 })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -1.425;
  return { mesh, texture };
}

function createRadialGrid(size, divisions, majorColor, minorColor) {
  const grid = new THREE.GridHelper(size, divisions, majorColor, minorColor);
  const pos = grid.geometry.attributes.position;
  const col = grid.geometry.attributes.color;
  const half = size / 2;
  const alphas = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const dist = Math.hypot(x, z) / half;
    alphas[i] = Math.max(0, 1 - Math.pow(Math.min(1, dist), 1.65));
  }
  // Bake radial fade directly into vertex colors against fog/background
  grid.userData.baseColors = new Float32Array(col.array);
  grid.userData.alphas = alphas;
  grid.material.transparent = true;
  grid.material.opacity = 0.86;
  return grid;
}

function applyGridFade(grid, bgHex) {
  const col = grid.geometry.attributes.color;
  const base = grid.userData.baseColors;
  const alphas = grid.userData.alphas;
  const bg = new THREE.Color(bgHex);
  for (let i = 0; i < col.count; i++) {
    const a = alphas[i];
    col.setXYZ(
      i,
      THREE.MathUtils.lerp(bg.r, base[i * 3], a),
      THREE.MathUtils.lerp(bg.g, base[i * 3 + 1], a),
      THREE.MathUtils.lerp(bg.b, base[i * 3 + 2], a)
    );
  }
  col.needsUpdate = true;
}

function disposeModel(root) {
  const disposed = new Set();
  root.traverse((node) => {
    for (const resource of [node.geometry, ...[node.material].flat()]) {
      if (!resource || disposed.has(resource)) continue;
      disposed.add(resource);
      if (resource.isMaterial) {
        for (const value of Object.values(resource)) {
          if (value?.isTexture && !disposed.has(value)) {
            value.dispose();
            disposed.add(value);
          }
        }
      }
      resource.dispose();
    }
  });
}

function setNotice(text) {
  const element = $("model-message");
  element.textContent = text;
  element.hidden = !text;
}

export function mountViewer() {
  const canvas = $("viewer");
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  } catch {
    setNotice("无法开启 WebGL。请在支持硬件加速的 Edge 或 Chrome 中打开。");
    $("reset-view").disabled = true;
    $("save-view").disabled = true;
    return;
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  const envTarget = createStudioEnvironment(renderer);
  scene.environment = envTarget.texture;
  scene.fog = new THREE.Fog(0x111317, 5.2, 13.5);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.03, 150);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.autoRotateSpeed = 1.1;
  controls.maxDistance = 20;
  controls.minDistance = 0.7;
  const modelRoot = new THREE.Group();
  scene.add(modelRoot);
  const contactShadow = createContactShadow();
  scene.add(contactShadow.mesh);
  let grid = null;
  const light = new THREE.HemisphereLight(0xa2b2c4, 0x534838, 1.0);
  const key = new THREE.DirectionalLight(0xfff0dc, 3.4);
  key.position.set(3.4, 5, 4);
  const fill = new THREE.DirectionalLight(0x8bb6f2, 2.1);
  fill.position.set(-4, 1.2, 2.7);
  const rim = new THREE.DirectionalLight(0xffffff, 2.6);
  rim.position.set(0, 4, -4);
  scene.add(light, key, fill, rim);
  function applyViewerTheme() {
    const isLight = document.documentElement.classList.contains("light");
    const bgHex = isLight ? 0xf2f4f8 : 0x111317;
    renderer.setClearColor(bgHex, 1);
    scene.fog.color.setHex(bgHex);
    light.groundColor.setHex(isLight ? 0xd9dee7 : 0x453e35);
    contactShadow.mesh.material.opacity = isLight ? 0.35 : 0.78;
    const wasVisible = grid ? grid.visible : $("grid-visible").checked;
    if (grid) {
      scene.remove(grid);
      grid.dispose();
    }
    grid = createRadialGrid(16, 32, isLight ? 0x9ca6b8 : 0x767c8a, isLight ? 0xd2d8e3 : 0x3b414d);
    applyGridFade(grid, bgHex);
    grid.position.y = -1.43;
    grid.visible = wasVisible;
    scene.add(grid);
  }
  applyViewerTheme();
  const material = (color, metalness, roughness) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, envMapIntensity: 1.25, flatShading: false });
  const sampleMaterials = [
    material(finishes.gold.base, finishes.gold.metal, finishes.gold.rough),
    material(finishes.gold.trim, Math.min(0.9, finishes.gold.metal + 0.12), Math.max(0.14, finishes.gold.rough - 0.04)),
    material(finishes.gold.frame, 0.72, 0.26),
    material(finishes.gold.core, 0.55, 0.34),
  ];
  const sample = originalModel(sampleMaterials);
  modelRoot.add(sample);
  let imported = null;
  let importedAsset = null;
  let modelFileName = "";
  let editMaterials = [];
  let importGeneration = 0;

  function selectedMaterial() {
    return editMaterials[Number($("material-select").value)];
  }

  function syncMaterial() {
    const entry = selectedMaterial();
    if (!entry) return;
    $("material-color").value = "#" + entry.material.color.getHexString();
    for (const property of ["roughness", "metalness"]) {
      const value = Number(entry.material[property]).toFixed(2);
      $("material-" + property).value = value;
      $("material-" + property + "-value").value = value;
    }
  }

  function loadMaterials(root) {
    const distinct = new Set();
    root.traverse((object) => {
      for (const material of [object.material].flat()) {
        if (material?.isMeshStandardMaterial) distinct.add(material);
      }
    });
    editMaterials = [...distinct].map((material) => ({
      material, color: material.color.clone(), roughness: material.roughness, metalness: material.metalness,
    }));
    const select = $("material-select");
    select.replaceChildren();
    editMaterials.forEach(({ material }, index) => {
      select.add(new Option(material.name || "材质 " + (index + 1), String(index)));
    });
    $("model-materials").hidden = !editMaterials.length;
    syncMaterial();
  }

  $("material-select").addEventListener("change", syncMaterial);
  $("material-color").addEventListener("input", (event) => {
    selectedMaterial()?.material.color.set(event.target.value);
  });
  for (const property of ["roughness", "metalness"]) {
    $("material-" + property).addEventListener("input", (event) => {
      const entry = selectedMaterial();
      if (!entry) return;
      const value = Number(event.target.value);
      entry.material[property] = value;
      $("material-" + property + "-value").value = value.toFixed(2);
    });
  }
  $("reset-material").addEventListener("click", () => {
    const entry = selectedMaterial();
    if (!entry) return;
    entry.material.color.copy(entry.color);
    entry.material.metalness = entry.metalness;
    entry.material.roughness = entry.roughness;
    syncMaterial();
  });
  $("save-glb").addEventListener("click", async () => {
    if (!importedAsset) return;
    const button = $("save-glb");
    button.disabled = true;
    $("model-files").disabled = true;
    for (const element of $("finishes").children) element.disabled = true;
    try {
      const bytes = await new GLTFExporter().parseAsync(importedAsset, { binary: true });
      const url = URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = modelFileName.replace(/\.(glb|gltf)$/i, "") + "-材质.glb";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setNotice(error.message || "无法导出此模型。");
    } finally {
      button.disabled = false;
      $("model-files").disabled = false;
      for (const element of $("finishes").children) element.disabled = false;
    }
  });

  function reset() {
    camera.position.set(2.6, 1.60, 4.2);
    controls.target.set(0, 0, 0);
    controls.update();
  }
  reset();
  let frame = 0;
  const clock = new THREE.Timer();
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const draw = () => renderer.render(scene, camera);
  function animate(time) {
    clock.update(time);
    if (motion.matches) controls.autoRotate = false;
    else controls.autoRotate = $("auto-rotate").checked;
    controls.update(clock.getDelta());
    draw();
    frame = requestAnimationFrame(animate);
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    draw();
    if (!frame) frame = requestAnimationFrame(animate);
  }
  const observer = new ResizeObserver(() => {
    if (canvas.clientWidth) resize();
    else if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  });
  observer.observe(canvas);
  $("reset-view").addEventListener("click", reset);
  $("save-view").addEventListener("click", () => {
    draw();
    const link = document.createElement("a");
    link.download = "Replay-Atelier-3D.png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  });
  $("grid-visible").addEventListener("change", (event) => { grid.visible = event.target.checked; });
  $("exposure").addEventListener("input", (event) => {
    renderer.toneMappingExposure = Number(event.target.value);
    $("exposure-value").value = Number(event.target.value).toFixed(2);
  });
  $("lighting").addEventListener("click", (event) => {
    const button = event.target.closest("[data-light]");
    if (!button) return;
    const preset = presets[button.dataset.light];
    key.color.setHex(preset.key);
    key.intensity = preset.keyPower;
    fill.color.setHex(preset.fill);
    light.color.setHex(preset.ambient);
    for (const sibling of $("lighting").children) sibling.setAttribute("aria-pressed", sibling === button);
  });
  $("finishes").addEventListener("click", (event) => {
    const button = event.target.closest("[data-finish]");
    if (!button) return;
    if (imported) {
      modelRoot.remove(imported);
      disposeModel(imported);
      imported = null;
      importedAsset = null;
      editMaterials = [];
      $("model-materials").hidden = true;
      modelRoot.add(sample);
      $("model-name").textContent = "战术核心 · 示例";
      reset();
    }
    const f = finishes[button.dataset.finish];
    sampleMaterials[0].color.setHex(f.base);
    sampleMaterials[0].metalness = f.metal;
    sampleMaterials[0].roughness = f.rough;
    sampleMaterials[1].color.setHex(f.trim);
    sampleMaterials[1].metalness = Math.min(0.9, f.metal + 0.12);
    sampleMaterials[1].roughness = Math.max(0.14, f.rough - 0.04);
    sampleMaterials[2].color.setHex(f.frame);
    sampleMaterials[3].color.setHex(f.core);
    for (const sibling of $("finishes").children) sibling.setAttribute("aria-pressed", sibling === button);
  });
  canvas.addEventListener("keydown", (event) => {
    const azimuth = { ArrowLeft: 0.12, ArrowRight: -0.12 }[event.key];
    const polar = { ArrowUp: -0.12, ArrowDown: 0.12 }[event.key];
    const zoom = { "+": 0.85, "=": 0.85, "-": 1.17 }[event.key];
    if (azimuth == null && polar == null && zoom == null) return;
    event.preventDefault();
    const offset = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    offset.theta += azimuth || 0;
    offset.phi += polar || 0;
    offset.makeSafe();
    offset.radius = THREE.MathUtils.clamp(offset.radius * (zoom || 1), controls.minDistance, controls.maxDistance);
    camera.position.copy(new THREE.Vector3().setFromSpherical(offset).add(controls.target));
    controls.update();
  });

  async function openFiles(files) {
    const generation = ++importGeneration;
    const primary = files.find((file) => /\.(glb|gltf)$/i.test(file.name));
    if (!primary) {
      setNotice("请选择一个 .glb 或 .gltf 模型。");
      return false;
    }
    if (files.some((file) => file.size > 190 * 1024 * 1024)) {
      setNotice("单个模型资源不能超过 190 MB。");
      return false;
    }
    setNotice("正在加载模型…");
    const urls = new Map(files.filter((file) => file !== primary).map((file) => [file.name, URL.createObjectURL(file)]));
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      if (/^(blob:|data:)/i.test(url)) return url;
      if (/^(?:[a-z]+:|\/\/)/i.test(url)) throw new Error("离线检视器只读取本地模型资源。");
      const name = decodeURIComponent(url.split("/").at(-1)).split("?")[0];
      const result = urls.get(name);
      if (!result) throw new Error("缺少模型资源 " + name + "，请一起选择 .bin 文件和纹理。");
      return result;
    });
    let candidate;
    try {
      const content = /\.glb$/i.test(primary.name) ? await primary.arrayBuffer() : await primary.text();
      candidate = (await new GLTFLoader(manager).parseAsync(content, "")).scene;
      if (generation !== importGeneration) {
        disposeModel(candidate);
        return false;
      }
      const box = new THREE.Box3().setFromObject(candidate);
      const size = box.getSize(new THREE.Vector3());
      const extent = Math.max(size.x, size.y, size.z);
      if (!Number.isFinite(extent) || extent <= 0) throw new Error("模型没有可显示的几何体。");
      const container = new THREE.Group();
      container.scale.setScalar(2.2 / extent);
      const anchor = new THREE.Group();
      anchor.position.copy(box.getCenter(new THREE.Vector3())).negate();
      anchor.add(candidate);
      container.add(anchor);
      modelRoot.remove(sample);
      if (imported) {
        modelRoot.remove(imported);
        disposeModel(imported);
      }
      imported = container;
      importedAsset = candidate;
      modelFileName = primary.name;
      modelRoot.add(imported);
      $("model-name").textContent = primary.name;
      for (const button of $("finishes").children) button.setAttribute("aria-pressed", false);
      loadMaterials(candidate);
      setNotice("");
      reset();
      return true;
    } catch (error) {
      if (candidate) disposeModel(candidate);
      if (generation === importGeneration) setNotice(error.message || "无法读取模型。");
      return false;
    } finally {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    }
  }
  $("model-files").addEventListener("change", (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    void openFiles(files);
  });
  const library = $("installed-models");
  const modelSelect = $("game-model-select");
  const modelButton = $("open-game-model");
  const modelStatus = $("game-model-status");
  let modelListRequested = false;
  library.addEventListener("toggle", async () => {
    if (!library.open || modelListRequested) return;
    modelListRequested = true;
    try {
      const response = await fetch("/atelier/api/game-models");
      const { models, detail } = await response.json();
      if (!response.ok || !models?.length) throw new Error(detail || "未找到可预览的本机模型。");
      modelSelect.replaceChildren(...models.map(({ id, name }) => new Option(name, id)));
      modelSelect.disabled = false;
      modelButton.disabled = false;
      modelStatus.textContent = "";
    } catch (error) {
      modelStatus.textContent = error.message;
      modelListRequested = false;
    }
  });
  modelButton.addEventListener("click", async () => {
    const model = modelSelect.value;
    modelButton.disabled = true;
    $("model-files").disabled = true;
    modelStatus.textContent = "正在从 CS2 本机文件读取模型…";
    try {
      const response = await fetch("/atelier/api/game-model", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
      });
      if (!response.ok) throw new Error((await response.json()).detail || "读取模型失败。");
      const loaded = await openFiles([new File([await response.blob()], model + ".glb", { type: "model/gltf-binary" })]);
      modelStatus.textContent = loaded ? "可在下方调整材质。" : "查看预览区的加载提示。";
    } catch (error) {
      modelStatus.textContent = error.message;
    } finally {
      modelButton.disabled = false;
      $("model-files").disabled = false;
    }
  });
  const onThemeChange = () => {
    applyViewerTheme();
    draw();
  };
  window.addEventListener("atelier-themechange", onThemeChange);
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    window.removeEventListener("atelier-themechange", onThemeChange);
    cancelAnimationFrame(frame);
    observer.disconnect();
    controls.dispose();
    scene.remove(modelRoot);
    if (imported) disposeModel(imported);
    disposeModel(sample);
    grid.dispose();
    contactShadow.mesh.geometry.dispose();
    contactShadow.mesh.material.dispose();
    contactShadow.texture.dispose();
    envTarget.dispose();
    renderer.dispose();
    clock.dispose();
  });
}
