"""
Blender 4.2 Headless 3D Crystal Fruit Factory — Phase 1 (8 New Playable Fruits)
Coordinate Convention (Blender Z-up -> glTF/Three.js Y-up):
  - All fruits stand upright along Blender +Z (exports as Three.js +Y UP).
  - Semantic material names exported in glTF for data-driven Three.js enhancement:
      * Mat_Outer  : main faceted crystal body (Whole + ShardA)
      * Mat_Core   : interior crystal shards (ShardB + ShardC)
      * Mat_Accent : calyx, leaves, pineapple crown, dragonfruit scales, stems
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


def make_crystal_mat(name, color, emission, emission_strength=0.15,
                     ior=1.68, transmission=0.90, roughness=0.04,
                     vol_color=None, vol_density=2.6):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    out = nt.nodes["Material Output"]

    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Coat Weight"].default_value = 1.0
    bsdf.inputs["Coat Roughness"].default_value = 0.015
    bsdf.inputs["IOR"].default_value = ior
    bsdf.inputs["Transmission Weight"].default_value = transmission
    bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
    bsdf.inputs["Emission Strength"].default_value = emission_strength

    if vol_color is not None:
        vol = nt.nodes.new("ShaderNodeVolumeAbsorption")
        vol.inputs["Color"].default_value = (*vol_color, 1.0)
        vol.inputs["Density"].default_value = vol_density
        nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])

    return mat


def add_gem_bevel(obj, width=0.007):
    bev = obj.modifiers.new("GemBevel", 'BEVEL')
    bev.width = width
    bev.segments = 1
    bev.use_clamp_overlap = True
    return bev


def join_objects(parent, children):
    if not children:
        return parent
    bpy.ops.object.select_all(action='DESELECT')
    for ch in children:
        bpy.context.view_layer.objects.active = ch
        for m in list(ch.modifiers):
            bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.select_all(action='DESELECT')
    parent.select_set(True)
    for ch in children:
        ch.select_set(True)
    bpy.context.view_layer.objects.active = parent
    bpy.ops.object.join()
    parent.select_set(False)
    return parent


def build_crystal_shards(prefix, outer_mat, core_mat, seed_base=1):
    shards = []
    for idx, (sname, mat) in enumerate([("ShardA", outer_mat), ("ShardB", core_mat), ("ShardC", core_mat)]):
        rng = random.Random(seed_base + idx * 17)
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.22)
        sx = rng.uniform(0.55, 1.45)
        sy = rng.uniform(0.32, 0.65)
        sz = rng.uniform(1.15, 1.95)
        for v in bm.verts:
            v.co.x = v.co.x * sx * rng.uniform(0.75, 1.25)
            v.co.y = v.co.y * sy * rng.uniform(0.70, 1.20)
            v.co.z = v.co.z * sz * rng.uniform(0.75, 1.30)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(f"{prefix}_{sname}")
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(sname, mesh)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(mat)
        set_smooth(obj, False)
        shards.append(obj)
    return shards


def build_parametric_lathe(name, segs_u, segs_v, profile_fn, mat):
    """
    profile_fn(v_t, theta) -> (r_x, r_y, z) where v_t in [0, 1] (0=top pole, 1=bottom pole).
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rings = []
    for iv in range(segs_v + 1):
        v_t = iv / segs_v
        ring = []
        for iu in range(segs_u + 1):
            u_t = iu / segs_u
            theta = u_t * 2.0 * math.pi
            x, y, z = profile_fn(v_t, theta)
            ring.append((bm.verts.new((x, y, z)), u_t, 1.0 - v_t))
        rings.append(ring)

    for iv in range(segs_v):
        for iu in range(segs_u):
            v00, u00, w00 = rings[iv][iu]
            v01, u01, w01 = rings[iv][iu + 1]
            v11, u11, w11 = rings[iv + 1][iu + 1]
            v10, u10, w10 = rings[iv + 1][iu]
            if iv == 0:
                try:
                    f = bm.faces.new((v00, v10, v11))
                    f.loops[0][uv_layer].uv = (0.5 * (u00 + u01), w00)
                    f.loops[1][uv_layer].uv = (u10, w10)
                    f.loops[2][uv_layer].uv = (u11, w11)
                except ValueError:
                    pass
            elif iv == segs_v - 1:
                try:
                    f = bm.faces.new((v00, v10, v01))
                    f.loops[0][uv_layer].uv = (u00, w00)
                    f.loops[1][uv_layer].uv = (0.5 * (u10 + u11), w10)
                    f.loops[2][uv_layer].uv = (u01, w01)
                except ValueError:
                    pass
            else:
                try:
                    f = bm.faces.new((v00, v10, v11, v01))
                    f.loops[0][uv_layer].uv = (u00, w00)
                    f.loops[1][uv_layer].uv = (u10, w10)
                    f.loops[2][uv_layer].uv = (u11, w11)
                    f.loops[3][uv_layer].uv = (u01, w01)
                except ValueError:
                    pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    set_smooth(obj, False)
    return obj


