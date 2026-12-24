import * as THREE from "three";
import type { MonsterActor } from "./assets";

/**
 * monster.glb has no skeleton (its animations are morph targets), so the head is
 * turned in the vertex shader: everything above the neck rotates around it with
 * a soft blend over the shoulders.
 */
export function createHeadRig(monster: MonsterActor) {
  const turn = { value: new THREE.Vector3() }; // yaw, pitch, roll
  const rigged = new WeakSet<THREE.Mesh>();

  const rig = (mesh: THREE.Mesh) => {
    rigged.add(mesh);
    // mesh space -> space of the actor (feet at 0, face towards +Z)
    monster.root.updateMatrixWorld(true);
    const toRig = new THREE.Matrix4().copy(monster.root.matrixWorld).invert().multiply(mesh.matrixWorld);
    const fromRig = toRig.clone().invert();
    const material = (mesh.material as THREE.Material).clone();
    material.onBeforeCompile = (shader) => {
      shader.uniforms.headTurn = turn;
      shader.uniforms.toRig = { value: toRig };
      shader.uniforms.fromRig = { value: fromRig };
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform vec3 headTurn; uniform mat4 toRig; uniform mat4 fromRig;
          float headWeight(vec3 p){ return smoothstep(1.4, 1.62, (toRig * vec4(p, 1.0)).y); }
          vec3 headRotate(vec3 v, float w){
            vec3 a = headTurn * w;
            float c = cos(a.z), s = sin(a.z); v.xy = mat2(c, s, -s, c) * v.xy;
            c = cos(a.y); s = sin(a.y); v.yz = mat2(c, s, -s, c) * v.yz;
            c = cos(a.x); s = sin(a.x); v.zx = mat2(c, s, -s, c) * v.zx;
            return v;
          }`,
        )
        .replace(
          "#include <beginnormal_vertex>",
          `#include <beginnormal_vertex>
          objectNormal = mat3(fromRig) * headRotate(normalize(mat3(toRig) * objectNormal), headWeight(position));`,
        )
        .replace(
          "#include <skinning_vertex>",
          `#include <skinning_vertex>
          {
            vec3 pivot = vec3(0.0, 1.52, 0.0);
            vec3 p = (toRig * vec4(transformed, 1.0)).xyz;
            p = pivot + headRotate(p - pivot, headWeight(position));
            transformed = (fromRig * vec4(p, 1.0)).xyz;
          }`,
        );
    };
    mesh.material = material;
  };

  return (yaw: number, pitch: number, roll: number) => {
    turn.value.set(yaw, pitch, roll);
    // the model arrives asynchronously and replaces the procedural fallback
    monster.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.morphTargetInfluences && !rigged.has(m)) rig(m);
    });
  };
}
