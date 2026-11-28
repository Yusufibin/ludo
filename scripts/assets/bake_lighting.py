"""
Précalcul de l'éclairage indirect de la scène statique dans Blender (Cycles, sans interface).

    npx tsx scripts/assets/scene_dims.ts > /tmp/dims.json
    blender --background --factory-startup --python scripts/assets/bake_lighting.py -- \
        /tmp/dims.json public/assets/tex [--size 1024] [--samples 512] [--threads 3]

Ce qui est calculé : sous un ciel blanc uniforme, la part de la lumière d'environnement qui atteint
chaque point (lumière directe du ciel + un rebond diffus sur le plateau, la piste et la table),
rapportée à celle d'une table dégagée (1 = rien ne masque le ciel). C'est exactement ce que module
l'aoMap de three.js : la lumière d'environnement, pas la lumière principale (qui a ses ombres).
Un seul calcul neutre sert aux trois ambiances.

Sortie : ao_table.png (niveaux de gris, données linéaires), carré de la table vu de dessus, ligne 0 =
bord du fond (z = -extent/2). À l'emplacement de la piste, caché sous elle, on place l'occlusion
du feutre au pied des murs : le feutre lit la même texture (aucune texture de plus sur le GPU).
Les pions et le dé bougent : ils ne sont pas précalculés (ombres de contact et GTAO au palier haut).
"""
import json
import math
import os
import sys
import time

import bpy
import numpy as np


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if len(argv) < 2:
        sys.exit(__doc__)
    opts = {'size': 1024, 'samples': 512, 'threads': max(1, (os.cpu_count() or 2) - 1), 'felt_px_per_cm': 24}
    rest = argv[2:]
    for i in range(0, len(rest), 2):
        key = rest[i].lstrip('-').replace('-', '_')
        opts[key] = type(opts[key])(rest[i + 1])
    return argv[0], argv[1], opts


DIMS_PATH, OUT_DIR, OPT = parse_args()
D = json.load(open(DIMS_PATH))


def bl(x, y, z):
    """Repère three.js (y vers le haut) → Blender (z vers le haut)."""
    return (x, -z, y)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'
    s.cycles.samples = OPT['samples']
    s.cycles.max_bounces = 4
    s.cycles.diffuse_bounces = 2
    s.cycles.use_adaptive_sampling = False
    s.render.threads_mode = 'FIXED'
    s.render.threads = OPT['threads']
    s.render.bake.margin = 8
    s.render.bake.margin_type = 'EXTEND'
    world = bpy.data.worlds.new('ciel_neutre')
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (1, 1, 1, 1)
    bg.inputs['Strength'].default_value = 1.0
    s.world = world
    return s


def diffuse(name, albedo):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    d = nt.nodes.new('ShaderNodeBsdfDiffuse')
    d.inputs['Color'].default_value = (albedo, albedo, albedo, 1)
    nt.links.new(d.outputs['BSDF'], out.inputs['Surface'])
    return m