def add_faceted_stem_and_leaf(parent, mat, base_z, stem_h=0.26, stem_tilt=0.22,
                              leaf_len=0.48, leaf_w=0.18, leaf_tilt=0.45):
    children = []
    # Stem
    bm_s = bmesh.new()
    bmesh.ops.create_cone(bm_s, cap_ends=True, cap_tris=False, segments=5,
                          radius1=0.055, radius2=0.036, depth=stem_h)
    bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
    m_s = bpy.data.meshes.new(parent.name + "_Stem")
    bm_s.to_mesh(m_s)
    bm_s.free()
    stem = bpy.data.objects.new(parent.name + "_Stem", m_s)
    bpy.context.collection.objects.link(stem)
    stem.location = (0.04, 0.0, base_z + stem_h * 0.42)
    stem.rotation_euler = (0.0, stem_tilt, 0.0)
    stem.data.materials.append(mat)
    set_smooth(stem, False)
    children.append(stem)

    # Faceted crystal leaf
    if leaf_len > 0:
        bm_l = bmesh.new()
        v_base = bm_l.verts.new((0.0, 0.0, 0.0))
        v_l = bm_l.verts.new((leaf_len * 0.45, -leaf_w, 0.08))
        v_r = bm_l.verts.new((leaf_len * 0.45, leaf_w, 0.08))
        v_mid_top = bm_l.verts.new((leaf_len * 0.48, 0.0, 0.13))
        v_mid_bot = bm_l.verts.new((leaf_len * 0.48, 0.0, -0.02))
        v_tip = bm_l.verts.new((leaf_len, 0.0, 0.03))
        for tri in [
            (v_base, v_l, v_mid_top), (v_base, v_mid_top, v_r),
            (v_l, v_tip, v_mid_top), (v_mid_top, v_tip, v_r),
            (v_base, v_mid_bot, v_l), (v_base, v_r, v_mid_bot),
            (v_l, v_mid_bot, v_tip), (v_mid_bot, v_r, v_tip),
        ]:
            bm_l.faces.new(tri)
        bmesh.ops.recalc_face_normals(bm_l, faces=bm_l.faces)
        m_l = bpy.data.meshes.new(parent.name + "_Leaf")
        bm_l.to_mesh(m_l)
        bm_l.free()
        leaf = bpy.data.objects.new(parent.name + "_Leaf", m_l)
        bpy.context.collection.objects.link(leaf)
        leaf.location = (0.06, 0.0, base_z + stem_h * 0.35)
        leaf.rotation_euler = (0.12, -leaf_tilt, 0.25)
        leaf.data.materials.append(mat)
        set_smooth(leaf, False)
        children.append(leaf)
    return children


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
# 8 NEW CRYSTAL FRUITS
# ==============================================================================

