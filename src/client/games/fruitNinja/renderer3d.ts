import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FloatBody, HUD_FLOATS, motionScale } from '../../world/floatBody.js';
import { CARD_PARALLAX, cardCavityOutline, cardRockOutline, geodeCardRect } from '../../world/geodeCard.js';
import type { RenderScene } from './renderer.js';
import {
  CARD_FRUIT_FRAC,
  CARD_HOVER_SCALE,
  FRUIT_SPECS,
  GEODE_KINDS,
  type FruitKind,
  type GeodeKind,
} from './types.js';

interface LoadedAssetPack {
  whole: THREE.Object3D;
  shards: THREE.Object3D[];
}

interface LoadedGeodePack {
  shells: THREE.Object3D[];
  vein: THREE.Object3D | null;
  cores: THREE.Object3D[];
  rockShards: THREE.Object3D[];
  crystalShards: THREE.Object3D[];
}

interface GeodeNodeEntry {
  kind: GeodeKind;
  obj: THREE.Group;
  shellsGroup: THREE.Group;
  vein: THREE.Object3D | null;
  cores: THREE.Object3D[];
  veinMats: THREE.MeshStandardMaterial[];
  crystalMats: THREE.MeshPhysicalMaterial[];
  edgeMats: THREE.LineBasicMaterial[];
  dynamicMats: THREE.Material[];
  frozen: boolean;
  lastHex3d: number;
  lastCrackGlow: number;
  lastShellHidden: boolean;
  lastBrokenPlatesMask: number;
  lastCoreVariant: number;
}

/** Meteorite bomb: outer iron, core, and the orange glow of its cracks (spec §4.4). */
const BOMB = { outer: 0x14110f, core: 0x2a1206, emissive: 0xff8a3d };
const EXPOSURE = 1.04;
const EXPOSURE_PAUSED = 0.8;
/** Seconds for the pause dim to tween fully in or out. */
const EXPOSURE_TWEEN = 0.2;
/** Colour/emissive multiplier for the frozen world behind the pause cards. */
const FROZEN_DIM = 0.55;

type NodeEntry = { obj: THREE.Object3D; frozen: boolean };

