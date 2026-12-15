import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ViewerCommand, ViewerEvent, ViewerPin } from './messages';

const colors: Record<ViewerPin['category'], number> = {
  note: 0x2e6f95,
  plumbing: 0x2c8fb5,
  electrical: 0xd9a441,
  structural: 0xc8553d,
  hvac: 0x3f7f68,
  other: 0x817266,
};

const disposeMaterial = (material: THREE.Material) => {
  Object.values(material).forEach((value) => {
    if (value instanceof THREE.Texture) value.dispose();
  });
  material.dispose();
};

const disposeObject = (object: THREE.Object3D) => {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    if (Array.isArray(mesh.material)) mesh.material.forEach(disposeMaterial);
    else if (mesh.material) disposeMaterial(mesh.material);
  });
};

export const createScanViewer = (
  container: HTMLElement,
  emit: (event: ViewerEvent) => void,
) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4efe7);
  const camera = new THREE.PerspectiveCamera(48, 1, 0.001, 100000);
  camera.position.set(2, 2, 2);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.touchAction = 'none';
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.screenSpacePanning = true;
  controls.minDistance = 0.01;
  controls.maxDistance = 100000;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x4c554f, 2.4));
  const key = new THREE.DirectionalLight(0xffffff, 2.1);
  key.position.set(4, 8, 6);
  scene.add(key);

  const modelGroup = new THREE.Group();
  const pinGroup = new THREE.Group();
  scene.add(modelGroup, pinGroup);
  const loader = new GLTFLoader();
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const pinGeometry = new THREE.SphereGeometry(1, 16, 12);
  let mode: 'view' | 'place' = 'view';
  let frameRadius = 1;
  let generation = 0;
  let frame = 0;
  let disposed = false;
  let pointerStart: { x: number; y: number } | null = null;

  const clearChildren = (group: THREE.Group, dispose = true) => {
    [...group.children].forEach((child) => {
      group.remove(child);
      if (dispose) disposeObject(child);
    });
  };
  const clearPins = () => {
    [...pinGroup.children].forEach((child) => {
      pinGroup.remove(child);
      const material = (child as THREE.Mesh).material;
      if (Array.isArray(material)) material.forEach(disposeMaterial);
      else if (material) disposeMaterial(material);
    });
    container.dataset.pinCount = '0';
  };

  const resize = () => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  const autoFrame = (root: THREE.Object3D) => {
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty())
      throw new Error('The GLB does not contain visible geometry.');
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    frameRadius = Math.max(sphere.radius, 0.01);
    const distance =
      frameRadius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.near = Math.max(frameRadius / 10000, 0.001);
    camera.far = Math.max(distance * 20, 100);
    camera.updateProjectionMatrix();
    controls.target.copy(sphere.center);
    camera.position
      .copy(sphere.center)
      .add(
        new THREE.Vector3(1, 0.75, 1)
          .normalize()
          .multiplyScalar(distance * 1.15),
      );
    controls.minDistance = frameRadius * 0.02;
    controls.maxDistance = frameRadius * 30;
    controls.update();
  };

  const loadModel = (url: string) => {
    const current = ++generation;
    clearChildren(modelGroup);
    loader.load(
      url,
      (gltf) => {
        if (disposed || current !== generation) {
          disposeObject(gltf.scene);
          return;
        }
        modelGroup.add(gltf.scene);
        try {
          autoFrame(gltf.scene);
          container.dataset.modelLoaded = 'true';
          emit({ type: 'ready', modelLoaded: true });
        } catch (error) {
          emit({
            type: 'error',
            message:
              error instanceof Error
                ? error.message
                : 'Could not frame this scan.',
          });
        }
      },
      undefined,
      (error) => {
        if (current !== generation) return;
        emit({
          type: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'Could not load this GLB scan.',
        });
      },
    );
  };

  const setPins = (pins: ViewerPin[]) => {
    clearPins();
    pins.forEach((pin) => {
      const material = new THREE.MeshBasicMaterial({
        color: colors[pin.category],
        depthTest: true,
      });
      const mesh = new THREE.Mesh(pinGeometry, material);
      mesh.position.set(pin.position.x, pin.position.y, pin.position.z);
      mesh.userData.pinId = pin.id;
      mesh.renderOrder = 10;
      pinGroup.add(mesh);
    });
    container.dataset.pinCount = String(pins.length);
  };

  const focusPin = (id: string) => {
    const pin = pinGroup.children.find((child) => child.userData.pinId === id);
    if (!pin) return;
    const direction = camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(pin.position);
    camera.position
      .copy(pin.position)
      .add(direction.multiplyScalar(Math.max(frameRadius * 0.35, 0.3)));
    controls.update();
    container.dataset.focusedPin = id;
  };

  const eventPointer = (event: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
  };

  const onPointerDown = (event: PointerEvent) => {
    pointerStart = { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: PointerEvent) => {
    if (
      !pointerStart ||
      Math.hypot(
        event.clientX - pointerStart.x,
        event.clientY - pointerStart.y,
      ) > 6
    )
      return;
    eventPointer(event);
    const hitPin = raycaster.intersectObjects(pinGroup.children, false)[0];
    if (hitPin) {
      emit({ type: 'tapPin', id: hitPin.object.userData.pinId as string });
      return;
    }
    if (mode !== 'place') return;
    const hit = raycaster.intersectObjects(modelGroup.children, true)[0];
    if (!hit?.face) return;
    const normal = hit.face.normal
      .clone()
      .transformDirection(hit.object.matrixWorld);
    emit({
      type: 'tapSurface',
      position: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
      normal: { x: normal.x, y: normal.y, z: normal.z },
    });
  };
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);

  const handle = (command: ViewerCommand) => {
    if (command.type === 'loadModel') loadModel(command.url);
    if (command.type === 'setPins') setPins(command.pins);
    if (command.type === 'focusPin') focusPin(command.id);
    if (command.type === 'setMode') mode = command.mode;
  };

  const animate = () => {
    if (disposed) return;
    frame = requestAnimationFrame(animate);
    controls.update();
    const height = Math.max(renderer.domElement.clientHeight, 1);
    const radians = THREE.MathUtils.degToRad(camera.fov);
    pinGroup.children.forEach((pin) => {
      const distance = camera.position.distanceTo(pin.position);
      const worldPerPixel = (2 * distance * Math.tan(radians / 2)) / height;
      pin.scale.setScalar(Math.max(worldPerPixel * 7, frameRadius * 0.001));
    });
    renderer.render(scene, camera);
  };
  animate();
  queueMicrotask(() => emit({ type: 'ready' }));

  return {
    handle,
    dispose: () => {
      disposed = true;
      generation += 1;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      clearChildren(modelGroup);
      clearPins();
      pinGeometry.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
};
