"""Nudge logo, rendered in Blender (Cycles).
Run: /root/bpyenv/bin/python tools/logo_scene.py icon|word OUT.png [samples]
icon: a clay blob mid-hop on a green cutting mat, with fading onion-skin ghosts of its last moves.
word: the NUDGE wordmark in chunky clay letters, transparent background.
"""
import bpy, math, sys, random
from mathutils import Vector

mode = sys.argv[1] if len(sys.argv) > 1 else 'icon'
out = sys.argv[2] if len(sys.argv) > 2 else '/tmp/nudge.png'
samples = int(sys.argv[3]) if len(sys.argv) > 3 else 96
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
random.seed(7)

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
w.node_tree.nodes['Background'].inputs[0].default_value = hexc('#d8c9a8')
w.node_tree.nodes['Background'].inputs[1].default_value = 0.35

def clay(name, col, rough=0.62, bump=0.6, scale=7.0, alpha=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = hexc(col)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Subsurface Weight'].default_value = 0.25
    b.inputs['Subsurface Radius'].default_value = (0.3, 0.12, 0.06)
    b.inputs['Subsurface Scale'].default_value = 0.08
    b.inputs['Sheen Weight'].default_value = 0.15
    # thumb-pressed, slightly lumpy surface
    n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = 6
    v = nt.nodes.new('ShaderNodeTexVoronoi'); v.inputs['Scale'].default_value = scale * 0.6
    mx = nt.nodes.new('ShaderNodeMath'); mx.operation = 'ADD'
    nt.links.new(n.outputs['Fac'], mx.inputs[0]); nt.links.new(v.outputs['Distance'], mx.inputs[1])
    bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = bump; bp.inputs['Distance'].default_value = 0.05
    nt.links.new(mx.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    if alpha < 1.0:
        b.inputs['Alpha'].default_value = alpha
        try: m.surface_render_method = 'BLENDED'
        except Exception: pass
    return m

def simple(name, col, rough=0.3, emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = hexc(col); b.inputs['Roughness'].default_value = rough
    if emit:
        b.inputs['Emission Color'].default_value = hexc(emit); b.inputs['Emission Strength'].default_value = 0.4
    return m

def smooth(o, levels=3):
    sub = o.modifiers.new('S', 'SUBSURF'); sub.levels = levels; sub.render_levels = levels
    for p in o.data.polygons: p.use_smooth = True

def lumpy(o, amt=0.03):
    tex = bpy.data.textures.new(o.name + 'n', 'CLOUDS'); tex.noise_scale = 0.3
    d = o.modifiers.new('D', 'DISPLACE'); d.texture = tex; d.strength = amt; d.mid_level = 0.5

def area(name, loc, energy, size, col='#ffffff', target=(0, 0, 0.5)):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = energy; l.size = size; l.color = hexc(col)[:3]
    o = bpy.data.objects.new(name, l); sc.collection.objects.link(o); o.location = loc
    d = Vector(target) - Vector(loc); o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return o

def blob(name, loc, mat, scale=(0.78, 0.7, 0.95), tilt=0.0, eyes=True, shadow=True, squash=1.0):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, radius=1, location=loc)
    o = bpy.context.active_object; o.name = name
    o.scale = (scale[0] / squash ** 0.5, scale[1] / squash ** 0.5, scale[2] * squash)
    # pear shape: wider at the bottom
    for vtx in o.data.vertices:
        z = vtx.co.z; k = 1.0 + 0.18 * (-z)
        vtx.co.x *= k; vtx.co.y *= k
    o.rotation_euler = (0, tilt, 0)
    for p in o.data.polygons: p.use_smooth = True
    lumpy(o, 0.07)
    o.data.materials.append(mat)
    if not shadow: o.visible_shadow = False
    parts = [o]
    if eyes:
        white = simple('eyeW', '#fbf6ea', 0.25); black = simple('eyeB', '#14110f', 0.15)
        for sx in (-1, 1):
            ex = loc[0] + sx * 0.27 * scale[0] / 0.78; ey = loc[1] - 0.6 * scale[1] / 0.7
            ez = loc[2] + 0.28 * scale[2] * squash
            bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.17, location=(ex, ey, ez))
            e = bpy.context.active_object; e.scale = (1, 0.55, 1.15); e.data.materials.append(white)
            for p in e.data.polygons: p.use_smooth = True
            bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=0.085, location=(ex + sx * 0.02 + 0.03, ey - 0.075, ez + 0.02))
            pu = bpy.context.active_object; pu.data.materials.append(black)
            for p in pu.data.polygons: p.use_smooth = True
            parts += [e, pu]
        # little cheek dents of berry clay
        cheek = clay('cheek', '#d9566b', bump=0.1)
        for sx in (-1, 1):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=0.09,
                location=(loc[0] + sx * 0.44 * scale[0] / 0.78, loc[1] - 0.52 * scale[1] / 0.7, loc[2] + 0.02))
            c = bpy.context.active_object; c.scale = (1, 0.35, 0.7); c.data.materials.append(cheek)
            for p in c.data.polygons: p.use_smooth = True
            parts.append(c)
    return parts

