import * as THREE from "three";
import { MonsterActor } from "./assets";
import { CELL } from "./map";
import type { Quality } from "./types";
import { World } from "./world";

/** The living corridor behind the main menu, built from the real hospital. */
export function startMenuScene(container: HTMLElement, quality: Quality) {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: quality === "ultra", powerPreference: "high-performance" });
  } catch {
    return () => {};
  }
  renderer.setPixelRatio(quality === "ultra" ? Math.min(devicePixelRatio, 1.5) : 0.8);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 2.1;
  renderer.shadowMap.enabled = quality === "ultra";
  const el = renderer.domElement;
  el.style.cssText = "width:100%;height:100%;display:block";
  container.appendChild(el);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x010203);
  scene.fog = new THREE.FogExp2(0x040708, 0.075);
  scene.add(new THREE.HemisphereLight(0x425064, 0x100c0a, 0.45));
  const world = new World(scene, false);
  const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 70);
  scene.add(camera);
  const z = 4.5 * CELL;
  const spot = new THREE.SpotLight(0xffedd0, 24, 20, 0.5, 0.7, 1.2);
  spot.castShadow = quality === "ultra";
  spot.position.set(0.3, -0.2, 0);
  spot.target.position.set(0, -0.1, -5);
  camera.add(spot, spot.target);

  const monster = new MonsterActor();
  monster.root.rotation.y = -Math.PI / 2;
  monster.root.visible = false;
  scene.add(monster.root);

  const doors = new Array(world.doors.length).fill(false);
  doors[1] = true;
  const resize = () => {
    renderer.setSize(container.clientWidth, container.clientHeight, false);
    camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
    camera.updateProjectionMatrix();
  };
  resize();
  addEventListener("resize", resize);

  let raf = 0;
  let last = performance.now();
  let t = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;
    camera.position.set(2.2 * CELL + Math.sin(t * 0.07) * 1.6, 1.6 + Math.sin(t * 0.8) * 0.015, z + Math.sin(t * 0.13) * 0.25);
    camera.rotation.set(-0.03 + Math.sin(t * 0.21) * 0.025, -Math.PI / 2 + Math.sin(t * 0.11) * 0.16 + 0.1, 0);
    spot.intensity = Math.sin(t * 1.7) + Math.sin(t * 3.1) > 1.6 && Math.sin(t * 47) > 0 ? 3 : 24;
    // she is sometimes standing at the far end…
    const cycle = t % 14;
    monster.root.visible = cycle > 6 && cycle < 10.5 && !(cycle > 9.6 && Math.sin(t * 38) > 0);
    monster.root.position.set(camera.position.x + 9.5 - (cycle - 6) * 0.75, 0, z + 0.25);
    monster.update(dt, cycle > 9.3 ? "run" : "idle");
    world.update(dt, camera.position, doors);
    renderer.render(scene, camera);
  };
  frame();

  return () => {
    cancelAnimationFrame(raf);
    removeEventListener("resize", resize);
    renderer.dispose();
    renderer.forceContextLoss();
    el.remove();
  };
}
