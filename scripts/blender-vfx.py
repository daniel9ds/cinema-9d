import argparse
import json
import math
import os
import sys

import bpy


def contained(root, candidate):
    root = os.path.realpath(root)
    candidate = os.path.realpath(candidate)
    return candidate.startswith(root + os.sep)


parser = argparse.ArgumentParser()
parser.add_argument("--project", required=True)
parser.add_argument("--scene", required=True)
parser.add_argument("--output", required=True)
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
if not contained(args.project, args.scene) or not contained(args.project, args.output):
    raise RuntimeError("Scene and output must stay inside the production.")
if os.path.exists(args.output):
    raise RuntimeError("Refusing to overwrite Blender output.")
with open(args.scene, "r", encoding="utf-8") as handle:
    scene = json.load(handle)

bpy.ops.wm.read_factory_settings(use_empty=True)
render = bpy.context.scene
render.render.engine = "BLENDER_EEVEE"
render.render.fps = scene["fps"]
render.frame_start = scene["frameStart"]
render.frame_end = scene["frameEnd"]
render.render.resolution_x = scene["width"]
render.render.resolution_y = scene["height"]
render.render.film_transparent = scene["transparent"]

def obj(name):
    value = bpy.data.objects.get(name)
    if value is None:
        raise RuntimeError("Unknown target: " + name)
    return value

def targets(name):
    value = obj(name)
    return list(value.children) if value.type == "EMPTY" and value.children else [value]

for op in scene["operations"]:
    kind = op["type"]
    if kind == "create_object":
        primitive = op["primitive"]
        if primitive == "cube": bpy.ops.mesh.primitive_cube_add()
        elif primitive == "sphere": bpy.ops.mesh.primitive_uv_sphere_add()
        elif primitive == "plane": bpy.ops.mesh.primitive_plane_add()
        else:
            bpy.ops.object.text_add()
            bpy.context.object.data.body = op.get("text", "")
        current = bpy.context.object
        current.name = op["name"]
        current.location = op.get("location", [0, 0, 0])
        current.scale = op.get("scale", [1, 1, 1])
    elif kind in ("import_image", "import_svg"):
        source = os.path.realpath(os.path.join(args.project, op["path"]))
        if not contained(args.project, source): raise RuntimeError("Import escaped production.")
        if kind == "import_svg":
            before = set(bpy.data.objects)
            bpy.ops.import_curve.svg(filepath=source)
            imported = [item for item in bpy.data.objects if item not in before]
            if not imported: raise RuntimeError("SVG import produced no objects.")
            group = bpy.data.objects.new(op["name"], None)
            render.collection.objects.link(group)
            group.location = op.get("location", [0, 0, 0])
            for index, item in enumerate(imported, start=1):
                item.name = f'{op["name"]}_{index:03d}'
                item.parent = group
        else:
            image = bpy.data.images.load(source, check_existing=False)
            aspect = image.size[0] / image.size[1] if image.size[1] else 1
            vertices = [(-aspect, -1, 0), (aspect, -1, 0), (aspect, 1, 0), (-aspect, 1, 0)]
            mesh = bpy.data.meshes.new(op["name"] + "_mesh")
            mesh.from_pydata(vertices, [], [(0, 1, 2, 3)])
            mesh.uv_layers.new(name="UVMap")
            for loop, uv in zip(mesh.uv_layers[0].data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
                loop.uv = uv
            plane = bpy.data.objects.new(op["name"], mesh)
            plane.location = op.get("location", [0, 0, 0])
            render.collection.objects.link(plane)
            material = bpy.data.materials.new(op["name"] + "_image_material")
            material.use_nodes = True
            nodes = material.node_tree.nodes
            texture = nodes.new("ShaderNodeTexImage")
            texture.image = image
            principled = nodes.get("Principled BSDF")
            material.node_tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
            material.node_tree.links.new(texture.outputs["Alpha"], principled.inputs["Alpha"])
            plane.data.materials.append(material)
    elif kind == "extrude":
        for target in targets(op["target"]):
            if not hasattr(target.data, "extrude"): raise RuntimeError("Target cannot be extruded.")
            target.data.extrude = op["depth"]
    elif kind == "material":
        for index, target in enumerate(targets(op["target"]), start=1):
            material = bpy.data.materials.new(op["target"] + f"_material_{index:03d}")
            material.diffuse_color = op["color"]
            material.metallic = op.get("metallic", 0)
            material.roughness = op.get("roughness", 0.5)
            if "emissionColor" in op or "emissionStrength" in op:
                material.use_nodes = True
                principled = material.node_tree.nodes.get("Principled BSDF")
                emission = principled.inputs.get("Emission Color") or principled.inputs.get("Emission")
                strength = principled.inputs.get("Emission Strength")
                if emission is not None: emission.default_value = op.get("emissionColor", op["color"])
                if strength is not None: strength.default_value = op.get("emissionStrength", 1)
            target.data.materials.append(material)
    elif kind == "light":
        data = bpy.data.lights.new(op["name"], op["lightType"])
        data.energy = op["energy"]
        if "color" in op: data.color = op["color"][:3]
        light = bpy.data.objects.new(op["name"], data)
        light.location = op["location"]
        render.collection.objects.link(light)
    elif kind == "animate":
        target = obj(op["target"])
        for field in ("location", "rotation", "scale"):
            if field in op:
                attr = "rotation_euler" if field == "rotation" else field
                setattr(target, attr, op[field])
                target.keyframe_insert(data_path=attr, frame=op["frame"])

if scene["output"] == "glb":
    bpy.ops.export_scene.gltf(filepath=args.output, export_format="GLB")
else:
    if render.camera is None:
        camera_data = bpy.data.cameras.new("Cinema9D_Camera")
        camera = bpy.data.objects.new("Cinema9D_Camera", camera_data)
        camera.location = (0, 0, 8)
        camera.rotation_euler = (0, 0, 0)
        render.collection.objects.link(camera)
        render.camera = camera
    render.render.image_settings.file_format = "PNG"
    render.render.filepath = args.output
    bpy.ops.render.render(write_still=True)
