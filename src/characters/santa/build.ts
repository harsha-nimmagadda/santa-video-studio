/** Assembles the sculpted parts: one skinned mesh per material, all sharing one skeleton. */
import { Group, SkinnedMesh, type Material } from 'three';
import { buildArms, buildCoat, buildHat, buildLegs } from './body';
import { buildBeard, buildBrows, buildEyes, buildHair, buildHead, buildMoustache, buildMouth } from './face';
import { PartBuilder } from './geometry';
import { createMaterials, type Materials } from './materials';
import { B, createRig } from './rig';

export function buildSanta() {
  const parts: Record<keyof Materials, PartBuilder> = {
    felt: new PartBuilder(), fur: new PartBuilder(), leather: new PartBuilder(), gold: new PartBuilder(),
    eyes: new PartBuilder(), glint: new PartBuilder(),
    skin: new PartBuilder(true), hair: new PartBuilder(true), mouth: new PartBuilder(true),
  };
  buildCoat(parts.felt, parts.fur, parts.leather, parts.gold);
  buildLegs(parts.felt, parts.leather, parts.fur);
  buildArms(parts.felt, parts.fur);
  buildHat(parts.felt, parts.fur);
  buildHead(parts.skin);
  buildEyes(parts.eyes, parts.glint);
  buildMouth(parts.mouth);
  buildBeard(parts.hair);
  buildMoustache(parts.hair);
  buildBrows(parts.hair);
  buildHair(parts.hair);

  const root = new Group();
  root.name = 'santa';
  const rig = createRig();
  root.add(rig.bones[B.root]!);
  const { materials, dispose: disposeMaterials } = createMaterials();
  const morphMeshes: SkinnedMesh[] = [];
  const meshes = (Object.keys(parts) as (keyof Materials)[]).map((name) => {
    const geometry = parts[name].build();
    const mesh = new SkinnedMesh(geometry, materials[name] as Material);
    mesh.name = `santa-${name}`;
    mesh.frustumCulled = false; // bind-pose bounds are wrong once posed
    mesh.castShadow = name !== 'glint' && name !== 'eyes' && name !== 'mouth';
    mesh.receiveShadow = name !== 'glint';
    // Curls, fringes and other fine detail add nothing to a soft shadow: draw only the main shapes there.
    const casting = parts[name].casting, total = geometry.index!.count;
    if (!casting) mesh.castShadow = false;
    else if (casting < total) {
      mesh.onBeforeShadow = () => geometry.setDrawRange(0, casting);
      mesh.onAfterShadow = () => geometry.setDrawRange(0, Infinity);
    }
    if (geometry.morphAttributes.position) morphMeshes.push(mesh);
    root.add(mesh);
    mesh.bind(rig.skeleton, mesh.matrixWorld);
    return mesh;
  });

  return {
    root, rig, morphMeshes,
    dispose() {
      root.removeFromParent();
      for (const m of meshes) m.geometry.dispose();
      rig.skeleton.dispose();
      disposeMaterials();
    },
  };
}