const ALL_KINDS = Object.keys(FRUIT_SPECS) as FruitKind[];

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
  private maxDpr = 1.5;
  private disposed = false;
  /** prefers-reduced-motion, read once (same as the 2D renderer): card rise vs fade. */
  private readonly motion = motionScale();
  private exposure = EXPOSURE;
  private exposureLastMs = -1;

  private assets = new Map<FruitKind, LoadedAssetPack>();
  private geodeAssets = new Map<GeodeKind, LoadedGeodePack>();
  private wholeNodes = new Map<number, NodeEntry & { kind: FruitKind }>();
  private geodeNodes = new Map<number, GeodeNodeEntry>();
  private plateNodes = new Map<number, NodeEntry & { key: string }>();
  private shardNodes = new Map<number, NodeEntry & { key: string; tintMat?: THREE.Material[] }>();
  private activeWholeIds = new Set<number>();
  private activeGeodeIds = new Set<number>();
  private activePlateIds = new Set<number>();
  private activeShardIds = new Set<number>();
  private readonly accentTargetColor = new THREE.Color(0x7b5cff);
  /** Pause: original material → dimmed clone, and back (swapping restores the exact originals). */
  private dimmedOf = new Map<THREE.Material, THREE.Material>();
  private originalOf = new Map<THREE.Material, THREE.Material>();
  /** Depth-only rock-shaped meshes over the pause cards, so the frozen world never draws over them. */
  private occluders: THREE.Mesh[] = [];
  private occluderGeos = new Map<string, THREE.ShapeGeometry>();
  private rimOccluderGeos = new Map<string, THREE.ShapeGeometry>();
  private occluderFloats = new Map<number, FloatBody>();
  private occluderMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });

  private pauseBlurRT: THREE.WebGLRenderTarget | null = null;
  private pauseBlurRT2: THREE.WebGLRenderTarget | null = null;
  private pauseBlurScene: THREE.Scene | null = null;
  private pauseBlurCam: THREE.OrthographicCamera | null = null;
  private pauseBlurMat: THREE.ShaderMaterial | null = null;
  private pauseBlurQuad: THREE.Mesh | null = null;

  private loadedCount = 0;
  private totalCount = ALL_KINDS.length + GEODE_KINDS.length;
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

    for (const gKind of GEODE_KINDS) {
      const url = `/models/${gKind}.glb`;
      loader.load(
        url,
        (gltf) => {
          if (this.disposed) return;
          const pack = this.extractGeodePack(gltf.scene);
          this.geodeAssets.set(gKind, pack);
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

  private extractGeodePack(root: THREE.Group): LoadedGeodePack {
    const shellPairs: Array<{ idx: number; obj: THREE.Object3D }> = [];
    let vein: THREE.Object3D | null = null;
    const coreSlots: Array<{ idx: number; obj: THREE.Object3D }> = [];
    const rockShards: THREE.Object3D[] = [];
    const crystalShards: THREE.Object3D[] = [];

    for (const obj of root.children) {
      const n = obj.name.toLowerCase();
      if (n.startsWith('shell_')) {
        const idx = Number.parseInt(n.slice(6), 10) || 0;
        shellPairs.push({ idx, obj });
      } else if (n.startsWith('vein')) {
        vein = obj;
      } else if (n.startsWith('core_spires') || n.startsWith('innercrystals')) {
        coreSlots.push({ idx: 0, obj });
      } else if (n.startsWith('core_starburst')) {
        coreSlots.push({ idx: 1, obj });
      } else if (n.startsWith('core_cathedral')) {
        coreSlots.push({ idx: 2, obj });
      } else if (n.includes('rockshard')) {
        rockShards.push(obj);
      } else if (n.includes('crystalshard')) {
        crystalShards.push(obj);
      }
    }

    shellPairs.sort((a, b) => a.idx - b.idx);
    coreSlots.sort((a, b) => a.idx - b.idx);

    const prepGeodeObj = (obj: THREE.Object3D, role: 'rock' | 'vein' | 'crystal', addEdges: boolean): THREE.Object3D => {
      const wrapper = new THREE.Group();
      const clone = obj.clone(true);
      clone.position.set(0, 0, 0);
      clone.rotation.set(0, 0, 0);
      clone.scale.set(1, 1, 1);
      this.enhanceGeodeMaterials(clone, role, addEdges);
      wrapper.add(clone);
      return wrapper;
    };

    return {
      shells: shellPairs.map((p) => prepGeodeObj(p.obj, 'rock', false)),
      vein: vein ? prepGeodeObj(vein, 'vein', false) : null,
      cores: coreSlots.map((c) => prepGeodeObj(c.obj, 'crystal', true)),
      rockShards: rockShards.map((s) => prepGeodeObj(s, 'rock', false)),
      crystalShards: crystalShards.map((s) => prepGeodeObj(s, 'crystal', true)),
    };
  }

  private enhanceGeodeMaterials(root: THREE.Object3D, defaultRole: 'rock' | 'vein' | 'crystal', addEdges: boolean): void {
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      let hasCrystal = false;
      const upgraded = mats.map((m) => {
        const std = m as THREE.MeshStandardMaterial;
        const mName = (std.name || '').toLowerCase();
        if (mName.includes('rock') || defaultRole === 'rock') {
          const mat = new THREE.MeshStandardMaterial({
            color: 0x1e1a26,
            roughness: 0.78,
            metalness: 0.1,
            emissive: new THREE.Color(0x0b0814),
            emissiveIntensity: 0.16,
            flatShading: true,
          });
          mat.userData.geodeRole = 'rock';
          return mat;
        }
        if (mName.includes('vein') || defaultRole === 'vein') {
          const col = std.color ? std.color.clone() : new THREE.Color(0xff2a6d);
          const mat = new THREE.MeshStandardMaterial({
            color: col,
            emissive: col.clone(),
            emissiveIntensity: 1.5,
            roughness: 0.18,
            flatShading: true,
          });
          mat.userData.geodeRole = 'vein';
          return mat;
        }
        hasCrystal = true;
        const isAlt = mName.includes('crystalalt');
        const baseHex = isAlt ? 0xfbbf24 : 0xff2a6d;
        const col = std.color && !isAlt ? std.color.clone() : new THREE.Color(baseHex);
        const phys = new THREE.MeshPhysicalMaterial({
          color: col,
          roughness: 0.05,
          metalness: 0.25,
          ior: 1.78,
          clearcoat: 1.0,
          clearcoatRoughness: 0.03,
          iridescence: 0.35,
          iridescenceIOR: 1.48,
          iridescenceThicknessRange: [160, 380],
          envMapIntensity: 1.9,
          transparent: true,
          opacity: 0.93,
          side: THREE.FrontSide,
          flatShading: true,
          emissive: col.clone(),
          emissiveIntensity: 0.45,
        });
        phys.userData.geodeRole = isAlt ? 'crystal_alt' : 'crystal';
        return phys;
      });

      node.material = Array.isArray(node.material) ? upgraded : upgraded[0];
      if (addEdges && hasCrystal) {
        const edgesGeo = new THREE.EdgesGeometry(node.geometry, 20);
        const edgeMat = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.48,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        edgeMat.userData.geodeRole = 'edge';
        node.add(new THREE.LineSegments(edgesGeo, edgeMat));
      }
    });
  }

  private createGeodeNode(kind: GeodeKind, pack: LoadedGeodePack): GeodeNodeEntry {
    const obj = new THREE.Group();
    const shellsGroup = new THREE.Group();
    const veinMats: THREE.MeshStandardMaterial[] = [];
    const crystalMats: THREE.MeshPhysicalMaterial[] = [];
    const edgeMats: THREE.LineBasicMaterial[] = [];
    const dynamicMats: THREE.Material[] = [];

    for (const s of pack.shells) {
      shellsGroup.add(s.clone(true));
    }
    obj.add(shellsGroup);

    const cloneDynamic = (src: THREE.Object3D): THREE.Object3D => {
      const c = src.clone(true);
      c.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          const cloned = mats.map((m) => {
            const role = m.userData?.geodeRole;
            if (role === 'vein' || role === 'crystal' || role === 'crystal_alt') {
              const cm = m.clone();
              cm.userData.geodeRole = role;
              dynamicMats.push(cm);
              if (role === 'vein' && cm instanceof THREE.MeshStandardMaterial) {
                veinMats.push(cm);
              } else if (role === 'crystal' && cm instanceof THREE.MeshPhysicalMaterial) {
                crystalMats.push(cm);
              }
              return cm;
            }
            return m;
          });
          node.material = Array.isArray(node.material) ? cloned : cloned[0];
        } else if (node instanceof THREE.LineSegments && node.material instanceof THREE.LineBasicMaterial) {
          const em = node.material.clone();
          dynamicMats.push(em);
          edgeMats.push(em);
          node.material = em;
        }
      });
      return c;
    };

    const vein = pack.vein ? cloneDynamic(pack.vein) : null;
    if (vein) obj.add(vein);

    const cores = pack.cores.map((core) => {
      const c = cloneDynamic(core);
      obj.add(c);
      return c;
    });

    this.scene.add(obj);
    return {
      kind,
      obj,
      shellsGroup,
      vein,
      cores,
      veinMats,
      crystalMats,
      edgeMats,
      dynamicMats,
      frozen: false,
      lastHex3d: -1,
      lastCrackGlow: -1,
      lastShellHidden: false,
      lastBrokenPlatesMask: -1,
      lastCoreVariant: -1,
    };
  }

  private disposeGeodeNode(entry: GeodeNodeEntry): void {
    this.scene.remove(entry.obj);
    for (const m of entry.dynamicMats) {
      const d = this.dimmedOf.get(m);
      if (d) {
        d.dispose();
        this.dimmedOf.delete(m);
        this.originalOf.delete(d);
      }
      m.dispose();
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

        const pal = spec.material3d;
        const stdCol = std.color ? std.color.clone() : new THREE.Color(pal.outer);
        const matName = (std.name || '').toLowerCase();
        const isAccent =
          matName.includes('accent') ||
          matName.includes('leaf') ||
          matName.includes('crown') ||
          (kind === 'orange' && stdCol.g > stdCol.r * 1.1);
        const isRubyShard = kind === 'watermelon' && isShard && stdCol.r > stdCol.g * 1.1;
        const isCore = matName.includes('core') || isRubyShard;

        let baseCol: THREE.Color;
        let emCol: THREE.Color;
        if (isAccent && pal.accent !== undefined) {
          baseCol = new THREE.Color(pal.accent);
          emCol = new THREE.Color(pal.accentEmissive ?? pal.accent);
        } else if (isCore || (isShard && !matName.includes('outer'))) {
          baseCol = new THREE.Color(pal.core);
          emCol = new THREE.Color(isRubyShard ? 0x990024 : isShard ? pal.core : pal.emissive);
        } else {
          baseCol = new THREE.Color(pal.outer);
          emCol = new THREE.Color(pal.emissive);
        }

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
          side: isShard ? THREE.DoubleSide : THREE.FrontSide,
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

  setMaxDpr(maxDpr: number): void {
    const clamped = Math.max(1, Math.min(1.5, maxDpr));
    if (Math.abs(this.maxDpr - clamped) < 0.01) return;
    this.maxDpr = clamped;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(240, height);
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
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

  private getOccluderGeo(color: string): THREE.ShapeGeometry {
    let geo = this.occluderGeos.get(color);
    if (!geo) {
      const pts = cardRockOutline(color);
      const shape = new THREE.Shape();
      pts.forEach(([x, y], i) => {
        if (i === 0) shape.moveTo(x, -y);
        else shape.lineTo(x, -y);
      });
      shape.closePath();
      geo = new THREE.ShapeGeometry(shape);
      this.occluderGeos.set(color, geo);
    }
    return geo;
  }

  private getRimOccluderGeo(color: string): THREE.ShapeGeometry {
    let geo = this.rimOccluderGeos.get(color);
    if (!geo) {
      const pts = cardRockOutline(color);
      const shape = new THREE.Shape();
      pts.forEach(([x, y], i) => {
        if (i === 0) shape.moveTo(x, -y);
        else shape.lineTo(x, -y);
      });
      shape.closePath();
      const cav = cardCavityOutline(color);
      const hole = new THREE.Path();
      for (let i = cav.length - 1; i >= 0; i--) {
        const [x, y] = cav[i];
        if (i === cav.length - 1) hole.moveTo(x, -y);
        else hole.lineTo(x, -y);
      }
      hole.closePath();
      shape.holes.push(hole);
      geo = new THREE.ShapeGeometry(shape);
      this.rimOccluderGeos.set(color, geo);
    }
    return geo;
  }

  private getOccluderFloat(id: number): FloatBody {
    let b = this.occluderFloats.get(id);
    if (!b) {
      b = new FloatBody({ ...HUD_FLOATS.card, phase: HUD_FLOATS.card.phase + id * 1.7 });
      if (this.occluderFloats.size >= 64) this.occluderFloats.clear();
      this.occluderFloats.set(id, b);
    }
    return b;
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

    this.accentTargetColor.setHex(sceneData.accentLightColor ?? 0x7b5cff);
    this.accentLight.color.lerp(this.accentTargetColor, Math.min(1, Math.max(0.01, dt * 6)));

    // Pause: the frozen world is a dimmed backdrop pushed back in depth. Its world x/y/scale are
    // multiplied by k = (camZ - z) / camZ, so it projects to exactly the same screen px; depth-only
    // occluders over the cards (between the backdrop and the card fruit) keep the cards in front.
    const paused = sceneData.hud.phase === 'paused';
    const camZ = this.camera.position.z;
    const frozenZ = -Math.max(600, this.height * 0.8);

    // 1. Sync Whole Crystal Fruits & Menu Orbs (+ fruit held frozen while paused, drawn static)
    const activeWholeIds = this.activeWholeIds;
    activeWholeIds.clear();
    for (const list of [sceneData.entities, sceneData.frozenEntities]) {
      const frozen = list === sceneData.frozenEntities;
      for (const e of list) {
        activeWholeIds.add(e.id);
        const pack = this.assets.get(e.kind);
        if (!pack) continue;

        let entry = this.wholeNodes.get(e.id);
        if (!entry || entry.kind !== e.kind) {
          if (entry) this.scene.remove(entry.obj);
          const obj = pack.whole.clone(true);
          this.scene.add(obj);
          entry = { kind: e.kind, obj, frozen: false };
          this.wholeNodes.set(e.id, entry);
        }
        this.setFrozenLook(entry, frozen);

        const hover = e.hoverAmount ?? 0;
        const scaleBoost = FRUIT_SPECS[e.kind].scaleBoost * (1 + hover * 0.05);
        const z = frozen ? frozenZ : e.menuAction ? -16 + hover * 10 : hover * 12;
        const k = (camZ - z) / camZ;
        entry.obj.position.set(this.toWorldX(e.x, shakeX) * k, this.toWorldY(e.y, shakeY) * k, z);
        entry.obj.scale.setScalar(e.radius * scaleBoost * k);
        entry.obj.rotation.order = 'XYZ';
        entry.obj.rotation.set(e.rotX, e.rotY, e.rotZ);
      }
    }
    for (const [id, entry] of this.wholeNodes) {
      if (!activeWholeIds.has(id)) {
        this.scene.remove(entry.obj);
        this.wholeNodes.delete(id);
      }
    }

    // 1b. Sync Closed / Focused / Cracked 3D Geodes
    const activeGeodeIds = this.activeGeodeIds;
    activeGeodeIds.clear();
    for (const g of sceneData.geodes ?? []) {
      activeGeodeIds.add(g.id);
      const pack = this.geodeAssets.get(g.kind);
      if (!pack) continue;

      let entry = this.geodeNodes.get(g.id);
      if (!entry || entry.kind !== g.kind) {
        if (entry) this.disposeGeodeNode(entry);
        entry = this.createGeodeNode(g.kind, pack);
        this.geodeNodes.set(g.id, entry);
      }

      if (entry.lastHex3d !== g.hex3d) {
        entry.lastHex3d = g.hex3d;
        for (const vm of entry.veinMats) {
          vm.color.setHex(g.hex3d);
          vm.emissive.setHex(g.hex3d);
        }
        for (const cm of entry.crystalMats) {
          cm.color.setHex(g.hex3d);
          cm.emissive.setHex(g.hex3d);
        }
        for (const em of entry.edgeMats) {
          em.color.setHex(g.hex3d).lerp(new THREE.Color(0xffffff), 0.45);
        }
      }

      if (
        entry.lastCrackGlow !== g.crackGlow ||
        entry.lastShellHidden !== g.shellHidden ||
        entry.lastBrokenPlatesMask !== g.brokenPlatesMask
      ) {
        entry.lastCrackGlow = g.crackGlow;
        entry.lastShellHidden = g.shellHidden;
        entry.lastBrokenPlatesMask = g.brokenPlatesMask;
        entry.shellsGroup.visible = !g.shellHidden;
        entry.shellsGroup.children.forEach((ch, i) => {
          ch.visible = !g.shellHidden && (g.brokenPlatesMask & (1 << i)) === 0;
        });
        const brokenCount =
          ((g.brokenPlatesMask >> 0) & 1) +
          ((g.brokenPlatesMask >> 1) & 1) +
          ((g.brokenPlatesMask >> 2) & 1) +
          ((g.brokenPlatesMask >> 3) & 1) +
          ((g.brokenPlatesMask >> 4) & 1) +
          ((g.brokenPlatesMask >> 5) & 1);
        if (entry.vein) entry.vein.visible = !g.shellHidden && brokenCount < 3;
        for (const vm of entry.veinMats) {
          vm.emissiveIntensity = 1.2 + g.crackGlow * 3.8;
        }
        for (const cm of entry.crystalMats) {
          cm.emissiveIntensity = 0.42 + g.crackGlow * 0.75 + (g.shellHidden ? 0.55 : 0);
        }
      }

      const coreIdx = entry.cores.length > 0 ? g.coreVariant % entry.cores.length : 0;
      if (entry.lastCoreVariant !== coreIdx) {
        entry.lastCoreVariant = coreIdx;
        entry.cores.forEach((c, idx) => {
          c.visible = idx === coreIdx;
        });
      }

      this.setFrozenLook(entry, paused);

      const z = paused ? frozenZ : 10;
      const k = (camZ - z) / camZ;
      entry.obj.position.set(this.toWorldX(g.x, shakeX) * k, this.toWorldY(g.y, shakeY) * k, z);
      entry.obj.scale.setScalar(g.radius * 1.12 * g.visualScale * k);
      entry.obj.rotation.order = 'XYZ';
      entry.obj.rotation.set(g.rotX, g.rotY, g.rotZ);
    }
    for (const [id, entry] of this.geodeNodes) {
      if (!activeGeodeIds.has(id)) {
        this.disposeGeodeNode(entry);
        this.geodeNodes.delete(id);
      }
    }

    // 1c. Sync Exploding Basalt Shell Plates (Shell_0..Shell_5 flying off cracked geodes)
    const activePlateIds = this.activePlateIds;
    activePlateIds.clear();
    for (const p of sceneData.shellPlates ?? []) {
      activePlateIds.add(p.id);
      const pack = this.geodeAssets.get(p.geodeKind);
      const template = pack?.shells[p.plateIndex % Math.max(1, pack.shells.length)];
      if (!template) continue;

      const key = `${p.geodeKind}_p${p.plateIndex}`;
      let entry = this.plateNodes.get(p.id);
      if (!entry || entry.key !== key) {
        if (entry) this.scene.remove(entry.obj);
        const obj = template.clone(true);
        this.scene.add(obj);
        entry = { key, obj, frozen: false };
        this.plateNodes.set(p.id, entry);
      }
      this.setFrozenLook(entry, paused);

      const lifeRatio = Math.max(0, Math.min(1, p.life / p.maxLife));
      const popScale = lifeRatio < 0.25 ? lifeRatio / 0.25 : 1.0;
      const z = paused ? frozenZ + Math.max(-150, Math.min(150, p.z)) : p.z;
      const k = paused ? (camZ - z) / camZ : 1;
      entry.obj.position.set(this.toWorldX(p.x, shakeX) * k, this.toWorldY(p.y, shakeY) * k, z);
      entry.obj.scale.setScalar(p.scale * popScale * k);
      entry.obj.rotation.order = 'XYZ';
      entry.obj.rotation.set(p.rotX, p.rotY, p.rotZ);
    }
    for (const [id, entry] of this.plateNodes) {
      if (!activePlateIds.has(id)) {
        this.scene.remove(entry.obj);
        this.plateNodes.delete(id);
      }
    }

    // 2. Sync Exploding 3D Crystal Shards (frozen in pause: same backdrop treatment)
    const activeShardIds = this.activeShardIds;
    activeShardIds.clear();
    for (const s of sceneData.shards) {
      activeShardIds.add(s.id);
      let template: THREE.Object3D | undefined;
      if (s.geodeKind) {
        const gPack = this.geodeAssets.get(s.geodeKind);
        const pool = s.isRockShard ? gPack?.rockShards : gPack?.crystalShards;
        template = pool && pool.length > 0 ? pool[s.variant % pool.length] : undefined;
      } else {
        const pack = this.assets.get(s.kind);
        template = pack?.shards[s.variant] ?? pack?.shards[0];
      }
      if (!template) continue;

      const key = s.geodeKind
        ? `${s.geodeKind}_${s.isRockShard ? 'r' : 'c'}${s.variant}_${s.tintHex ?? 0}`
        : `${s.kind}_s${s.variant}`;
      let entry = this.shardNodes.get(s.id);
      if (!entry || entry.key !== key) {
        if (entry) {
          this.scene.remove(entry.obj);
          entry.tintMat?.forEach((m) => m.dispose());
        }
        const obj = template.clone(true);
        const tintMat: THREE.Material[] = [];
        if (s.geodeKind && !s.isRockShard && s.tintHex !== undefined) {
          const hex = s.tintHex;
          obj.traverse((node) => {
            if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshPhysicalMaterial) {
              const cm = node.material.clone();
              cm.color.setHex(hex);
              cm.emissive.setHex(hex);
              tintMat.push(cm);
              node.material = cm;
            }
          });
        }
        this.scene.add(obj);
        entry = { key, obj, frozen: false, tintMat: tintMat.length > 0 ? tintMat : undefined };
        this.shardNodes.set(s.id, entry);
      }
      this.setFrozenLook(entry, paused);

      const lifeRatio = Math.max(0, Math.min(1, s.life / s.maxLife));
      const popScale = lifeRatio < 0.28 ? lifeRatio / 0.28 : 1.0;
      const z = paused ? frozenZ + Math.max(-150, Math.min(150, s.z)) : s.z;
      const k = paused ? (camZ - z) / camZ : 1;
      entry.obj.position.set(this.toWorldX(s.x, shakeX) * k, this.toWorldY(s.y, shakeY) * k, z);
      entry.obj.scale.setScalar(s.scale * popScale * k);
      entry.obj.rotation.order = 'XYZ';
      entry.obj.rotation.set(s.rotX, s.rotY, s.rotZ);
    }
    for (const [id, entry] of this.shardNodes) {
      if (!activeShardIds.has(id)) {
        this.scene.remove(entry.obj);
        entry.tintMat?.forEach((m) => m.dispose());
        this.shardNodes.delete(id);
      }
    }

    // 3. Card occluders:
    //    - In pause: solid rock silhouette at 0.35 × backdrop depth hides frozen world behind cards.
    //    - Always for cards: hollow-rim rock wall at z = +22 tucks fruit edges inside the 3D cavity.
    let used = 0;
    const ctrl = sceneData.controller;
    const hasPtr = ctrl.connected || ctrl.source === 'mouse';
    const parX = hasPtr ? (ctrl.x - 0.5) * 2 : 0;
    const parY = hasPtr ? (ctrl.y - 0.5) * 2 : 0;
    const tSec = sceneData.nowMs * 0.001;
    const placeOcc = (geo: THREE.ShapeGeometry, cx: number, cy: number, s: number, rotDeg: number, z: number) => {
      const k = (camZ - z) / camZ;
      let occ = this.occluders[used];
      if (!occ) {
        occ = new THREE.Mesh(geo, this.occluderMat);
        occ.renderOrder = -1;
        this.occluders.push(occ);
        this.scene.add(occ);
      } else if (occ.geometry !== geo) {
        occ.geometry = geo;
      }
      occ.visible = true;
      occ.position.set(this.toWorldX(cx, shakeX) * k, this.toWorldY(cy, shakeY) * k, z);
      occ.rotation.set(0, 0, -(rotDeg * Math.PI) / 180);
      occ.scale.set(s * k, s * k, 1);
      used++;
    };
    const zo = frozenZ * 0.35;
    const zRim = 22;
    for (const e of sceneData.entities) {
      const r = geodeCardRect(e, sceneData.nowMs, this.width, this.motion);
      if (!r) continue;
      const color = e.menuRingColor ?? '#8fe3ff';
      const p = this.getOccluderFloat(e.id).pose(tSec, parX * CARD_PARALLAX, parY * CARD_PARALLAX, this.motion);
      const s = r.w * (1 + CARD_HOVER_SCALE * (e.hoverAmount ?? 0));
      const cx = r.x + r.w * 0.5 + p.x;
      const cy = r.y + r.h * CARD_FRUIT_FRAC + p.y;
      if (paused) placeOcc(this.getOccluderGeo(color), cx, cy, s, p.rotDeg, zo);
      placeOcc(this.getRimOccluderGeo(color), cx, cy, s, p.rotDeg, zRim);
    }
    for (let i = used; i < this.occluders.length; i++) this.occluders[i].visible = false;

    const hasFrozenBackdrop = paused && (sceneData.frozenEntities.length > 0 || sceneData.shards.length > 0);
    if (!hasFrozenBackdrop) {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const blur = this.ensurePauseBlur(this.width, this.height);
    // Pass 1: render only frozen fruits & shards (with card occluders active so cards hide fruit behind them)
    for (const entry of this.wholeNodes.values()) {
      if (!entry.frozen) entry.obj.visible = false;
    }

    this.renderer.setRenderTarget(blur.rt);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    // Pass 1b: horizontal separable Gaussian blur -> rt2
    blur.mat.uniforms.uTex.value = blur.rt.texture;
    (blur.mat.uniforms.uDir.value as THREE.Vector2).set(1 / blur.bw, 0);
    this.renderer.setRenderTarget(blur.rt2);
    this.renderer.clear();
    this.renderer.render(blur.scene, blur.cam);
    this.renderer.setRenderTarget(null);

    // Pass 2: vertical Gaussian blur onto main framebuffer, then sharp pause-card fruits on top
    for (const entry of this.wholeNodes.values()) {
      entry.obj.visible = !entry.frozen;
    }
    for (const entry of this.shardNodes.values()) {
      entry.obj.visible = false;
    }

    blur.mat.uniforms.uTex.value = blur.rt2.texture;
    (blur.mat.uniforms.uDir.value as THREE.Vector2).set(0, 1 / blur.bh);

    this.renderer.clear();
    this.renderer.autoClear = false;
    this.renderer.render(blur.scene, blur.cam);
    this.renderer.render(this.scene, this.camera);
    this.renderer.autoClear = true;

    for (const entry of this.wholeNodes.values()) entry.obj.visible = true;
    for (const entry of this.shardNodes.values()) entry.obj.visible = true;
  }

  private ensurePauseBlur(width: number, height: number): {
    rt: THREE.WebGLRenderTarget;
    rt2: THREE.WebGLRenderTarget;
    bw: number;
    bh: number;
    scene: THREE.Scene;
    cam: THREE.OrthographicCamera;
    mat: THREE.ShaderMaterial;
  } {
    const bw = Math.max(240, Math.floor(width * 0.75));
    const bh = Math.max(180, Math.floor(height * 0.75));
    const rtOpts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    };
    if (!this.pauseBlurRT) {
      this.pauseBlurRT = new THREE.WebGLRenderTarget(bw, bh, rtOpts);
      this.pauseBlurRT2 = new THREE.WebGLRenderTarget(bw, bh, rtOpts);
    } else if (this.pauseBlurRT.width !== bw || this.pauseBlurRT.height !== bh) {
      this.pauseBlurRT.setSize(bw, bh);
      this.pauseBlurRT2?.setSize(bw, bh);
    }

    if (!this.pauseBlurScene || !this.pauseBlurCam || !this.pauseBlurMat) {
      this.pauseBlurScene = new THREE.Scene();
      this.pauseBlurCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.pauseBlurMat = new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uTex: { value: this.pauseBlurRT.texture },
          uDir: { value: new THREE.Vector2(1 / bw, 0) },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uTex;
          uniform vec2 uDir;
          varying vec2 vUv;
          void main() {
            vec4 c = texture2D(uTex, vUv) * 0.227027;
            vec2 o1 = uDir * 1.384615;
            vec2 o2 = uDir * 3.230769;
            c += texture2D(uTex, vUv + o1) * 0.316216;
            c += texture2D(uTex, vUv - o1) * 0.316216;
            c += texture2D(uTex, vUv + o2) * 0.070270;
            c += texture2D(uTex, vUv - o2) * 0.070270;
            gl_FragColor = c;
          }
        `,
      });
      this.pauseBlurQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.pauseBlurMat);
      this.pauseBlurScene.add(this.pauseBlurQuad);
    }

    return {
      rt: this.pauseBlurRT,
      rt2: this.pauseBlurRT2!,
      bw,
      bh,
      scene: this.pauseBlurScene,
      cam: this.pauseBlurCam,
      mat: this.pauseBlurMat,
    };
  }

  /** Swap a node's materials to their dimmed clones (frozen) or back to the exact originals. */
  private setFrozenLook(entry: NodeEntry, frozen: boolean): void {
    if (entry.frozen === frozen) return;
    entry.frozen = frozen;
    const swap = (m: THREE.Material): THREE.Material => (frozen ? this.dimmed(m) : (this.originalOf.get(m) ?? m));
    entry.obj.traverse((node) => {
      if (!(node instanceof THREE.Mesh || node instanceof THREE.LineSegments)) return;
      node.material = Array.isArray(node.material) ? node.material.map(swap) : swap(node.material);
    });
  }

  private dimmed(m: THREE.Material): THREE.Material {
    const cached = this.dimmedOf.get(m);
    if (cached) return cached;
    const d = m.clone();
    if (d instanceof THREE.MeshStandardMaterial) {
      d.color.multiplyScalar(FROZEN_DIM);
      d.emissive.multiplyScalar(FROZEN_DIM);
    } else if (d instanceof THREE.LineBasicMaterial) {
      d.opacity *= FROZEN_DIM;
    }
    this.dimmedOf.set(m, d);
    this.originalOf.set(d, m);
    return d;
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of this.geodeNodes.values()) this.disposeGeodeNode(entry);
    this.geodeNodes.clear();
    for (const entry of this.shardNodes.values()) entry.tintMat?.forEach((m) => m.dispose());
    this.shardNodes.clear();
    for (const d of this.dimmedOf.values()) d.dispose();
    for (const g of this.occluderGeos.values()) g.dispose();
    for (const g of this.rimOccluderGeos.values()) g.dispose();
    this.occluderMat.dispose();
    this.pauseBlurRT?.dispose();
    this.pauseBlurRT2?.dispose();
    this.pauseBlurMat?.dispose();
    this.pauseBlurQuad?.geometry.dispose();
    this.envRT.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
