"""
Blender 4.2 Headless 3D Closed Geode Factory — Phase 2 (3 Unique Geodes)
Coordinate Convention (Blender Z-up -> glTF/Three.js Y-up):
  - All geodes are centered at (0, 0, 0) with closed basalt shell plates (Shell_0..Shell_5),
    glowing inner fissure shell (Vein), inner crystal cluster(s), and shards.
  - Semantic material names exported in glTF:
      * Mat_Rock       : dark volcanic basalt shell & RockShardA/B
      * Mat_Vein       : glowing fracture seam mesh (Vein)
      * Mat_Crystal    : brilliant faceted inner crystal & CrystalShardA/B
      * Mat_CrystalAlt : secondary contrasting crystal (used inside geode_swarm)
"""
import bpy
import bmesh
import math
import os
import random
import time
from mathutils import Vector, Matrix, Euler

BASE_DIR = "/home/luis/gyro-3d-lookdev/game_assets"
GLB_DIR = os.path.join(BASE_DIR, "glb")
PREVIEW_DIR = os.path.join(BASE_DIR, "previews")
for d in (GLB_DIR, PREVIEW_DIR):
    os.makedirs(d, exist_ok=True)


def set_smooth(obj, smooth=False):
    vals = [smooth] * len(obj.data.polygons)
    obj.data.polygons.foreach_set("use_smooth", vals)
    obj.data.update()


def make_rock_mat(name="Mat_Rock"):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.06, 0.055, 0.08, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.72
    bsdf.inputs["Metallic"].default_value = 0.08
    bsdf.inputs["Coat Weight"].default_value = 0.12
    bsdf.inputs["Coat Roughness"].default_value = 0.35
    return mat


def make_vein_mat(name="Mat_Vein", color=(1.0, 0.16, 0.42), strength=2.8):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.18
    bsdf.inputs["Emission Color"].default_value = (*color, 1.0)
    bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def make_crystal_mat(name="Mat_Crystal", color=(1.0, 0.16, 0.42), emission=None,
                     emission_strength=0.14, ior=1.74, transmission=0.90,
                     vol_density=3.4):
    if emission is None:
        emission = color
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    out = nt.nodes["Material Output"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.035
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Coat Weight"].default_value = 1.0
    bsdf.inputs["Coat Roughness"].default_value = 0.015
    bsdf.inputs["IOR"].default_value = ior
    bsdf.inputs["Transmission Weight"].default_value = transmission
    bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
    bsdf.inputs["Emission Strength"].default_value = emission_strength

    vol = nt.nodes.new("ShaderNodeVolumeAbsorption")
    vol.inputs["Color"].default_value = (*color, 1.0)
    vol.inputs["Density"].default_value = vol_density
    nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])
    return mat