def build_strawberry():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_outer = make_crystal_mat("Mat_Outer", (0.96, 0.08, 0.24), (0.95, 0.06, 0.20), 0.16,
                                 ior=1.74, vol_color=(0.92, 0.05, 0.18), vol_density=3.0)
    mat_core = make_crystal_mat("Mat_Core", (1.0, 0.42, 0.60), (1.0, 0.36, 0.56), 0.22, ior=1.68)
    mat_accent = make_crystal_mat("Mat_Accent", (0.08, 0.85, 0.38), (0.05, 0.65, 0.28), 0.14, ior=1.60)

    def profile(v_t, theta):
        # Heart-conical berry: wide rounded shoulders near top, crisp tapered tip at bottom
        phi = v_t * math.pi
        z = 0.82 * math.cos(phi) - 0.12
        if v_t <= 0.35:
            s = v_t / 0.35
            r = 0.84 * math.sin(s * math.pi * 0.5) ** 0.72
        else:
            s = (v_t - 0.35) / 0.65
            r = 0.84 * (1.0 - s) ** 0.78
        facet = 1.0 + 0.035 * math.cos(5.0 * theta)
        return r * facet * math.cos(theta), r * facet * math.sin(theta) * 0.94, z

    whole = build_parametric_lathe("Whole", 12, 8, profile, mat_outer)
    add_gem_bevel(whole, 0.006)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.modifier_apply(modifier="GemBevel")

    # 5-pointed star calyx crown + tiny stem
    children = []
    for k in range(5):
        ang = (k / 5.0) * 2.0 * math.pi
        bm_p = bmesh.new()
        v0 = bm_p.verts.new((0.0, 0.0, 0.72))
        v1 = bm_p.verts.new((0.26, -0.11, 0.77))
        v2 = bm_p.verts.new((0.26, 0.11, 0.77))
        v3 = bm_p.verts.new((0.25, 0.0, 0.83))
        v4 = bm_p.verts.new((0.58, 0.0, 0.64))
        for tri in [(v0, v1, v3), (v0, v3, v2), (v1, v4, v3), (v3, v4, v2), (v0, v2, v4), (v0, v4, v1)]:
            bm_p.faces.new(tri)
        bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces)
        m_p = bpy.data.meshes.new(f"Calyx_{k}")
        bm_p.to_mesh(m_p)
        bm_p.free()
        petal = bpy.data.objects.new(f"Calyx_{k}", m_p)
        bpy.context.collection.objects.link(petal)
        petal.rotation_euler = (0.0, 0.0, ang)
        petal.data.materials.append(mat_accent)
        set_smooth(petal, False)
        children.append(petal)

    children += add_faceted_stem_and_leaf(whole, mat_accent, base_z=0.72, stem_h=0.22, stem_tilt=0.14, leaf_len=0.0)
    join_objects(whole, children)
    shards = build_crystal_shards("CryStrawberry", mat_outer, mat_core, seed_base=505)
    export_asset_glb([whole] + shards, "crystal_strawberry.glb")


def build_pineapple():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_outer = make_crystal_mat("Mat_Outer", (0.94, 0.68, 0.04), (0.90, 0.56, 0.02), 0.16,
                                 ior=1.66, vol_color=(0.94, 0.62, 0.04), vol_density=2.6)
    mat_core = make_crystal_mat("Mat_Core", (1.0, 0.92, 0.35), (1.0, 0.88, 0.25), 0.22, ior=1.64)
    mat_accent = make_crystal_mat("Mat_Accent", (0.05, 0.82, 0.56), (0.04, 0.68, 0.45), 0.16, ior=1.62)

    def profile(v_t, theta):
        # Barrel-shaped pineapple body shifted downward so crown balances around Z=0
        phi = v_t * math.pi
        z = -0.26 + 0.84 * math.cos(phi)
        s = math.sin(phi) ** 0.72
        # Alternating diamond-like facets along theta & v_t
        diamond = 1.0 + 0.055 * math.cos(10.0 * theta + v_t * 6.0 * math.pi)
        r = 0.68 * s * diamond
        return r * math.cos(theta), r * math.sin(theta), z

    whole = build_parametric_lathe("Whole", 12, 8, profile, mat_outer)
    add_gem_bevel(whole, 0.006)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.modifier_apply(modifier="GemBevel")

    # Two-tier radiating crystal leaf crown (10 sharp blades)
    children = []
    tiers = [
        (6, 0.52, 0.55, 0.58, 0.15, 0.0),
        (5, 0.60, 0.66, 0.24, 0.13, 0.55),
    ]
    for n_blades, base_z, bl_len, tilt, w, phase in tiers:
        for k in range(n_blades):
            ang = (k / n_blades) * 2.0 * math.pi + phase
            bm_b = bmesh.new()
            v0 = bm_b.verts.new((0.0, 0.0, 0.0))
            v1 = bm_b.verts.new((0.12, -w, bl_len * 0.28))
            v2 = bm_b.verts.new((0.12, w, bl_len * 0.28))
            v3 = bm_b.verts.new((0.02, 0.0, bl_len * 0.34))
            v4 = bm_b.verts.new((0.26 * tilt, 0.0, bl_len))
            for tri in [(v0, v1, v3), (v0, v3, v2), (v1, v4, v3), (v3, v4, v2), (v0, v2, v4), (v0, v4, v1)]:
                bm_b.faces.new(tri)
            bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
            m_b = bpy.data.meshes.new(f"CrownBlade_{n_blades}_{k}")
            bm_b.to_mesh(m_b)
            bm_b.free()
            blade = bpy.data.objects.new(f"CrownBlade_{n_blades}_{k}", m_b)
            bpy.context.collection.objects.link(blade)
            blade.location = (math.cos(ang) * 0.14, math.sin(ang) * 0.14, base_z)
            blade.rotation_euler = (0.0, tilt, ang)
            blade.data.materials.append(mat_accent)
            set_smooth(blade, False)
            children.append(blade)

    join_objects(whole, children)
    shards = build_crystal_shards("CryPineapple", mat_outer, mat_core, seed_base=606)
    export_asset_glb([whole] + shards, "crystal_pineapple.glb")


