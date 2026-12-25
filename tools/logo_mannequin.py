"""Nudge logo, second pass (Blender, Cycles).
Run: /root/bpyenv/bin/python tools/logo_mannequin.py icon|word OUT.png [samples]
icon: a wooden artist's mannequin mid-stride on a dark cutting mat, low warm key light,
      with faint onion-skin copies of its last two poses behind it.
word: NUDGE in turned beech, with a faint orange onion-skin copy one nudge behind it.
"""
import bpy, math, sys
from mathutils import Vector

mode = sys.argv[1] if len(sys.argv) > 1 else 'icon'
out = sys.argv[2] if len(sys.argv) > 2 else '/tmp/nudge2.png'
samples = int(sys.argv[3]) if len(sys.argv) > 3 else 96
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

def lin(c): return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
def hexc(h, a=1.0):
    h = h.lstrip('#'); return tuple(lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (a,)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = samples
sc.cycles.use_denoising = True; sc.cycles.use_adaptive_sampling = True
sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
w = bpy.data.worlds.new('W'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = hexc('#0d120f')
w.node_tree.nodes['Background'].inputs[1].default_value = 0.25

def wood(name, base='#c99a62', dark='#a87d4a', alpha=1.0, scale=0.9):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.42; b.inputs['Coat Weight'].default_value = 0.25; b.inputs['Coat Roughness'].default_value = 0.3
    tc = nt.nodes.new('ShaderNodeTexCoord')
    nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 2.0; nz.inputs['Detail'].default_value = 3
    wv = nt.nodes.new('ShaderNodeTexWave'); wv.wave_type = 'RINGS'; wv.inputs['Scale'].default_value = scale
    wv.inputs['Distortion'].default_value = 2.5; wv.inputs['Detail'].default_value = 3
    nt.links.new(tc.outputs['Object'], wv.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = hexc(base); ramp.color_ramp.elements[1].color = hexc(dark)
    ramp.color_ramp.elements[0].position = 0.35; ramp.color_ramp.elements[1].position = 0.95
    nt.links.new(wv.outputs['Fac'], ramp.inputs['Fac']); nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.03
    nt.links.new(wv.outputs['Fac'], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
    return m

def flat(name, col, alpha):
    """See-through onion-skin ghost: a mix of clear and a soft glowing tint."""
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree
    for n in list(nt.nodes):
        if n.type != 'OUTPUT_MATERIAL': nt.nodes.remove(n)
    out = [n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'][0]
    tr = nt.nodes.new('ShaderNodeBsdfTransparent'); em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = hexc(col); em.inputs['Strength'].default_value = 0.9
    mx = nt.nodes.new('ShaderNodeMixShader'); mx.inputs['Fac'].default_value = alpha
    nt.links.new(tr.outputs[0], mx.inputs[1]); nt.links.new(em.outputs[0], mx.inputs[2]); nt.links.new(mx.outputs[0], out.inputs['Surface'])
    return m

def smooth(o):
    for p in o.data.polygons: p.use_smooth = True

def ball(p, r, mat, scale=(1, 1, 1), shadow=True):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=24, radius=r, location=p)
    o = bpy.context.active_object; o.scale = scale; o.data.materials.append(mat); smooth(o)
    o.visible_shadow = shadow; return o

def bone(p0, p1, r0, r1, mat, shadow=True):
    p0, p1 = Vector(p0), Vector(p1); d = p1 - p0
    bpy.ops.mesh.primitive_cone_add(vertices=40, radius1=r0, radius2=r1, depth=d.length, location=(p0 + p1) / 2)
    o = bpy.context.active_object; o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    bev = o.modifiers.new('B', 'BEVEL'); bev.width = min(r0, r1) * 0.5; bev.segments = 4
    o.data.materials.append(mat); smooth(o); o.visible_shadow = shadow; return o

def mannequin(x0, phase, mat, jmat, shadow=True):
    """A wooden artist's mannequin. phase: walk cycle angle; right (near) leg forward at pi/2."""
    s = math.sin(phase)
    parts = []
    def leg(side, ph):
        y = 0.19 * side
        th = math.radians(27 * math.sin(ph)); k = math.radians(6 + 34 * max(0.0, -math.cos(ph)))
        hip = Vector((x0, y, 1.66))
        knee = hip + 0.80 * Vector((math.sin(th), 0, -math.cos(th)))
        ts = th - k; ankle = knee + 0.78 * Vector((math.sin(ts), 0, -math.cos(ts)))
        fa = math.radians(max(-8.0, -40 * math.sin(ph))) if math.sin(ph) < 0 else 0.0
        toe = ankle + 0.27 * Vector((math.cos(fa), 0, -math.sin(fa) - 0.25))
        return hip, knee, ankle, toe
    def arm(side, ph):
        y = 0.40 * side
        a = math.radians(-24 * math.sin(ph)); e = math.radians(18 + 12 * max(0.0, math.sin(-ph)))
        sh = Vector((x0 + 0.10, y, 2.76))
        el = sh + 0.56 * Vector((math.sin(a), 0, -math.cos(a)))
        fa = a + e; wr = el + 0.50 * Vector((math.sin(fa), 0, -math.cos(fa)))
        hd = wr + 0.09 * Vector((math.sin(fa), 0, -math.cos(fa)))
        return sh, el, wr, hd
    legs = [leg(-1, phase), leg(1, phase + math.pi)]
    arms = [arm(-1, phase), arm(1, phase + math.pi)]
    low = min(min(l[2].z - 0.07, l[3].z - 0.07) for l in legs)
    dz = -0.05 - low
    up = lambda v: (v.x, v.y, v.z + dz)
    # pelvis, belly, chest, neck, head
    parts.append(ball(up(Vector((x0, 0, 1.74))), 0.33, mat, (0.75, 1.05, 0.62), shadow))
    parts.append(ball(up(Vector((x0 + 0.03, 0, 2.05))), 0.17, jmat, (1, 1.2, 1), shadow))
    parts.append(ball(up(Vector((x0 + 0.08, 0, 2.47))), 0.38, mat, (0.68, 1.05, 0.95), shadow))
    parts.append(bone(up(Vector((x0 + 0.11, 0, 2.82))), up(Vector((x0 + 0.13, 0, 3.02))), 0.075, 0.065, jmat, shadow))
    parts.append(ball(up(Vector((x0 + 0.16, 0, 3.27))), 0.24, mat, (0.82, 0.8, 1.12), shadow))
    for hip, knee, ankle, toe in legs:
        parts += [ball(up(hip), 0.12, jmat, shadow=shadow), bone(up(hip), up(knee), 0.12, 0.085, mat, shadow),
                  ball(up(knee), 0.085, jmat, shadow=shadow), bone(up(knee), up(ankle), 0.085, 0.06, mat, shadow),
                  ball(up(ankle), 0.06, jmat, shadow=shadow), bone(up(ankle), up(toe), 0.085, 0.06, mat, shadow)]
    for sh, el, wr, hd in arms:
        parts += [ball(up(sh), 0.1, jmat, shadow=shadow), bone(up(sh), up(el), 0.085, 0.065, mat, shadow),
                  ball(up(el), 0.065, jmat, shadow=shadow), bone(up(el), up(wr), 0.065, 0.048, mat, shadow),
                  ball(up(wr), 0.045, jmat, shadow=shadow), ball(up(hd), 0.075, mat, (0.6, 0.9, 1.3), shadow)]
    return parts

def area(name, loc, energy, size, col, target):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = energy; l.size = size; l.color = hexc(col)[:3]
    o = bpy.data.objects.new(name, l); sc.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); return o

def spot(name, loc, energy, angle, col, target, blend=0.4, radius=0.3):
    l = bpy.data.lights.new(name, 'SPOT'); l.energy = energy; l.spot_size = angle; l.spot_blend = blend
    l.color = hexc(col)[:3]; l.shadow_soft_size = radius
    o = bpy.data.objects.new(name, l); sc.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); return o

def mat_ground():
    m = bpy.data.materials.new('mat'); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']; b.inputs['Roughness'].default_value = 0.85
    br = nt.nodes.new('ShaderNodeTexBrick'); br.offset = 0.0; br.squash = 1.0
    br.inputs['Color1'].default_value = hexc('#1f3a29'); br.inputs['Color2'].default_value = hexc('#21402c')
    br.inputs['Mortar'].default_value = hexc('#4f7a59'); br.inputs['Scale'].default_value = 1.0
    br.inputs['Mortar Size'].default_value = 0.006; br.inputs['Brick Width'].default_value = 1.0; br.inputs['Row Height'].default_value = 1.0
    tc = nt.nodes.new('ShaderNodeTexCoord'); nt.links.new(tc.outputs['Object'], br.inputs['Vector'])
    nt.links.new(br.outputs['Color'], b.inputs['Base Color']); return m

if mode == 'icon':
    sc.render.resolution_x = sc.render.resolution_y = 1024
    bpy.ops.mesh.primitive_plane_add(size=120, location=(0, 0, 0))
    bpy.context.active_object.data.materials.append(mat_ground())
    beech = wood('beech'); joint = wood('joint', '#9c6d3c', '#7a5129')
    hero_phase = math.pi / 2
    for k, a in ((2, 0.10), (1, 0.2)):
        flat_m = flat('ghost%d' % k, '#e8692b', a)
        mannequin(-0.62 * k, hero_phase - 0.62 * k, flat_m, flat_m, shadow=False)
    mannequin(0.0, hero_phase, beech, joint)
    cam = bpy.data.cameras.new('C'); cam.lens = 66
    co = bpy.data.objects.new('C', cam); sc.collection.objects.link(co); sc.camera = co
    co.location = (2.2, -8.6, 3.4)
    tgt = Vector((-0.3, 0.0, 1.62)); co.rotation_euler = (tgt - co.location).to_track_quat('-Z', 'Y').to_euler()
    spot('key', (-5.5, -1.2, 5.2), 3400, math.radians(40), '#ffd9a8', (0, 0, 1.3), 0.55, 0.35)
    area('rim', (1.5, 3.5, 4.2), 380, 1.2, '#b9d2ff', (0, 0, 2.4))
    area('fill', (4, -5, 1.5), 90, 5, '#ffe9cf', (0, 0, 1.5))
    sc.render.film_transparent = False
else:
    sc.render.resolution_x = 1600; sc.render.resolution_y = 520
    sc.render.film_transparent = True
    beech = wood('beech', scale=5.0); ghost = flat('ghost', '#e8692b', 0.32)
    def word(x, y, mat, shadow=True):
        cu = bpy.data.curves.new('W', 'FONT'); cu.body = 'NUDGE'; cu.font = bpy.data.fonts.load(FONT)
        cu.extrude = 0.16; cu.bevel_depth = 0.025; cu.bevel_resolution = 3; cu.space_character = 1.02
        cu.align_x = 'CENTER'; cu.align_y = 'CENTER'; cu.size = 2.0
        o = bpy.data.objects.new('W', cu); sc.collection.objects.link(o)
        o.location = (x, y, 0); o.rotation_euler = (math.radians(90), 0, 0)
        o.data.materials.append(mat); o.visible_shadow = shadow; return o
    word(-0.34, 0.25, ghost, shadow=False)
    word(0.0, 0.0, beech)
    cam = bpy.data.cameras.new('C'); cam.type = 'ORTHO'; cam.ortho_scale = 7.6
    co = bpy.data.objects.new('C', cam); sc.collection.objects.link(co); sc.camera = co
    co.location = (0.6, -12, 1.0); co.rotation_euler = (math.radians(86), 0, math.radians(3))
    spot('key', (-5, -6, 5), 3500, math.radians(50), '#ffe0b8', (0, 0, 0), 0.6, 0.8)
    area('fill', (6, -6, 0.5), 220, 6, '#cfe3ff', (0, 0, 0))

import os
if os.environ.get('DBG'):
    import bmesh
    dg = bpy.context.evaluated_depsgraph_get()
    print('MINZ', min((o.matrix_world @ v.co).z for o in sc.objects if o.type == 'MESH' and o.data.materials and o.data.materials[0].name.startswith(('beech','joint')) for v in o.evaluated_get(dg).data.vertices))
    sys.exit(0)
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print('WROTE', out)