def mat_ground():
    m = bpy.data.materials.new('mat'); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']; b.inputs['Roughness'].default_value = 0.8
    br = nt.nodes.new('ShaderNodeTexBrick')
    br.offset = 0.0; br.squash = 1.0
    br.inputs['Color1'].default_value = hexc('#2b5238'); br.inputs['Color2'].default_value = hexc('#2f583c')
    br.inputs['Mortar'].default_value = hexc('#5e8c66'); br.inputs['Scale'].default_value = 1.0
    br.inputs['Mortar Size'].default_value = 0.008; br.inputs['Brick Width'].default_value = 1.0
    br.inputs['Row Height'].default_value = 1.0; br.inputs['Mortar Smooth'].default_value = 0.2
    tc = nt.nodes.new('ShaderNodeTexCoord')
    nt.links.new(tc.outputs['Object'], br.inputs['Vector'])
    nt.links.new(br.outputs['Color'], b.inputs['Base Color'])
    return m

if mode == 'icon':
    sc.render.resolution_x = sc.render.resolution_y = 1024
    bpy.ops.mesh.primitive_plane_add(size=120, location=(0, 0, 0))
    g = bpy.context.active_object; g.data.materials.append(mat_ground())
    orange = '#e8692b'
    # the hop: ghosts trail down and left, the live blob is at the top of the arc
    path = [(-3.6, 0.15, 0.52, 0.14, -0.05, 0.7), (-2.35, 0.1, 1.45, 0.22, -0.25, 1.0), (-1.1, 0.05, 2.1, 0.32, -0.15, 1.08)]
    for i, (x, y, z, a, t, sq) in enumerate(path):
        gm = clay('ghost%d' % i, orange, alpha=a)
        blob('ghost%d' % i, (x, y, z), gm, tilt=t, eyes=False, shadow=False, squash=sq)
    blob('hero', (0.2, 0.0, 2.4), clay('hero', orange), tilt=0.1, squash=1.1)
    # a little sprout on top: stalk plus a mustard ball
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.055, depth=0.5, location=(0.27, 0.0, 3.55))
    st = bpy.context.active_object; st.rotation_euler = (0, 0.22, 0); st.data.materials.append(clay('stalk', '#c9541f', bump=0.2))
    for p in st.data.polygons: p.use_smooth = True
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.17, location=(0.33, 0.0, 3.82))
    tip = bpy.context.active_object; tip.data.materials.append(clay('tip', '#f0b73a'))
    for p in tip.data.polygons: p.use_smooth = True
    lumpy(tip, 0.04)
    # a tiny clay shadow-dot where it will land, plus a crumb of yellow clay for fun
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.22, location=(1.15, -1.05, 0.13))
    crumb = bpy.context.active_object; crumb.scale = (1.2, 1.0, 0.6); crumb.data.materials.append(clay('crumb', '#f0b73a'))
    for p in crumb.data.polygons: p.use_smooth = True
    lumpy(crumb, 0.05)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.15, location=(1.6, -0.7, 0.1))
    c2 = bpy.context.active_object; c2.scale = (1.0, 1.3, 0.6); c2.data.materials.append(clay('crumb2', '#6fb7c9'))
    for p in c2.data.polygons: p.use_smooth = True
    cam = bpy.data.cameras.new('C'); cam.lens = 50
    co = bpy.data.objects.new('C', cam); sc.collection.objects.link(co); sc.camera = co
    co.location = (0.1, -9.4, 7.6)
    tgt = Vector((-0.8, 0.0, 1.05)); co.rotation_euler = (tgt - co.location).to_track_quat('-Z', 'Y').to_euler()
    area('key', (-5, -5, 8), 900, 4, '#fff1dc', (0, 0, 1))
    area('fill', (6, -4, 3), 260, 6, '#cfe3ff', (0, 0, 1))
    area('rim', (2, 6, 5), 500, 3, '#ffe2c4', (0, 0, 1.5))
    sc.render.film_transparent = False
else:
    sc.render.resolution_x = 1600; sc.render.resolution_y = 600
    sc.render.film_transparent = True
    cols = ['#e8692b', '#f0b73a', '#6fb7c9', '#d9566b', '#f6ecd6']
    x = -3.3
    for i, ch in enumerate('NUDGE'):
        cu = bpy.data.curves.new('L' + ch, 'FONT'); cu.body = ch
        cu.font = bpy.data.fonts.load(FONT); cu.extrude = 0.24; cu.bevel_depth = 0.075; cu.bevel_resolution = 6
        cu.align_x = 'CENTER'; cu.align_y = 'CENTER'; cu.size = 2.3
        o = bpy.data.objects.new('L' + ch, cu); sc.collection.objects.link(o)
        o.location = (x, 0, [0.0, 0.28, -0.05, 0.22, 0.0][i]); o.rotation_euler = (math.radians(90), [0.1, -0.12, 0.06, -0.1, 0.13][i], 0)
        o.data.materials.append(clay('c' + ch, cols[i], bump=0.3, scale=11))
        bpy.context.view_layer.objects.active = o; o.select_set(True)
        bpy.ops.object.convert(target='MESH'); o.select_set(False)
        x += 1.65
    cam = bpy.data.cameras.new('C'); cam.type = 'ORTHO'; cam.ortho_scale = 8.8
    co = bpy.data.objects.new('C', cam); sc.collection.objects.link(co); sc.camera = co
    co.location = (0, -12, 2.2); co.rotation_euler = (math.radians(80), 0, 0)
    area('key', (-5, -7, 6), 700, 5, '#fff1dc', (0, 0, 0))
    area('fill', (6, -6, 1), 250, 6, '#cfe3ff', (0, 0, 0))

sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print('WROTE', out)