def build_grapes():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_outer = make_crystal_mat("Mat_Outer", (0.58, 0.14, 0.94), (0.52, 0.10, 0.88), 0.16,
                                 ior=1.70, vol_color=(0.56, 0.12, 0.90), vol_density=2.8)
    mat_core = make_crystal_mat("Mat_Core", (0.86, 0.64, 1.0), (0.82, 0.56, 1.0), 0.22, ior=1.65)
    mat_accent = make_crystal_mat("Mat_Accent", (0.12, 0.86, 0.44), (0.08, 0.64, 0.30), 0.14, ior=1.60)

    # 11 overlapping faceted icosphere berries arranged in a bold inverted pyramid cluster
    berry_coords = [
        # Top shoulder (4 berries)
        (0.36, 0.20, 0.38, 0.33), (-0.36, 0.20, 0.38, 0.33),
        (0.18, -0.34, 0.36, 0.32), (-0.22, -0.32, 0.36, 0.32),
        # Upper-mid ring (3 berries)
        (0.0, 0.34, 0.04, 0.32), (0.34, -0.12, 0.00, 0.32), (-0.34, -0.10, 0.00, 0.32),
        # Lower-mid (3 berries)
        (0.18, 0.14, -0.36, 0.30), (-0.18, 0.14, -0.36, 0.30), (0.0, -0.22, -0.38, 0.30),
        # Bottom tip (1 berry)
        (0.0, 0.0, -0.76, 0.31),
    ]

    berries = []
    for idx, (bx, by, bz, br) in enumerate(berry_coords):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=br)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(f"Berry_{idx}")
        bm.to_mesh(mesh)
        bm.free()
        b_obj = bpy.data.objects.new("Whole" if idx == 0 else f"Berry_{idx}", mesh)
        bpy.context.collection.objects.link(b_obj)
        b_obj.location = (bx, by, bz)
        b_obj.rotation_euler = (idx * 0.4, idx * 0.7, idx * 0.9)
        b_obj.data.materials.append(mat_outer)
        set_smooth(b_obj, False)
        berries.append(b_obj)

    whole = berries[0]
    children = berries[1:]
    children += add_faceted_stem_and_leaf(whole, mat_accent, base_z=0.58, stem_h=0.34,
                                          stem_tilt=0.18, leaf_len=0.54, leaf_w=0.22, leaf_tilt=0.40)
    # Force pivot at origin by shifting all vertices after join? Instead place stem in world coords:
    # Note: children[0..9] are already in world coords, while stem/leaf are in world coords,
    # and whole is at berry_coords[0]. Apply transform on whole first so join keeps origin at (0,0,0)!
    bpy.ops.object.select_all(action='DESELECT')
    whole.select_set(True)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    join_objects(whole, children)

    shards = build_crystal_shards("CryGrapes", mat_outer, mat_core, seed_base=707)
    export_asset_glb([whole] + shards, "crystal_grapes.glb")