def create_deformed_icosphere_bm(subdivisions, shape_fn, seed=1):
    """Build a closed triangulated rock base bmesh shaped by shape_fn(unit_vec, rng)."""
    rng = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    for v in bm.verts:
        u = v.co.normalized()
        v.co = shape_fn(u, rng)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def fracture_shell_and_vein(base_bm, mat_rock, mat_vein, seed=1, gap_shrink=0.046, thickness=0.14):
    """
    Partition base_bm into 6 thick pre-fractured basalt plates (Shell_0..Shell_5)
    around a slightly inset glowing Vein shell. All objects stay centered at (0,0,0).
    """
    rng = random.Random(seed)
    rot = Euler((rng.uniform(0, 6.28), rng.uniform(0, 6.28), rng.uniform(0, 6.28))).to_matrix()
    base_axes = [
        Vector((1, 0, 0)), Vector((-1, 0, 0)),
        Vector((0, 1, 0)), Vector((0, -1, 0)),
        Vector((0, 0, 1)), Vector((0, 0, -1)),
    ]
    seeds = []
    for ax in base_axes:
        jitter = Vector((rng.uniform(-0.22, 0.22), rng.uniform(-0.22, 0.22), rng.uniform(-0.22, 0.22)))
        seeds.append((rot @ (ax + jitter)).normalized())

    buckets = [[] for _ in range(6)]
    for f in base_bm.faces:
        c = f.calc_center_median()
        best_k = max(range(6), key=lambda k: c.dot(seeds[k]))
        buckets[best_k].append(f)

    shells = []
    for k in range(6):
        faces_k = buckets[k]
        if not faces_k:
            continue
        bm_p = bmesh.new()
        vert_map = {}
        for f in faces_k:
            new_verts = []
            for v in f.verts:
                nv = vert_map.get(v.index)
                if nv is None:
                    nv = bm_p.verts.new(v.co.copy())
                    vert_map[v.index] = nv
                new_verts.append(nv)
            try:
                bm_p.faces.new(new_verts)
            except ValueError:
                pass

        bm_p.verts.ensure_lookup_table()
        if len(bm_p.verts) > 0:
            centroid = sum((v.co for v in bm_p.verts), Vector()) / len(bm_p.verts)
            for v in bm_p.verts:
                v.co = v.co.lerp(centroid, gap_shrink)
        bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces)

        name = f"Shell_{k}"
        mesh = bpy.data.meshes.new(name)
        bm_p.to_mesh(mesh)
        bm_p.free()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(mat_rock)

        sol = obj.modifiers.new("PlateThick", 'SOLIDIFY')
        sol.thickness = thickness
        sol.offset = -1.0
        sol.use_rim = True
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier="PlateThick")
        set_smooth(obj, False)
        shells.append(obj)

    # Vein shell: slightly inset closed mesh that shines through every fracture seam
    bm_v = base_bm.copy()
    for v in bm_v.verts:
        v.co *= 0.942
    bmesh.ops.recalc_face_normals(bm_v, faces=bm_v.faces)
    vein_mesh = bpy.data.meshes.new("Vein")
    bm_v.to_mesh(vein_mesh)
    bm_v.free()
    vein = bpy.data.objects.new("Vein", vein_mesh)
    bpy.context.collection.objects.link(vein)
    vein.data.materials.append(mat_vein)
    set_smooth(vein, False)

    return shells, vein


def add_prism_to_bm(bm, direction, length, radius, base_offset=0.08, mat_index=0, sides=6):
    """Add a pointed faceted crystal prism oriented along direction."""
    d = direction.normalized()
    q = d.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    center_base = d * base_offset
    ring_bot = []
    ring_mid = []
    tip_h = length
    mid_h = length * 0.70

    for i in range(sides):
        a = (i / sides) * 2.0 * math.pi
        px = radius * math.cos(a)
        py = radius * math.sin(a)
        v_bot = bm.verts.new(center_base + (q @ Vector((px, py, 0.0))))
        v_mid = bm.verts.new(center_base + (q @ Vector((px * 0.88, py * 0.88, mid_h))))
        ring_bot.append(v_bot)
        ring_mid.append(v_mid)

    v_tip = bm.verts.new(center_base + (q @ Vector((0.0, 0.0, tip_h))))
    v_cap = bm.verts.new(center_base)

    for i in range(sides):
        ni = (i + 1) % sides
        f1 = bm.faces.new((ring_bot[i], ring_bot[ni], ring_mid[ni], ring_mid[i]))
        f2 = bm.faces.new((ring_mid[i], ring_mid[ni], v_tip))
        f3 = bm.faces.new((v_cap, ring_bot[ni], ring_bot[i]))
        f1.material_index = mat_index
        f2.material_index = mat_index
        f3.material_index = mat_index


def finalize_bm_object(name, bm, materials):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    for m in materials:
        obj.data.materials.append(m)
    set_smooth(obj, False)
    return obj


