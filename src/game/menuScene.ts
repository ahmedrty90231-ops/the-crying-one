import * as THREE from "three";
import { MonsterActor } from "./assets";
import { playAlarmPulse } from "./audio";
import { CELL } from "./map";
import { createHeadRig } from "./menuMonster";
import type { Quality } from "./types";
import { World } from "./world";

export interface MenuScene {
  /** she turns to the player: the «Выйти» button is under the cursor */
  setAlarm: (on: boolean) => void;
  setVolume: (v: number) => void;
  dispose: () => void;
}

const PALE = new THREE.Color(0xbfd8d0);
const RED = new THREE.Color(0xff1808);

/** The living corridor behind the main menu, built from the real hospital. */
export function startMenuScene(container: HTMLElement, quality: Quality): MenuScene {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: quality === "ultra", powerPreference: "high-performance" });
  } catch {
    return { setAlarm: () => {}, setVolume: () => {}, dispose: () => {} };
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
  scene.add(monster.root);
  const turnHead = createHeadRig(monster);

  // the lamp that hangs right above her
  const lamp = new THREE.PointLight(PALE, 2, 4.5, 1.4);
  const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.5), new THREE.MeshBasicMaterial({ color: PALE }));
  scene.add(lamp, bulb);

  const doors = new Array(world.doors.length).fill(false);
  doors[1] = true;
  let portrait = false;
  const resize = () => {
    renderer.setSize(container.clientWidth, container.clientHeight, false);
    camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
    portrait = camera.aspect < 1;
    camera.updateProjectionMatrix();
  };
  resize();
  addEventListener("resize", resize);

  /* cursor in normalised device coordinates */
  const mouse = { x: 0, y: 0, seen: false };
  const move = (e: PointerEvent) => {
    mouse.x = (e.clientX / innerWidth) * 2 - 1;
    mouse.y = 1 - (e.clientY / innerHeight) * 2;
    mouse.seen = true;
  };
  addEventListener("pointermove", move);
  addEventListener("pointerdown", move);

  let alarm = false;
  let alarmT = 0;
  let pulseT = 0;
  let volume = 0.8;

  let raf = 0;
  let last = performance.now();
  let t = 0;
  let bodyYaw = 0;
  let headYaw = 0;
  let headPitch = 0;
  const onScreen = new THREE.Vector3();
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;

    camera.position.set(2.2 * CELL + Math.sin(t * 0.07) * 0.5, 1.6 + Math.sin(t * 0.8) * 0.015, z - 0.15 + Math.sin(t * 0.13) * 0.1);
    // looking a bit to the left keeps her on the free right half of the screen
    camera.rotation.set(-0.03 + Math.sin(t * 0.21) * 0.012, -Math.PI / 2 + (portrait ? 0.02 : 0.24) + Math.sin(t * 0.11) * 0.04, 0);
    camera.updateMatrixWorld();

    monster.root.position.set(camera.position.x + 2.75, 0, z + 0.25);
    const face = Math.atan2(camera.position.x - monster.root.position.x, camera.position.z - monster.root.position.z);

    // where the cursor is relative to her head on the screen
    onScreen.set(monster.root.position.x, 1.65, monster.root.position.z).project(camera);
    const dx = mouse.seen ? THREE.MathUtils.clamp(mouse.x - onScreen.x, -1.3, 1.3) : Math.sin(t * 0.4) * 0.3;
    const dy = mouse.seen ? THREE.MathUtils.clamp(mouse.y - onScreen.y, -1.3, 1.3) : 0;

    alarmT = alarm ? alarmT + dt : 0;
    const speed = alarm ? 20 : 3.2;
    bodyYaw = THREE.MathUtils.damp(bodyYaw, alarm ? 0 : dx * 0.55, speed * (alarm ? 1 : 0.65), dt);
    headYaw = THREE.MathUtils.damp(headYaw, alarm ? 0 : dx * 0.55, speed, dt);
    headPitch = THREE.MathUtils.damp(headPitch, alarm ? 0.06 : -dy * 0.3, speed, dt);

    // convulsions: hard at the moment of the turn, then in short bursts
    const fit = alarm ? Math.max(Math.max(0, 1 - alarmT * 1.6), Math.sin(alarmT * 7.3) > 0.55 ? 0.6 : 0.08) : 0;
    const jerk = () => (Math.random() - 0.5) * fit;
    monster.root.rotation.y = face + bodyYaw + jerk() * 0.16;
    monster.root.position.x += jerk() * 0.05;
    monster.root.position.z += jerk() * 0.06;
    turnHead(headYaw + jerk() * 0.7, headPitch + jerk() * 0.45, jerk() * 0.8);
    monster.update(dt, alarm ? "attack" : "idle");
    // the attack pose leans forward, keep her upright while she stares
    if (alarm) monster.root.rotation.x = -0.14;
    else monster.root.rotation.x = 0;

    const dying = Math.sin(t * 1.7) + Math.sin(t * 3.1) > 1.6 && Math.sin(t * 47) > 0;
    const blink = alarm && Math.sin(t * 31) + Math.sin(t * 13) < -0.2;
    lamp.position.set(monster.root.position.x - 0.55, 2.55, z + 0.3);
    bulb.position.set(monster.root.position.x - 0.2, 2.78, z + 0.3);
    lamp.color.copy(alarm ? RED : PALE);
    (bulb.material as THREE.MeshBasicMaterial).color.copy(alarm ? RED : PALE).multiplyScalar(blink || (dying && !alarm) ? 0.15 : 1);
    lamp.intensity = alarm ? (blink ? 0.6 : 7) : dying ? 0.3 : 2;
    spot.color.setHex(alarm ? 0xff9a80 : 0xffedd0);
    spot.intensity = alarm ? (blink ? 3 : 12) : dying ? 3 : 18;

    if (alarm) {
      pulseT -= dt;
      if (pulseT <= 0) {
        playAlarmPulse(volume);
        pulseT = 1.1;
      }
    } else pulseT = 0;

    world.update(dt, camera.position, doors);
    renderer.render(scene, camera);
  };
  frame();

  return {
    setAlarm: (on) => (alarm = on),
    setVolume: (v) => (volume = v),
    dispose: () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", resize);
      removeEventListener("pointermove", move);
      removeEventListener("pointerdown", move);
      renderer.dispose();
      renderer.forceContextLoss();
      el.remove();
    },
  };
}