def rounded_box(name, w, h, d, center, radius, segments, mat):
    """Équivalent de RoundedBoxGeometry (w × h × d en three.js, centrée sur `center`)."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=bl(*center))
    o = bpy.context.object
    o.name = name
    o.scale = (w, d, h)
    bpy.ops.object.transform_apply(scale=True)
    if radius > 0:
        bev = o.modifiers.new('arrondi', 'BEVEL')
        bev.width = radius
        bev.segments = segments
        bev.limit_method = 'NONE'
        bpy.ops.object.modifier_apply(modifier=bev.name)
    o.data.materials.append(mat)
    return o


def plane(name, w, d, center, mat):
    bpy.ops.mesh.primitive_plane_add(size=1, location=bl(*center))
    o = bpy.context.object
    o.name = name
    o.scale = (w, d, 1)
    bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(mat)
    return o


def build():
    wood = diffuse('noyer', 0.3)
    t = D['tray']
    table = plane('table', D['table']['extent'], D['table']['extent'], (0, 0, 0), diffuse('table', 0.45))
    b = D['board']
    rounded_box('plateau', b['size'], b['thickness'], b['size'], (0, b['thickness'] / 2, 0), b['edgeRadius'], 3, wood)
    h = t['wallHeight'] + t['floorY']
    wl = t['wall']
    for (w, d, x, z) in [
        (t['halfX'] * 2 + wl * 2, wl, t['cx'], t['cz'] - t['halfZ'] - wl / 2),
        (t['halfX'] * 2 + wl * 2, wl, t['cx'], t['cz'] + t['halfZ'] + wl / 2),
        (wl, t['halfZ'] * 2, t['cx'] - t['halfX'] - wl / 2, t['cz']),
        (wl, t['halfZ'] * 2, t['cx'] + t['halfX'] + wl / 2, t['cz']),
    ]:
        rounded_box('bord_piste', w, h, d, (x, h / 2, z), t['edgeRadius'], 2, wood)
    rounded_box('socle_piste', t['halfX'] * 2, t['floorY'], t['halfZ'] * 2, (t['cx'], t['floorY'] / 2 - 0.01, t['cz']), 0, 0, wood)
    felt = plane('feutre', t['halfX'] * 2, t['halfZ'] * 2, (t['cx'], t['floorY'] + 0.001, t['cz']), diffuse('feutre', 0.25))
    return table, felt


def bake(obj, w, h):
    """Irradiance diffuse (ciel + un rebond), sans la couleur propre de la surface."""
    img = bpy.data.images.new(obj.name + '_bake', w, h, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    mat = obj.data.materials[0]
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = img
    mat.node_tree.nodes.active = node
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    t0 = time.time()
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, use_clear=True, target='IMAGE_TEXTURES')
    print(f'  {obj.name} : {w}x{h} px, {OPT["samples"]} échantillons, {time.time() - t0:.1f} s')
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    return px[..., 0]  # ligne 0 = bas de l'image Blender (v = 0)


def bilinear(a, x, y):
    h, w = a.shape
    x = np.clip(x, 0, w - 1)
    y = np.clip(y, 0, h - 1)
    x0 = np.floor(x).astype(int)
    y0 = np.floor(y).astype(int)
    x1 = np.minimum(x0 + 1, w - 1)
    y1 = np.minimum(y0 + 1, h - 1)
    fx = x - x0
    fy = y - y0
    return (a[y0, x0] * (1 - fx) + a[y0, x1] * fx) * (1 - fy) + (a[y1, x0] * (1 - fx) + a[y1, x1] * fx) * fy


def main():
    reset_scene()
    table, felt = build()
    n = OPT['size']
    ext = D['table']['extent']
    t = D['tray']
    print(f'Précalcul : table {n} px, feutre {OPT["felt_px_per_cm"]} px/cm, {OPT["threads"]} fils')
    tab = bake(table, n, n)
    fw = int(t['halfX'] * 2 * OPT['felt_px_per_cm'])
    fh = int(t['halfZ'] * 2 * OPT['felt_px_per_cm'])
    fel = bake(felt, fw, fh)
    # Normalisation : 1 = table dégagée (mesurée loin du plateau, au fond).
    ref = float(np.median(tab[int(n * 0.9):, int(n * 0.05):int(n * 0.95)]))
    tab /= ref
    fel /= ref
    # Image Blender : ligne 0 = v = 0 = z = +ext/2. Texel (r, c) → monde (x, z).
    c = (np.arange(n) + 0.5) / n * ext - ext / 2
    z = ext / 2 - (np.arange(n) + 0.5) / n * ext
    X, Z = np.meshgrid(c, z)
    inside = (np.abs(X - t['cx']) <= t['halfX']) & (np.abs(Z - t['cz']) <= t['halfZ'])
    fx = (X - (t['cx'] - t['halfX'])) / (2 * t['halfX']) * fw - 0.5
    fy = ((t['cz'] + t['halfZ']) - Z) / (2 * t['halfZ']) * fh - 0.5
    # Le feutre est échantillonné en moyenne sur la surface d'un texel de table (pas de crénelage).
    k = max(1, int(round(fh / (2 * t['halfZ']) / (n / ext))))
    soft = fel
    if k > 1:
        pad = np.pad(fel, k, mode='edge')
        soft = sum(pad[k + dy:k + dy + fh, k + dx:k + dx + fw] for dy in range(-k // 2, k // 2 + 1) for dx in range(-k // 2, k // 2 + 1)) / (k // 2 * 2 + 1) ** 2
    tab = np.where(inside, bilinear(soft, fx, fy), tab)
    tab = np.clip(tab, 0, 1)
    print(f'  référence table dégagée = {ref:.3f} ; occlusion min {tab.min():.3f}, feutre min {fel.min() / 1:.3f} moy {fel.mean():.3f}')
    out = bpy.data.images.new('ao_table', n, n, float_buffer=False)
    out.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((n, n, 4), np.float32)
    rgba[..., 0] = rgba[..., 1] = rgba[..., 2] = tab
    out.pixels[:] = rgba.ravel()
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.abspath(os.path.join(OUT_DIR, 'ao_table.png'))
    out.filepath_raw = path
    out.file_format = 'PNG'
    out.save()
    print('  écrit', path)


main()