def build_geode_shards(prefix, mat_rock, mat_crystal, seed_base=1):
    shards = []
    # 2 irregular rock shards
    for idx, sname in enumerate(("RockShardA", "RockShardB")):
        rng = random.Random(seed_base + idx * 31)
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.21)
        sx, sy, sz = rng.uniform(0.8, 1.3), rng.uniform(0.45, 0.75), rng.uniform(0.9, 1.4)
        for v in bm.verts:
            v.co.x *= sx * rng.uniform(0.7, 1.25)
            v.co.y *= sy * rng.uniform(0.7, 1.25)
            v.co.z *= sz * rng.uniform(0.7, 1.25)
        shards.append(finalize_bm_object(sname, bm, [mat_rock]))

    # 2 sharp crystal shards
    for idx, sname in enumerate(("CrystalShardA", "CrystalShardB")):
        rng = random.Random(seed_base + 100 + idx * 19)
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.22)
        sx, sy, sz = rng.uniform(0.45, 0.85), rng.uniform(0.35, 0.65), rng.uniform(1.3, 2.0)
        for v in bm.verts:
            v.co.x *= sx * rng.uniform(0.8, 1.2)
            v.co.y *= sy * rng.uniform(0.8, 1.2)
            v.co.z *= sz * rng.uniform(0.85, 1.25)
        shards.append(finalize_bm_object(sname, bm, [mat_crystal]))
    return shards


def export_asset_glb(objects, glb_name):
    path = os.path.join(GLB_DIR, glb_name)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_draco_mesh_compression_enable=False,
    )
    size_kb = os.path.getsize(path) / 1024.0
    print(f"  Exported {glb_name} ({size_kb:.1f} KB)")
    return size_kb


# ==============================================================================
# 1) GEODE FRENZY — Ribbed Mineral Egg + 3 Swappable Crystal Core Shapes
# ==============================================================================