def build_kiwi():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_outer = make_crystal_mat("Mat_Outer", (0.48, 0.56, 0.16), (0.36, 0.46, 0.08), 0.14,
                                 ior=1.64, vol_color=(0.45, 0.52, 0.12), vol_density=2.5)
    mat_core = make_crystal_mat("Mat_Core", (0.50, 1.0, 0.16), (0.46, 1.0, 0.14), 0.24, ior=1.66)
    mat_accent = make_crystal_mat("Mat_Accent", (0.32, 0.22, 0.10), (0.20, 0.14, 0.06), 0.08, ior=1.55)

    def profile(v_t, theta):
        phi = v_t * math.pi
        z = 0.96 * math.cos(phi)
        r = 0.78 * math.sin(phi)
        facet = 1.0 + 0.025 * math.cos(8.0 * theta)
        return r * facet * math.cos(theta), r * facet * math.sin(theta) * 0.96, z

    whole = build_parametric_lathe("Whole", 12, 8, profile, mat_outer)
    add_gem_bevel(whole, 0.007)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.modifier_apply(modifier="GemBevel")

    # Small faceted woody kiwi nub on top
    bm_n = bmesh.new()
    bmesh.ops.create_cone(bm_n, cap_ends=True, cap_tris=False, segments=6, radius1=0.14, radius2=0.07, depth=0.12)
    bmesh.ops.recalc_face_normals(bm_n, faces=bm_n.faces)
    m_n = bpy.data.meshes.new("KiwiNub")
    bm_n.to_mesh(m_n)
    bm_n.free()
    nub = bpy.data.objects.new("KiwiNub", m_n)
    bpy.context.collection.objects.link(nub)
    nub.location = (0.0, 0.0, 0.95)
    nub.data.materials.append(mat_accent)
    set_smooth(nub, False)

    join_objects(whole, [nub])
    shards = build_crystal_shards("CryKiwi", mat_outer, mat_core, seed_base=808)
    export_asset_glb([whole] + shards, "crystal_kiwi.glb")


def build_pear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_outer = make_crystal_mat("Mat_Outer", (0.64, 0.92, 0.18), (0.52, 0.84, 0.10), 0.15,
                                 ior=1.64, vol_color=(0.60, 0.88, 0.14), vol_density=2.4)
    mat_core = make_crystal_mat("Mat_Core", (0.90, 1.0, 0.74), (0.85, 1.0, 0.65), 0.20, ior=1.62)
    mat_accent = make_crystal_mat("Mat_Accent", (0.14, 0.76, 0.34), (0.08, 0.56, 0.22), 0.14, ior=1.60)

    def profile(v_t, theta):
        # Classic bell/teardrop pear silhouette
        phi = v_t * math.pi
        z = 0.92 * math.cos(phi) - 0.06
        # Wide lower belly near v_t ~ 0.68, slender waist/neck near v_t ~ 0.25
        belly = 0.88 * math.sin(v_t * math.pi) ** 0.85
        pear_mod = 0.44 + 0.66 * (v_t ** 1.15)
        if v_t > 0.75:
            pear_mod *= (1.0 - 0.18 * ((v_t - 0.75) / 0.25))
        r = belly * pear_mod
        return r * math.cos(theta), r * math.sin(theta) * 0.96, z

    whole = build_parametric_lathe("Whole", 12, 10, profile, mat_outer)
    add_gem_bevel(whole, 0.006)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.modifier_apply(modifier="GemBevel")

    children = add_faceted_stem_and_leaf(whole, mat_accent, base_z=0.84, stem_h=0.28,
                                         stem_tilt=0.22, leaf_len=0.42, leaf_w=0.16, leaf_tilt=0.42)
    join_objects(whole, children)
    shards = build_crystal_shards("CryPear", mat_outer, mat_core, seed_base=909)
    export_asset_glb([whole] + shards, "crystal_pear.glb")


