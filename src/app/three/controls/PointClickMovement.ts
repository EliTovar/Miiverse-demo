import * as THREE from 'three';
import { CharacterController, PLAYER_MAP_LIMIT } from '../online/characters/character-controller';
import { CAMERA_DRAG_THRESHOLD } from './OrbitControlManager';

/**
 * Convierte un clic/tap en el suelo en un destino del jugador local.
 * Con ratón muestra antes un anillo de vista previa donde caminará el Mii.
 */
export class PointClickMovement {
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hit = new THREE.Vector3();
  private readonly marker: THREE.Mesh;
  private readonly preview: THREE.Mesh;
  private press?: { id: number; x: number; y: number; dragged: boolean };
  /** Última posición del ratón sobre el canvas; se reutiliza si la cámara se mueve. */
  private hover?: { x: number; y: number };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: THREE.Camera,
    scene: THREE.Scene,
    private readonly controller: () => CharacterController | undefined,
  ) {
    this.marker = this.createRing(0x30ad83, 1);
    this.preview = this.createRing(0xffffff, 0.75);
    scene.add(this.marker, this.preview);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('pointerleave', this.onLeave);
  }

  private createRing(color: number, opacity: number): THREE.Mesh {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 1.1, 32),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthWrite: false, transparent: opacity < 1, opacity }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.visible = false;
    return ring;
  }

  private onDown = (event: PointerEvent) => {
    // Un segundo dedo es un pellizco (zoom), nunca un clic para caminar.
    if (!event.isPrimary) {
      this.press = undefined;
      return;
    }
    if (event.button !== 0 || !this.controller()) return;
    this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false };
  };

  private onMove = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') this.hover = { x: event.clientX, y: event.clientY };
    if (this.press?.id === event.pointerId && Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > CAMERA_DRAG_THRESHOLD) {
      this.press.dragged = true;
    }
  };

  private onCancel = () => { this.press = undefined; };

  private onLeave = () => { this.hover = undefined; };

  private onUp = (event: PointerEvent) => {
    const press = this.press;
    this.press = undefined;
    const controller = this.controller();
    if (!press || !controller || press.dragged || press.id !== event.pointerId || Math.hypot(event.clientX - press.x, event.clientY - press.y) > CAMERA_DRAG_THRESHOLD) return;
    if (!this.pickDestination(event.clientX, event.clientY, controller)) return;
    controller.setDestination(this.hit.x, this.hit.z);
    this.marker.position.set(this.hit.x, 0.08, this.hit.z);
    this.marker.visible = controller.isWalkingToDestination;
  };

  /**
   * Proyecta el puntero sobre el suelo. Si cae fuera de la zona caminable,
   * el destino se recorta sobre la línea Mii → clic: el Mii camina en la
   * dirección pulsada y se detiene en el borde, en vez de desviarse.
   */
  private pickDestination(clientX: number, clientY: number, controller: CharacterController): boolean {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    this.camera.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (!this.raycaster.ray.intersectPlane(this.ground, this.hit)) return false;

    const from = controller.personaje.position;
    let t = 1;
    for (const axis of ['x', 'z'] as const) {
      const distance = this.hit[axis] - from[axis];
      if (Math.abs(this.hit[axis]) > PLAYER_MAP_LIMIT && distance !== 0) {
        t = Math.min(t, (Math.sign(distance) * PLAYER_MAP_LIMIT - from[axis]) / distance);
      }
    }
    this.hit.set(
      THREE.MathUtils.clamp(from.x + (this.hit.x - from.x) * Math.max(0, t), -PLAYER_MAP_LIMIT, PLAYER_MAP_LIMIT),
      0,
      THREE.MathUtils.clamp(from.z + (this.hit.z - from.z) * Math.max(0, t), -PLAYER_MAP_LIMIT, PLAYER_MAP_LIMIT),
    );
    return true;
  }

  update(): void {
    const controller = this.controller();
    if (!controller?.isWalkingToDestination) this.marker.visible = false;
    // La vista previa se recalcula cada fotograma: la cámara puede moverse con WASD.
    const hover = this.hover;
    const showPreview = !!controller && !!hover && !this.press?.dragged
      && this.pickDestination(hover.x, hover.y, controller);
    this.preview.visible = showPreview;
    if (showPreview) this.preview.position.set(this.hit.x, 0.07, this.hit.z);
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onCancel);
    this.canvas.removeEventListener('pointerleave', this.onLeave);
    for (const ring of [this.marker, this.preview]) {
      ring.removeFromParent();
      ring.geometry.dispose();
      (ring.material as THREE.Material).dispose();
    }
  }
}