def build_geode_frenzy():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_rock = make_rock_mat("Mat_Rock")
    mat_vein = make_vein_mat("Mat_Vein", (1.0, 0.16, 0.42), strength=2.8)
    mat_cry = make_crystal_mat("Mat_Crystal", (1.0, 0.16, 0.42), emission_strength=0.14)

    def egg_shape(u, rng):
        theta = math.atan2(u.y, u.x)
        horiz = math.hypot(u.x, u.y)
        # 7 bold mineral ribs + subtle faceted rock crag
        ribs = 1.0 + 0.065 * math.cos(7.0 * theta) * (horiz ** 1.3)
        crag = rng.uniform(0.95, 1.05)
        return Vector((u.x * 0.90 * ribs * crag, u.y * 0.86 * ribs * crag, u.z * 1.12 * crag))

    base_bm = create_deformed_icosphere_bm(2, egg_shape, seed=77)
    shells, vein = fracture_shell_and_vein(base_bm, mat_rock, mat_vein, seed=101, gap_shrink=0.048, thickness=0.14)
    base_bm.free()

    # Core 0: Core_Spires (12 bold hexagonal quartz spires)
    bm_sp = bmesh.new()
    bmesh.ops.create_icosphere(bm_sp, subdivisions=1, radius=0.30)
    rng0 = random.Random(301)
    dirs_sp = [
        Vector((0, 0, 1)), Vector((0, 0, -1)),
        Vector((0.8, 0.2, 0.5)), Vector((-0.8, -0.2, 0.5)),
        Vector((0.2, 0.85, 0.45)), Vector((-0.2, -0.85, 0.45)),
        Vector((0.85, -0.35, -0.3)), Vector((-0.85, 0.35, -0.3)),
        Vector((0.35, 0.75, -0.45)), Vector((-0.35, -0.75, -0.45)),
        Vector((0.55, -0.55, 0.55)), Vector((-0.55, 0.55, -0.55)),
    ]
    for d in dirs_sp:
        add_prism_to_bm(bm_sp, d, length=rng0.uniform(0.46, 0.64),
                        radius=rng0.uniform(0.11, 0.16), base_offset=0.14, sides=6)
    core_spires = finalize_bm_object("Core_Spires", bm_sp, [mat_cry])

    # Core 1: Core_Starburst (18 sharp slender needle prisms)
    bm_st = bmesh.new()
    bmesh.ops.create_icosphere(bm_st, subdivisions=1, radius=0.24)
    rng1 = random.Random(402)
    golden_angle = math.pi * (3.0 - math.sqrt(5.0))
    n_needles = 18
    for i in range(n_needles):
        y = 1.0 - (i / float(n_needles - 1)) * 2.0
        r_xy = math.sqrt(max(0.0, 1.0 - y * y))
        th = golden_angle * i
        d = Vector((math.cos(th) * r_xy, math.sin(th) * r_xy, y * 1.15)).normalized()
        add_prism_to_bm(bm_st, d, length=rng1.uniform(0.52, 0.70),
                        radius=rng1.uniform(0.065, 0.095), base_offset=0.10, sides=5)
    core_starburst = finalize_bm_object("Core_Starburst", bm_st, [mat_cry])

    # Core 2: Core_Cathedral (7 broad asymmetric cathedral blades + 6 side prisms)
    bm_ca = bmesh.new()
    bmesh.ops.create_icosphere(bm_ca, subdivisions=1, radius=0.28)
    rng2 = random.Random(503)
    cathedral_dirs = [
        (Vector((0.08, 0.05, 1.0)), 0.68, 0.22),
        (Vector((-0.52, 0.35, 0.72)), 0.58, 0.18),
        (Vector((0.58, -0.25, 0.68)), 0.56, 0.18),
        (Vector((-0.25, -0.68, 0.45)), 0.52, 0.17),
        (Vector((0.35, 0.65, -0.52)), 0.54, 0.17),
        (Vector((-0.65, -0.20, -0.62)), 0.55, 0.18),
        (Vector((0.15, -0.25, -0.92)), 0.62, 0.20),
    ]
    for d, ln, rd in cathedral_dirs:
        add_prism_to_bm(bm_ca, d, length=ln, radius=rd, base_offset=0.10, sides=4)
    for k in range(6):
        ang = k * math.pi / 3.0 + 0.3
        d = Vector((math.cos(ang), math.sin(ang), rng2.uniform(-0.35, 0.35))).normalized()
        add_prism_to_bm(bm_ca, d, length=0.44, radius=0.10, base_offset=0.16, sides=6)
    core_cathedral = finalize_bm_object("Core_Cathedral", bm_ca, [mat_cry])

    shards = build_geode_shards("Frenzy", mat_rock, mat_cry, seed_base=11)
    export_asset_glb(shells + [vein, core_spires, core_starburst, core_cathedral] + shards, "geode_frenzy.glb")


# ==============================================================================
# 2) GEODE SWARM — Tri-Lobed Mineral Pod + Multi-Gem Nest Cluster
# ==============================================================================

