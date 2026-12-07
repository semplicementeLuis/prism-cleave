import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { RenderScene } from './renderer.js';
import { FRUIT_SPECS, type FruitKind } from './types.js';

interface LoadedAssetPack {
  whole: THREE.Object3D;
  shards: THREE.Object3D[];
}

/** Meteorite bomb: outer iron, core, and the orange glow of its cracks (spec §4.4). */
const BOMB = { outer: 0x14110f, core: 0x2a1206, emissive: 0xff8a3d };
const EXPOSURE = 1.04;
const EXPOSURE_PAUSED = 0.8;
/** Seconds for the pause dim to tween fully in or out. */
const EXPOSURE_TWEEN = 0.2;

const ALL_KINDS: FruitKind[] = ['watermelon', 'banana', 'orange', 'pomegranate', 'bomb'];

/**
 * Real-time Three.js WebGL 3D Renderer for PRISM CLEAVE.
 * Renders Blender-authored crystal .glb fruits rotating freely in 3D
 * and exploding into faceted 3D crystal shards.
 */
export class Fruit3DRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget;

  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private accentLight: THREE.PointLight;
  private hemiLight: THREE.HemisphereLight;

  private width = 1280;
  private height = 720;
  private disposed = false;
  private exposure = EXPOSURE;
  private exposureLastMs = -1;

  private assets = new Map<FruitKind, LoadedAssetPack>();
  private wholeNodes = new Map<number, { kind: FruitKind; obj: THREE.Object3D }>();
  private shardNodes = new Map<number, { key: string; obj: THREE.Object3D }>();

  private loadedCount = 0;
  private totalCount = ALL_KINDS.length;
  private onLoadProgress?: (loaded: number, total: number) => void;

  constructor(canvas: HTMLCanvasElement, onLoadProgress?: (loaded: number, total: number) => void) {
    this.onLoadProgress = onLoadProgress;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = EXPOSURE;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();

    // Perspective camera with exact pixel-to-world mapping at z = 0
    this.camera = new THREE.PerspectiveCamera(34, 16 / 9, 10, 6000);

    // Procedural Studio Softbox Environment for razor-crisp crystal reflections
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.envRT = this.buildStudioEnvironment();
    this.scene.environment = this.envRT.texture;

    // Geode world rig: cold key star (top-left), its soft rim reflection, violet fill from the geode below
    this.hemiLight = new THREE.HemisphereLight(0xc7d2fe, 0x1a1030, 0.42);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xdfe8ff, 1.95);
    this.keyLight.position.set(-420, 520, 680);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xcfe0ff, 1.2);
    this.rimLight.position.set(480, 340, -420);
    this.scene.add(this.rimLight);

    this.accentLight = new THREE.PointLight(0x7b5cff, 1.25, 2200, 1.4);
    this.accentLight.position.set(0, -420, 420);
    this.scene.add(this.accentLight);

    this.loadAllAssets();
  }

  private buildStudioEnvironment(): THREE.WebGLRenderTarget {
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x080a10);

    const addPanel = (
      colorHex: number,
      intensity: number,
      pos: [number, number, number],
      rot: [number, number, number],
      size: [number, number],
    ) => {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex).multiplyScalar(intensity),
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      envScene.add(mesh);
    };

    // reflections follow the world's two lights: cold key star top-left, violet geode fill below,
    // dark neutral elsewhere (no cyan, warm or pink panels)
    addPanel(0xdfe8ff, 2.8, [-1.5, 7, 2], [Math.PI / 2, 0, 0], [10, 4.5]);
    addPanel(0xdfe8ff, 2.6, [-8, 3, 2], [0, Math.PI / 2, 0], [8, 3.2]);
    addPanel(0x8a8f9c, 0.9, [8, 2.0, 2], [0, -Math.PI / 2, 0], [8, 3.2]);
    addPanel(0xdfe8ff, 2.2, [0, 3.5, -8], [0, 0, 0], [12, 3.5]);
    addPanel(0x7b5cff, 2.0, [0, -6.5, 4], [-Math.PI / 2, 0, 0], [9, 5]);

    const rt = this.pmrem.fromScene(envScene, 0.035);
    envScene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    return rt;
  }

  private loadAllAssets(): void {
    const loader = new GLTFLoader();
    for (const kind of ALL_KINDS) {
      const url = `/models/crystal_${kind}.glb`;
      loader.load(
        url,
        (gltf) => {
          if (this.disposed) return;
          const pack = this.extractPack(gltf.scene, kind);
          this.assets.set(kind, pack);
          this.loadedCount++;
          this.onLoadProgress?.(this.loadedCount, this.totalCount);
        },
        undefined,
        (err) => {
          console.warn(`[Fruit3DRenderer] Failed loading ${url}:`, err);
          this.loadedCount++;
          this.onLoadProgress?.(this.loadedCount, this.totalCount);
        },
      );
    }
  }

  private extractPack(root: THREE.Group, kind: FruitKind): LoadedAssetPack {
    let whole: THREE.Object3D | undefined;
    const shards: THREE.Object3D[] = [];

    const candidates: THREE.Object3D[] = [];
    for (const child of root.children) {
      candidates.push(child);
    }

    for (const obj of candidates) {
      const n = obj.name.toLowerCase();
      if (n.startsWith('whole') || n.startsWith('icosphere')) {
        whole = obj;
      } else if (n.includes('shard')) {
        shards.push(obj);
      }
    }

    if (!whole) {
      whole = candidates[0] ?? root;
    }

    const prep = (obj: THREE.Object3D, isShard: boolean): THREE.Object3D => {
      const wrapper = new THREE.Group();
      const clone = obj.clone(true);
      clone.position.set(0, 0, 0);
      clone.rotation.set(0, 0, 0);
      clone.scale.set(1, 1, 1);

      this.enhanceMaterials(clone, kind, isShard);
      wrapper.add(clone);
      return wrapper;
    };

    return {
      whole: prep(whole, false),
      shards: shards.map((s) => prep(s, true)),
    };
  }

  private enhanceMaterials(root: THREE.Object3D, kind: FruitKind, isShard: boolean): void {
    const spec = FRUIT_SPECS[kind];

    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      const upgraded = mats.map((m) => {
        const std = m as THREE.MeshStandardMaterial;
        const isBomb = kind === 'bomb';
        const isMagma = isBomb && std.emissive && std.emissive.r > 0.3;

        // the bomb: a dark iron meteorite whose core glows with its own warm light
        if (isMagma) {
          return new THREE.MeshStandardMaterial({
            color: BOMB.core,
            emissive: new THREE.Color(BOMB.emissive),
            emissiveIntensity: 1.4,
            roughness: 0.35,
            flatShading: true,
          });
        }

        const jewelPalette: Record<FruitKind, { outer: number; core: number; emissive: number }> = {
          watermelon: { outer: 0x00b850, core: 0xe60038, emissive: 0x007a32 },
          banana: { outer: 0xffaa00, core: 0xffcc00, emissive: 0xc26d00 },
          orange: { outer: 0xff4800, core: 0xff6b00, emissive: 0xc22b00 },
          pomegranate: { outer: 0xd90036, core: 0xff004c, emissive: 0x8f0024 },
          bomb: BOMB,
        };
        const pal = jewelPalette[kind];

        const stdCol = std.color ? std.color.clone() : new THREE.Color(pal.outer);
        const isGreenLeaf = kind === 'orange' && stdCol.g > stdCol.r * 1.1;
        const isRubyShard = kind === 'watermelon' && isShard && stdCol.r > stdCol.g * 1.1;
        const baseCol = isGreenLeaf
          ? new THREE.Color(0x00b84c)
          : isRubyShard
            ? new THREE.Color(pal.core)
            : new THREE.Color(isShard ? pal.core : pal.outer);

        const emCol = isGreenLeaf
          ? new THREE.Color(0x006628)
          : isRubyShard
            ? new THREE.Color(0x990024)
            : new THREE.Color(isShard ? pal.core : pal.emissive);

        const phys = new THREE.MeshPhysicalMaterial({
          color: baseCol,
          map: std.map ?? null,
          roughness: isBomb ? 0.38 : 0.065,
          metalness: isBomb ? 0.6 : 0.34,
          ior: 1.76,
          clearcoat: isBomb ? 0.3 : 1.0,
          clearcoatRoughness: 0.03,
          iridescence: isBomb ? 0 : 0.28,
          iridescenceIOR: 1.48,
          iridescenceThicknessRange: [160, 380],
          envMapIntensity: isBomb ? 0.9 : 1.75,
          transparent: !isBomb,
          opacity: isBomb ? 1.0 : isShard ? 0.92 : 0.9,
          side: THREE.DoubleSide,
          flatShading: true,
          emissive: emCol,
          // bomb iron only catches a faint warm cast from its own core
          emissiveIntensity: isBomb ? 0.05 : isShard ? 0.42 : 0.26,
        });
        if (phys.map) {
          phys.color.setHex(0x66ff9e);
          phys.map.magFilter = THREE.NearestFilter;
          phys.map.needsUpdate = true;
        }
        return phys;
      });

      node.material = Array.isArray(node.material) ? upgraded : upgraded[0];

      if (kind !== 'bomb') {
        const edgesGeo = new THREE.EdgesGeometry(node.geometry, 20);
        const edgeColor = new THREE.Color(isShard ? spec.crystalCore : spec.crystalPrimary).lerp(
          new THREE.Color(0xffffff),
          0.35,
        );
        const edgeMat = new THREE.LineBasicMaterial({
          color: edgeColor,
          transparent: true,
          opacity: isShard ? 0.55 : 0.32,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const lines = new THREE.LineSegments(edgesGeo, edgeMat);
        node.add(lines);
      }
    });
  }

  resize(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(240, height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);

    this.camera.aspect = this.width / this.height;
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const camZ = (this.height * 0.5) / Math.tan(fovRad * 0.5);
    this.camera.position.set(0, 0, camZ);
    this.camera.lookAt(0, 0, 0);
    this.camera.near = Math.max(10, camZ * 0.15);
    this.camera.far = camZ * 4.0;
    this.camera.updateProjectionMatrix();
  }

  private toWorldX(sx: number, shakeX: number): number {
    return sx - this.width * 0.5 + shakeX;
  }

  private toWorldY(sy: number, shakeY: number): number {
    return this.height * 0.5 - sy - shakeY;
  }

  render(sceneData: RenderScene): void {
    if (this.disposed) return;

    const { shakeX, shakeY } = sceneData;

    // time stops in pause: frozen fruit stay in place, the world dims and loses saturation
    // tweened over ~200 ms and set every frame, so every way out of pause restores it
    const target = sceneData.hud.phase === 'paused' ? EXPOSURE_PAUSED : EXPOSURE;
    const dt = this.exposureLastMs < 0 ? 1 : Math.max(0, (sceneData.nowMs - this.exposureLastMs) * 0.001);
    this.exposureLastMs = sceneData.nowMs;
    const step = ((EXPOSURE - EXPOSURE_PAUSED) * Math.min(dt, 1)) / EXPOSURE_TWEEN;
    this.exposure = target > this.exposure ? Math.min(target, this.exposure + step) : Math.max(target, this.exposure - step);
    this.renderer.toneMappingExposure = this.exposure;

    // 1. Sync Whole Crystal Fruits & Menu Orbs (+ fruit held frozen while paused, drawn static)
    const activeWholeIds = new Set<number>();
    for (const list of [sceneData.entities, sceneData.frozenEntities]) for (const e of list) {
      activeWholeIds.add(e.id);
      const pack = this.assets.get(e.kind);
      if (!pack) continue;

      let entry = this.wholeNodes.get(e.id);
      if (!entry || entry.kind !== e.kind) {
        if (entry) this.scene.remove(entry.obj);
        const obj = pack.whole.clone(true);
        this.scene.add(obj);
        entry = { kind: e.kind, obj };
        this.wholeNodes.set(e.id, entry);
      }

      const hover = e.hoverAmount ?? 0;
      const scaleBoost = (e.kind === 'banana' ? 1.18 : 1.08) * (1 + hover * 0.05);
      entry.obj.position.set(this.toWorldX(e.x, shakeX), this.toWorldY(e.y, shakeY), hover * 12);
      entry.obj.scale.setScalar(e.radius * scaleBoost);
      entry.obj.rotation.order = 'XYZ';
      entry.obj.rotation.set(e.rotX, e.rotY, e.rotZ);
    }
    for (const [id, entry] of this.wholeNodes) {
      if (!activeWholeIds.has(id)) {
        this.scene.remove(entry.obj);
        this.wholeNodes.delete(id);
      }
    }

    // 2. Sync Exploding 3D Crystal Shards
    const activeShardIds = new Set<number>();
    for (const s of sceneData.shards) {
      activeShardIds.add(s.id);
      const pack = this.assets.get(s.kind);
      const template = pack?.shards[s.variant] ?? pack?.shards[0];
      if (!template) continue;

      const key = `${s.kind}_s${s.variant}`;
      let entry = this.shardNodes.get(s.id);
      if (!entry || entry.key !== key) {
        if (entry) this.scene.remove(entry.obj);
        const obj = template.clone(true);
        this.scene.add(obj);
        entry = { key, obj };
        this.shardNodes.set(s.id, entry);
      }

      const lifeRatio = Math.max(0, Math.min(1, s.life / s.maxLife));
      const popScale = lifeRatio < 0.28 ? lifeRatio / 0.28 : 1.0;
      entry.obj.position.set(this.toWorldX(s.x, shakeX), this.toWorldY(s.y, shakeY), s.z);
      entry.obj.scale.setScalar(s.scale * popScale);
      entry.obj.rotation.order = 'XYZ';
      entry.obj.rotation.set(s.rotX, s.rotY, s.rotZ);
    }
    for (const [id, entry] of this.shardNodes) {
      if (!activeShardIds.has(id)) {
        this.scene.remove(entry.obj);
        this.shardNodes.delete(id);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    this.envRT.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