def build_dragonfruit():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_outer = make_crystal_mat("Mat_Outer", (0.94, 0.14, 0.58), (0.90, 0.08, 0.52), 0.16,
                                 ior=1.70, vol_color=(0.92, 0.10, 0.54), vol_density=2.8)
    mat_core = make_crystal_mat("Mat_Core", (0.96, 0.97, 1.0), (0.92, 0.95, 1.0), 0.22, ior=1.64)
    mat_accent = make_crystal_mat("Mat_Accent", (0.48, 0.98, 0.18), (0.40, 0.90, 0.12), 0.18, ior=1.62)

    def profile(v_t, theta):
        phi = v_t * math.pi
        z = 0.98 * math.cos(phi)
        r = 0.78 * math.sin(phi)
        return r * math.cos(theta), r * math.sin(theta), z

    whole = build_parametric_lathe("Whole", 12, 8, profile, mat_outer)
    add_gem_bevel(whole, 0.006)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.modifier_apply(modifier="GemBevel")

    # 10 iconic curving flame-like crystal bracts/scales in 2 spiral rings + top tuft
    children = []
    scale_rings = [
        (5, 0.35, 0.72, 0.0, 0.52, 0.48),
        (5, -0.22, 0.76, 0.62, 0.50, 0.58),
    ]
    for count, z_pos, rad, phase, sc_len, tilt in scale_rings:
        for k in range(count):
            ang = (k / count) * 2.0 * math.pi + phase
            bm_f = bmesh.new()
            v0 = bm_f.verts.new((0.0, -0.14, -0.08))
            v1 = bm_f.verts.new((0.0, 0.14, -0.08))
            v2 = bm_f.verts.new((-0.08, 0.0, 0.06))
            v3 = bm_f.verts.new((sc_len * 0.55, 0.0, sc_len))
            for tri in [(v0, v1, v3), (v0, v3, v2), (v2, v3, v1), (v0, v2, v1)]:
                bm_f.faces.new(tri)
            bmesh.ops.recalc_face_normals(bm_f, faces=bm_f.faces)
            m_f = bpy.data.meshes.new(f"DragonScale_{z_pos}_{k}")
            bm_f.to_mesh(m_f)
            bm_f.free()
            sc = bpy.data.objects.new(f"DragonScale_{z_pos}_{k}", m_f)
            bpy.context.collection.objects.link(sc)
            sc.location = (math.cos(ang) * rad, math.sin(ang) * rad, z_pos)
            sc.rotation_euler = (0.0, tilt, ang)
            sc.data.materials.append(mat_accent)
            set_smooth(sc, False)
            children.append(sc)

    join_objects(whole, children)
    shards = build_crystal_shards("CryDragonfruit", mat_outer, mat_core, seed_base=1010)
    export_asset_glb([whole] + shards, "crystal_dragonfruit.glb")


def build_plum():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_outer = make_crystal_mat("Mat_Outer", (0.18, 0.44, 0.98), (0.14, 0.36, 0.94), 0.16,
                                 ior=1.72, vol_color=(0.14, 0.38, 0.95), vol_density=2.8)
    mat_core = make_crystal_mat("Mat_Core", (0.56, 0.82, 1.0), (0.48, 0.78, 1.0), 0.22, ior=1.66)
    mat_accent = make_crystal_mat("Mat_Accent", (0.10, 0.84, 0.46), (0.06, 0.64, 0.32), 0.14, ior=1.60)

    def profile(v_t, theta):
        phi = v_t * math.pi
        z = 0.94 * math.cos(phi)
        # Signature plum crease along theta == 0
        dtheta = math.atan2(math.sin(theta), math.cos(theta))
        crease = 1.0 - 0.18 * math.exp(- (dtheta / 0.35) ** 2) * (math.sin(phi) ** 1.3)
        r = 0.88 * math.sin(phi) * crease
        return r * math.cos(theta), r * math.sin(theta) * 0.96, z

    whole = build_parametric_lathe("Whole", 14, 8, profile, mat_outer)
    add_gem_bevel(whole, 0.006)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.modifier_apply(modifier="GemBevel")

    children = add_faceted_stem_and_leaf(whole, mat_accent, base_z=0.86, stem_h=0.22,
                                         stem_tilt=0.16, leaf_len=0.40, leaf_w=0.17, leaf_tilt=0.38)
    join_objects(whole, children)
    shards = build_crystal_shards("CryPlum", mat_outer, mat_core, seed_base=1111)
    export_asset_glb([whole] + shards, "crystal_plum.glb")


def build_lemon():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat_outer = make_crystal_mat("Mat_Outer", (1.0, 0.90, 0.12), (0.96, 0.84, 0.08), 0.17,
                                 ior=1.65, vol_color=(0.98, 0.88, 0.10), vol_density=2.4)
    mat_core = make_crystal_mat("Mat_Core", (1.0, 0.98, 0.72), (1.0, 0.96, 0.62), 0.22, ior=1.63)

    def profile(v_t, theta):
        phi = v_t * math.pi
        cos_p = math.cos(phi)
        sin_p = math.sin(phi)
        # Classic pointed spindle lemon with pronounced nipple tips at both poles
        z = 0.98 * cos_p + 0.14 * (abs(cos_p) ** 5) * (1.0 if cos_p >= 0 else -1.0)
        r = 0.74 * (sin_p ** 1.15)
        return r * math.cos(theta), r * math.sin(theta), z

    whole = build_parametric_lathe("Whole", 12, 10, profile, mat_outer)
    add_gem_bevel(whole, 0.006)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.modifier_apply(modifier="GemBevel")

    shards = build_crystal_shards("CryLemon", mat_outer, mat_core, seed_base=1212)
    export_asset_glb([whole] + shards, "crystal_lemon.glb")


