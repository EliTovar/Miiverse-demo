import { isDevMode } from '@angular/core';
import { Box3, Group, Material, Mesh, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { LoadedCharacter } from './character-loader';

export interface PlayableMii {
  studio: string;
  parts: number[];
}

function isPlayableMii(value: unknown): value is PlayableMii {
  const avatar = value as Partial<PlayableMii> | null;
  return typeof avatar?.studio === 'string' && /^[a-f0-9]{92}$/i.test(avatar.studio)
    && Array.isArray(avatar.parts) && avatar.parts.length === 9
    && avatar.parts.every(part => Number.isInteger(part) && part >= -1 && part <= 255);
}

function canRenderMii(): boolean {
  return isDevMode();
}

export function loadSavedPlayableMii(): PlayableMii | undefined {
  if (!canRenderMii()) return;
  try {
    const appearance: unknown = JSON.parse(localStorage.getItem('miiverse-playable-mii') ?? 'null');
    if (isPlayableMii(appearance)) return appearance;
  } catch (error) {
    console.warn('No se pudo leer la apariencia de Mi Mii.', error);
  }
  return undefined;
}

const loader = new GLTFLoader();
const models = new Map<string, Promise<ArrayBuffer>>();
let rendering: Promise<unknown> = Promise.resolve();
let frame: HTMLIFrameElement | undefined;
let nextId = 0;

function requestModel(avatar: PlayableMii): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const starting = !frame;
    const renderer = frame ?? document.createElement('iframe');
    const timeout = window.setTimeout(() => {
      cleanup();
      renderer.remove();
      frame = undefined;
      reject(new Error('Mii Creator tardó demasiado en preparar el personaje.'));
    }, 15000);

    function cleanup() {
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
    }

    function send() {
      renderer.contentWindow?.postMessage({ type: 'miiverse:model-request', id, avatar }, location.origin);
    }

    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== renderer.contentWindow) return;
      if (event.data?.type === 'miiverse:model-ready') send();
      if (event.data?.type !== 'miiverse:model-result' || event.data.id !== id) return;
      cleanup();
      if (event.data.model instanceof ArrayBuffer) resolve(event.data.model);
      else reject(new Error(typeof event.data.error === 'string' ? event.data.error : 'Mii Creator no pudo preparar el personaje.'));
    }

    window.addEventListener('message', receive);
    if (!starting) {
      send();
      return;
    }
    renderer.title = 'Preparación de avatares';
    renderer.src = new URL('mii-creator/index.html?miiverse-renderer', document.baseURI).href;
    renderer.setAttribute('aria-hidden', 'true');
    Object.assign(renderer.style, { position: 'fixed', left: '-400px', width: '256px', height: '256px' });
    renderer.tabIndex = -1;
    frame = renderer;
    document.body.append(renderer);
  });
}

export async function loadPlayableMii(avatar: unknown): Promise<LoadedCharacter | undefined> {
  if (!canRenderMii() || !isPlayableMii(avatar)) return;

  const key = JSON.stringify(avatar);
  let binary = models.get(key);
  if (!binary) {
    binary = rendering.then(() => requestModel(avatar));
    rendering = binary.catch(() => undefined);
    models.set(key, binary);
    if (models.size > 12) models.delete(models.keys().next().value!);
  }

  try {
    const { scene, animations } = await loader.parseAsync(await binary, '');
    const bounds = new Box3().setFromObject(scene);
    const height = bounds.getSize(new Vector3()).y;
    if (!Number.isFinite(height) || height <= 0) throw new Error('El modelo no tiene un tamaño válido.');
    const scale = 10 / height;
    scene.position.y -= bounds.min.y * scale;
    scene.scale.multiplyScalar(scale);
    const model = new Group();
    model.userData['playableMii'] = true;
    model.add(scene);
    return { model, animations };
  } catch (error) {
    models.delete(key);
    console.warn('Se usará el personaje de respaldo.', error);
    return undefined;
  }
}

/** Los recursos del GLB son propios, a diferencia de las piezas del maniquí. */
export function disposePlayableMii(model: Group) {
  if (!model.userData['playableMii']) return;
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  model.traverse(object => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    }
  });
  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
}