def build_geode_swarm():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_rock = make_rock_mat("Mat_Rock")
    mat_vein = make_vein_mat("Mat_Vein", (0.18, 0.88, 0.62), strength=2.6)
    mat_cry = make_crystal_mat("Mat_Crystal", (0.14, 0.85, 0.56), emission_strength=0.14)
    mat_alt = make_crystal_mat("Mat_CrystalAlt", (0.98, 0.78, 0.08), emission_strength=0.16)

    def pod_shape(u, rng):
        theta = math.atan2(u.y, u.x)
        horiz = math.hypot(u.x, u.y)
        # Wide tri-lobed horizontal pod silhouette
        lobes = 1.0 + 0.16 * math.cos(3.0 * theta) * (horiz ** 1.5)
        crag = rng.uniform(0.95, 1.05)
        return Vector((u.x * 1.16 * lobes * crag, u.y * 0.92 * lobes * crag, u.z * 0.82 * crag))

    base_bm = create_deformed_icosphere_bm(2, pod_shape, seed=88)
    shells, vein = fracture_shell_and_vein(base_bm, mat_rock, mat_vein, seed=202, gap_shrink=0.048, thickness=0.14)
    base_bm.free()

    # InnerCrystals: lush druse cluster of 16 crisp faceted emerald & solar-gold crystal spires
    bm_in = bmesh.new()
    rng = random.Random(604)
    golden_angle = math.pi * (3.0 - math.sqrt(5.0))
    n_gems = 16
    for i in range(n_gems):
        y = 1.0 - (i / float(n_gems - 1)) * 2.0
        r_xy = math.sqrt(max(0.0, 1.0 - y * y))
        th = golden_angle * i
        d = Vector((math.cos(th) * r_xy * 1.28, math.sin(th) * r_xy, y * 0.82)).normalized()
        mat_idx = 0 if i % 2 == 0 else 1
        add_prism_to_bm(bm_in, d, length=rng.uniform(0.42, 0.64),
                        radius=rng.uniform(0.08, 0.125), base_offset=0.12, mat_index=mat_idx, sides=6)

    # Central jewel hub
    ret = bmesh.ops.create_icosphere(bm_in, subdivisions=1, radius=0.22)
    for v in ret["verts"]:
        v.co.x *= 1.15
        v.co.z *= 0.85
    inner = finalize_bm_object("InnerCrystals", bm_in, [mat_cry, mat_alt])

    shards = build_geode_shards("Swarm", mat_rock, mat_cry, seed_base=22)
    export_asset_glb(shells + [vein, inner] + shards, "geode_swarm.glb")


# ==============================================================================
# 3) GEODE RELIC — Sharp Biconic Octahedral Monolith + Arcane Core
# ==============================================================================

def build_geode_relic():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_rock = make_rock_mat("Mat_Rock")
    mat_vein = make_vein_mat("Mat_Vein", (0.22, 0.74, 0.98), strength=2.9)
    mat_cry = make_crystal_mat("Mat_Crystal", (0.14, 0.68, 1.0), emission_strength=0.16)

    # Sharp symmetric 8-sided biconic diamond monolith (with intermediate rings for crisp 6-plate fracture)
    bm_base = bmesh.new()
    segs = 16
    rings_def = [
        (0.75, 0.42),
        (0.38, 0.72),
        (0.00, 0.96),
        (-0.38, 0.72),
        (-0.75, 0.42),
    ]
    rng_r = random.Random(99)
    rings = []
    for z_val, r_base in rings_def:
        ring = []
        for i in range(segs):
            a = (i / segs) * 2.0 * math.pi
            oct_mod = 1.0 + 0.08 * math.cos(8.0 * a)
            crag = rng_r.uniform(0.97, 1.03)
            r = r_base * oct_mod * crag
            ring.append(bm_base.verts.new((r * math.cos(a), r * math.sin(a), z_val * crag)))
        rings.append(ring)

    v_top = bm_base.verts.new((0.0, 0.0, 1.28))
    v_bot = bm_base.verts.new((0.0, 0.0, -1.28))
    for i in range(segs):
        ni = (i + 1) % segs
        bm_base.faces.new((v_top, rings[0][i], rings[0][ni]))
        bm_base.faces.new((v_bot, rings[-1][ni], rings[-1][i]))
    for ir in range(len(rings) - 1):
        for i in range(segs):
            ni = (i + 1) % segs
            bm_base.faces.new((rings[ir][i], rings[ir + 1][i], rings[ir + 1][ni], rings[ir][ni]))
    bmesh.ops.triangulate(bm_base, faces=bm_base.faces[:])
    bmesh.ops.recalc_face_normals(bm_base, faces=bm_base.faces)

    shells, vein = fracture_shell_and_vein(bm_base, mat_rock, mat_vein, seed=303, gap_shrink=0.050, thickness=0.14)
    bm_base.free()

    # InnerCrystals: slender double-terminated arcane crystal + 6 sharp orbiting rune splinters
    bm_in = bmesh.new()
    add_prism_to_bm(bm_in, Vector((0, 0, 1)), length=0.84, radius=0.17, base_offset=0.0, sides=6)
    add_prism_to_bm(bm_in, Vector((0, 0, -1)), length=0.84, radius=0.17, base_offset=0.0, sides=6)
    for k in range(6):
        ang = (k / 6.0) * 2.0 * math.pi
        tilt_z = 0.55 if k % 2 == 0 else -0.55
        d = Vector((math.cos(ang), math.sin(ang), tilt_z)).normalized()
        add_prism_to_bm(bm_in, d, length=0.40, radius=0.07, base_offset=0.20, sides=4)
    inner = finalize_bm_object("InnerCrystals", bm_in, [mat_cry])

    shards = build_geode_shards("Relic", mat_rock, mat_cry, seed_base=33)
    export_asset_glb(shells + [vein, inner] + shards, "geode_relic.glb")