# ==============================================================================
# 4x2 STUDIO CYCLES SHOWCASE RENDER FOR VISUAL QA
# ==============================================================================

def render_new_fruits_preview(out_png="preview_8_new_fruits.png"):
    print("\n=== RENDERING 8 NEW FRUITS SHOWCASE PREVIEW ===")
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 40
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.025
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 8
    scene.cycles.transmission_bounces = 8
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        pass
    scene.view_settings.exposure = -0.12

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    mix_cam = nt.nodes.new("ShaderNodeMixShader")
    lp = nt.nodes.new("ShaderNodeLightPath")
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_cam.inputs["Color"].default_value = (0.008, 0.009, 0.016, 1.0)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.inputs["Scale"].default_value = 2.0
    nt.links.new(tc.outputs["Generated"], wave.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.02, 0.025, 0.035, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (1.0, 0.98, 0.95, 1.0)
    nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
    bg_refl = nt.nodes.new("ShaderNodeBackground")
    bg_refl.inputs["Strength"].default_value = 4.0
    nt.links.new(ramp.outputs["Color"], bg_refl.inputs["Color"])
    nt.links.new(lp.outputs["Is Camera Ray"], mix_cam.inputs["Fac"])
    nt.links.new(bg_refl.outputs["Background"], mix_cam.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix_cam.inputs[2])
    nt.links.new(mix_cam.outputs["Shader"], out.inputs["Surface"])

    fruits = [
        ("strawberry", -4.2, 1.45),
        ("pineapple", -1.4, 1.45),
        ("grapes", 1.4, 1.45),
        ("kiwi", 4.2, 1.45),
        ("pear", -4.2, -1.55),
        ("dragonfruit", -1.4, -1.55),
        ("plum", 1.4, -1.55),
        ("lemon", 4.2, -1.55),
    ]

    for fkind, x_pos, z_pos in fruits:
        glb_path = os.path.join(GLB_DIR, f"crystal_{fkind}.glb")
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=glb_path)
        imported = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
        for obj in imported:
            if obj.name.startswith("Whole"):
                obj.location = (x_pos - 0.14, 0.2, z_pos + 0.06)
                obj.rotation_euler = (math.radians(12), math.radians(-14), math.radians(24))
            elif obj.name.startswith("Shard"):
                idx = 0 if "A" in obj.name else (1 if "B" in obj.name else 2)
                offsets = [(0.74, -0.65, -0.45), (0.48, -0.78, -0.68), (0.94, -0.50, -0.15)]
                ox, oy, oz = offsets[idx]
                obj.location = (x_pos + ox, oy, z_pos + oz)
                obj.scale = (1.15, 1.15, 1.15)
                obj.rotation_euler = (math.radians(28 * (idx + 1)), math.radians(45 * idx), math.radians(20 * idx))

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

    add_l("KeyStrip", (-2.5, -6.5, 5.2), (0, 0, 0), 750, 12.0, 3.0, (0.92, 0.96, 1.0))
    add_l("BackRim", (0.0, 5.8, 3.8), (0, 0, 0), 1050, 13.0, 3.2, (0.85, 0.94, 1.0))
    add_l("GeodeFill", (0.0, -5.0, -4.5), (0, 0, 0), 340, 11.0, 2.5, (0.55, 0.40, 1.0))

    cd = bpy.data.cameras.new("Cam")
    cd.lens = 38.0
    cam = bpy.data.objects.new("Cam", cd)
    bpy.context.collection.objects.link(cam)
    cam.location = Vector((0.0, -13.0, 0.4))
    cam.rotation_euler = (Vector((0.0, 0.0, -0.02)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam

    out_path = os.path.join(PREVIEW_DIR, out_png)
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    print(f"Rendered preview {out_path} in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    print("=== BUILDING 8 NEW CRYSTAL FRUITS (PHASE 1) ===")
    build_strawberry()
    build_pineapple()
    build_grapes()
    build_kiwi()
    build_pear()
    build_dragonfruit()
    build_plum()
    build_lemon()
    render_new_fruits_preview()
    print("\nALL 8 NEW CRYSTAL FRUITS COMPLETE!")