# ==============================================================================
# CYCLES STUDIO PREVIEW (CLOSED + CRACKED OPEN + ALL 3 FRENZY CORES)
# ==============================================================================

def render_geodes_preview(out_png="preview_3_geodes.png"):
    print("\n=== RENDERING 3 CLOSED & CRACKED GEODES PREVIEW ===")
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 44
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.025
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 8
    scene.cycles.transmission_bounces = 8
    scene.render.resolution_x = 1800
    scene.render.resolution_y = 1000
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        pass
    scene.view_settings.exposure = -0.10

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    mix_cam = nt.nodes.new("ShaderNodeMixShader")
    lp = nt.nodes.new("ShaderNodeLightPath")
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_cam.inputs["Color"].default_value = (0.008, 0.007, 0.014, 1.0)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.inputs["Scale"].default_value = 2.0
    nt.links.new(tc.outputs["Generated"], wave.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.03, 0.035, 0.05, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (1.0, 0.98, 0.96, 1.0)
    nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
    bg_refl = nt.nodes.new("ShaderNodeBackground")
    bg_refl.inputs["Strength"].default_value = 3.8
    nt.links.new(ramp.outputs["Color"], bg_refl.inputs["Color"])
    nt.links.new(lp.outputs["Is Camera Ray"], mix_cam.inputs["Fac"])
    nt.links.new(bg_refl.outputs["Background"], mix_cam.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix_cam.inputs[2])
    nt.links.new(mix_cam.outputs["Shader"], out.inputs["Surface"])

    def spawn_geode_instance(glb_name, loc, rot, mode="closed", core_name=None, explode_dist=0.55,
                             override_color=None):
        glb_path = os.path.join(GLB_DIR, glb_name)
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=glb_path)
        imported = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
        root = bpy.data.objects.new(f"Inst_{glb_name}_{mode}_{core_name or ''}", None)
        bpy.context.collection.objects.link(root)
        root.location = loc
        root.rotation_euler = rot

        for obj in imported:
            obj.parent = root
            n = obj.name
            if "Shard" in n:
                obj.hide_render = True
                continue

            if override_color is not None and not n.startswith("Shell_"):
                for m in obj.data.materials:
                    if m and m.use_nodes:
                        bsdf = m.node_tree.nodes.get("Principled BSDF")
                        if bsdf:
                            bsdf.inputs["Base Color"].default_value = (*override_color, 1.0)
                            bsdf.inputs["Emission Color"].default_value = (*override_color, 1.0)

            if mode == "closed":
                if n.startswith("Core_") and not n.startswith("Core_Spires"):
                    obj.hide_render = True
            elif mode == "core_only":
                if not n.startswith(core_name):
                    obj.hide_render = True
            elif mode == "cracked":
                if n.startswith("Core_") and core_name and not n.startswith(core_name):
                    obj.hide_render = True
                elif n.startswith("Vein"):
                    obj.hide_render = True
                elif n.startswith("Shell_"):
                    # Push each plate outward along its vertex centroid direction
                    verts = obj.data.vertices
                    if len(verts) > 0:
                        c = sum((v.co for v in verts), Vector()) / len(verts)
                        if c.length > 1e-4:
                            obj.location = c.normalized() * explode_dist

    # Top Row: 3 CLOSED Geodes side-by-side
    spawn_geode_instance("geode_frenzy.glb", (-3.4, 0.0, 1.45), (0.18, -0.22, 0.35), mode="closed")
    spawn_geode_instance("geode_swarm.glb", (0.0, 0.0, 1.45), (0.24, 0.15, -0.25), mode="closed")
    spawn_geode_instance("geode_relic.glb", (3.4, 0.0, 1.45), (0.20, 0.25, 0.40), mode="closed")

    # Bottom Row: Cracked open + the 3 swappable Frenzy crystal cores
    spawn_geode_instance("geode_frenzy.glb", (-4.8, 0.0, -1.55), (0.18, -0.22, 0.35),
                         mode="core_only", core_name="Core_Spires")
    spawn_geode_instance("geode_frenzy.glb", (-2.4, 0.0, -1.55), (0.25, 0.35, -0.2),
                         mode="core_only", core_name="Core_Starburst", override_color=(0.72, 0.38, 1.0))
    spawn_geode_instance("geode_frenzy.glb", (0.0, 0.0, -1.55), (0.15, -0.30, 0.45),
                         mode="core_only", core_name="Core_Cathedral", override_color=(0.22, 0.74, 0.98))
    spawn_geode_instance("geode_swarm.glb", (2.5, 0.0, -1.55), (0.24, 0.15, -0.25),
                         mode="cracked", explode_dist=0.58)
    spawn_geode_instance("geode_relic.glb", (5.0, 0.0, -1.55), (0.20, 0.25, 0.40),
                         mode="cracked", explode_dist=0.58)

    def add_l(name, loc, tgt, energy, sx, sy, col=(1, 1, 1)):
        ld = bpy.data.lights.new(name, type='AREA')
        ld.energy = energy
        ld.shape = 'RECTANGLE'
        ld.size = sx
        ld.size_y = sy
        ld.color = col
        lo = bpy.data.objects.new(name, ld)
        bpy.context.collection.objects.link(lo)
        lo.location = Vector(loc)
        lo.rotation_euler = (Vector(tgt) - lo.location).to_track_quat('-Z', 'Y').to_euler()

    add_l("KeyStar", (-3.5, -7.0, 5.5), (0, 0, 0), 950, 14.0, 3.5, (0.88, 0.93, 1.0))
    add_l("BackRim", (0.0, 6.2, 4.0), (0, 0, 0), 1200, 15.0, 3.5, (0.85, 0.94, 1.0))
    add_l("GeodeFill", (0.0, -5.5, -5.0), (0, 0, 0), 480, 13.0, 3.0, (0.50, 0.36, 1.0))

    cd = bpy.data.cameras.new("Cam")
    cd.lens = 38.0
    cam = bpy.data.objects.new("Cam", cd)
    bpy.context.collection.objects.link(cam)
    cam.location = Vector((0.0, -14.8, 0.2))
    cam.rotation_euler = (Vector((0.0, 0.0, -0.05)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam

    out_path = os.path.join(PREVIEW_DIR, out_png)
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    print(f"Rendered preview {out_path} in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    print("=== BUILDING 3 CLOSED 3D GEODES (PHASE 2) ===")
    build_geode_frenzy()
    build_geode_swarm()
    build_geode_relic()
    render_geodes_preview()
    print("\nALL 3 GEODES & PREVIEW COMPLETE!")
