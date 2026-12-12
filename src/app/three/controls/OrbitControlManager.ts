import * as THREE from 'three';

export type CameraMode = 'free' | 'follow' | 'third';
export const CAMERA_DRAG_THRESHOLD = 8;

const FREE_KEYS = ['w', 'a', 's', 'd', ' ', 'control', 'shift'];
const FOLLOW_KEYS = ['w', 'a', 's', 'd', ' ', 'shift'];
/** Paso de zoom de las teclas + y −, equivalente a una muesca de la rueda. */
const KEY_ZOOM_STEP = 120;

/** Cámara libre que mira desde su posición, o cámara orbital del Mii. */
export class OrbitControlManager {
  readonly target = new THREE.Vector3();
  private mode: CameraMode = 'free';
  private readonly freePosition = new THREE.Vector3();
  private readonly freeRotation = new THREE.Quaternion();
  private readonly followOffset = new THREE.Vector3(0, 27, 39.15);
  private readonly initialFollowDistance = this.followOffset.length();
  private followDistance = this.initialFollowDistance;
  private followAzimuth = 0;
  /** Punto que mira la cámara isométrica; WASD lo separa del Mii y Espacio lo recentra. */
  private readonly followFocus = new THREE.Vector3();
  private followDetached = false;
  private followNeedsSnap = false;
  private readonly followPanSpeed = 45;
  private readonly followPanBoost = 2;
  private readonly followMinDistance = 18;
  private readonly followMaxDistance = 100;
  private thirdDistance = 24;
  private thirdAzimuth = 0;
  private thirdPitch = THREE.MathUtils.degToRad(19);
  private thirdNeedsOrientation = false;
  private freeZoom = 1;
  get movementYaw(): number | undefined {
    return this.mode === 'third' ? this.thirdAzimuth : undefined;
  }
  private readonly movement = new THREE.Vector3();
  private readonly viewDirection = new THREE.Vector3();
  private readonly pressedKeys = new Set<string>();
  private readonly moveSpeed = 50;
  private readonly boostMultiplier = 2.5;
  private readonly floorHeight = 1;
  private readonly sensitivity = 0.004;
  private readonly canvas: HTMLCanvasElement;
  private readonly initialTouchAction: string;
  private readonly minPosition: THREE.Vector3;
  private readonly maxPosition: THREE.Vector3;
  private readonly viewDistance: number;
  private yaw = 0;
  private pitch = 0;
  private drag?: { id: number; x: number; y: number; startX: number; startY: number; rotating: boolean };
  /** Dedos sobre la pantalla táctil, para el zoom con pellizco. */
  private readonly touches = new Map<number, { x: number; y: number }>();
  private pinchDistance = 0;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    renderer: THREE.WebGLRenderer,
    panLimit: { x: number; y: number; z: number },
    initialTarget: THREE.Vector3,
  ) {
    this.canvas = renderer.domElement;
    this.initialTouchAction = this.canvas.style.touchAction;
    this.canvas.style.touchAction = 'none';
    this.target.copy(initialTarget);
    this.camera.lookAt(this.target);
    this.viewDistance = this.camera.position.distanceTo(this.target);
    const rotation = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.yaw = rotation.y;
    this.pitch = rotation.x;

    // La vista inicial panorámica queda incluida en la zona libre, aunque
    // esté delante del óvalo. El enfoque puede mirar fuera sin mover la cámara.
    this.minPosition = new THREE.Vector3(-panLimit.x, this.floorHeight, -panLimit.z);
    this.maxPosition = new THREE.Vector3(
      panLimit.x,
      Math.max(panLimit.y, this.camera.position.y + panLimit.y - initialTarget.y),
      Math.max(panLimit.z, this.camera.position.z + 5),
    );

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerEnd);
    this.canvas.addEventListener('pointercancel', this.onPointerEnd);
    this.canvas.addEventListener('lostpointercapture', this.onPointerEnd);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.clearInput);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.touches.size === 2) {
      // Dos dedos: se cancela el giro y empieza el pellizco.
      this.stopDrag();
      this.pinchDistance = this.touchDistance();
      return;
    }
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    // El teclado ignora botones enfocados: el canvas recupera el foco al tocarlo.
    this.canvas.focus({ preventScroll: true });
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, rotating: false };
    this.canvas.setPointerCapture(event.pointerId);
  };

  private onPointerMove = (event: PointerEvent): void => {
    const touch = this.touches.get(event.pointerId);
    if (touch) {
      touch.x = event.clientX;
      touch.y = event.clientY;
    }
    if (this.touches.size >= 2) {
      const distance = this.touchDistance();
      this.zoomBy((this.pinchDistance - distance) * 3);
      this.pinchDistance = distance;
      return;
    }
    if (!this.drag || event.pointerId !== this.drag.id) return;
    if (this.mode !== 'free') {
      // Un clic breve sigue siendo movimiento del Mii; solo los arrastres orbitan.
      if (!this.drag.rotating) {
        if (Math.hypot(event.clientX - this.drag.startX, event.clientY - this.drag.startY) <= CAMERA_DRAG_THRESHOLD) return;
        this.drag.rotating = true;
      }
      if (this.mode === 'third') {
        this.thirdAzimuth -= (event.clientX - this.drag.x) * this.sensitivity;
        this.thirdPitch = THREE.MathUtils.clamp(
          this.thirdPitch + (event.clientY - this.drag.y) * this.sensitivity,
          this.minThirdPitch(), Math.PI / 2 - 0.01,
        );
      } else {
        this.followAzimuth -= (event.clientX - this.drag.x) * this.sensitivity;
      }
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
      this.updatePlayerView();
      return;
    }
    this.yaw -= (event.clientX - this.drag.x) * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch - (event.clientY - this.drag.y) * this.sensitivity,
      -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01,
    );
    this.drag.x = event.clientX;
    this.drag.y = event.clientY;
    // Solo se modifica la orientación: la posición no cambia.
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.updateViewTarget();
  };

  private onPointerEnd = (event: PointerEvent): void => {
    this.touches.delete(event.pointerId);
    if (this.drag?.id === event.pointerId) this.stopDrag();
  };

  private touchDistance(): number {
    const [a, b] = [...this.touches.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  private stopDrag(): void {
    const id = this.drag?.id;
    this.drag = undefined;
    if (id !== undefined && this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
  }

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.canvas.clientHeight : 1;
    // El pellizco del touchpad llega como rueda con ctrlKey y deltas pequeños.
    this.zoomBy(event.deltaY * unit * (event.ctrlKey ? 6 : 1));
  };

  /** Zoom de la cámara activa: rueda, pellizco o teclas + y −. */
  private zoomBy(delta: number): void {
    if (this.mode !== 'free') {
      const scale = Math.exp(delta * 0.0015);
      if (this.mode === 'third') this.thirdDistance = THREE.MathUtils.clamp(this.thirdDistance * scale, 12, 60);
      else this.followDistance = THREE.MathUtils.clamp(this.followDistance * scale, this.followMinDistance, this.followMaxDistance);
      this.updatePlayerView();
      return;
    }
    // Zoom óptico: también funciona si la cámara libre está en un límite.
    this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * Math.exp(-delta * 0.0015), 0.65, 3);
    this.camera.updateProjectionMatrix();
  }

  private updateViewTarget(): void {
    this.camera.getWorldDirection(this.viewDirection);
    this.target.copy(this.camera.position).addScaledVector(this.viewDirection, this.viewDistance);
  }

  private updatePlayerView(): void {
    if (this.mode === 'third') {
      // El ángulo mínimo depende de la distancia y altura del personaje.
      this.thirdPitch = THREE.MathUtils.clamp(this.thirdPitch, this.minThirdPitch(), Math.PI / 2 - 0.01);
      const radius = Math.cos(this.thirdPitch) * this.thirdDistance;
      this.camera.position.set(
        this.target.x + Math.sin(this.thirdAzimuth) * radius,
        Math.max(this.floorHeight, this.target.y + Math.sin(this.thirdPitch) * this.thirdDistance),
        this.target.z + Math.cos(this.thirdAzimuth) * radius,
      );
      this.camera.lookAt(this.target);
      return;
    }
    const scale = this.followDistance / this.initialFollowDistance;
    const radius = this.followOffset.z * scale;
    this.camera.position.set(
      this.target.x + Math.sin(this.followAzimuth) * radius,
      this.target.y + this.followOffset.y * scale,
      this.target.z + Math.cos(this.followAzimuth) * radius,
    );
    this.camera.lookAt(this.target);
  }

  private minThirdPitch(): number {
    return Math.asin(THREE.MathUtils.clamp((this.floorHeight - this.target.y) / this.thirdDistance, -0.999, 0.999));
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable)) return;
    const key = event.key.toLowerCase();
    // Ctrl + tecla queda para los atajos del navegador (incluido Ctrl + / Ctrl −).
    if (event.ctrlKey && key !== 'control' && key !== 'shift') return;
    if (key === '+' || key === '=' || key === '-') {
      event.preventDefault();
      this.zoomBy(key === '-' ? KEY_ZOOM_STEP : -KEY_ZOOM_STEP);
      return;
    }
    // En tercera persona el teclado es del Mii (CharacterController).
    const keys = this.mode === 'free' ? FREE_KEYS : this.mode === 'follow' ? FOLLOW_KEYS : [];
    if (!keys.includes(key)) return;
    event.preventDefault();
    if (this.mode === 'follow' && key === ' ') {
      if (!event.repeat) this.followDetached = false;
      return;
    }
    this.pressedKeys.add(key);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.pressedKeys.delete(event.key.toLowerCase());
  };

  private clearInput = (): void => {
    this.pressedKeys.clear();
    this.touches.clear();
    this.stopDrag();
  };

  setMode(mode: CameraMode): void {
    if (mode === this.mode) return;
    this.clearInput();
    if (this.mode === 'free') {
      this.freePosition.copy(this.camera.position);
      this.freeRotation.copy(this.camera.quaternion);
      this.freeZoom = this.camera.zoom;
    }
    if (mode === 'free') {
      this.camera.position.copy(this.freePosition);
      this.camera.quaternion.copy(this.freeRotation);
      this.camera.zoom = this.freeZoom;
      this.updateViewTarget();
    } else {
      this.camera.zoom = 1;
      if (mode === 'third') this.thirdNeedsOrientation = true;
      if (mode === 'follow') {
        this.followDetached = false;
        this.followNeedsSnap = true;
      }
    }
    this.camera.updateProjectionMatrix();
    this.mode = mode;
  }

  update(delta: number, player?: THREE.Object3D): void {
    if (this.mode === 'follow') {
      this.updateFollow(delta, player);
      return;
    }
    if (this.mode === 'third') {
      if (player) {
        if (this.thirdNeedsOrientation) {
          this.thirdAzimuth = player.rotation.y + Math.PI;
          this.thirdNeedsOrientation = false;
        }
        this.target.set(player.position.x, player.position.y + 5, player.position.z);
        this.updatePlayerView();
      }
      return;
    }

    const { forward, right } = this.planarInput();
    const vertical = Number(this.pressedKeys.has(' ')) - Number(this.pressedKeys.has('control'));
    if (forward || right || vertical) {
      const speed = this.moveSpeed * (this.pressedKeys.has('shift') ? this.boostMultiplier : 1);
      this.setPlanarMovement(forward, right, this.yaw).setY(vertical)
        .normalize().multiplyScalar(speed * Math.min(delta, 0.1));
      this.camera.position.add(this.movement);
    }
    this.camera.position.clamp(this.minPosition, this.maxPosition);
    this.updateViewTarget();
  }

  /**
   * Cámara isométrica: sigue al Mii hasta que WASD la desplaza por la plaza.
   * Espacio la devuelve al Mii con una transición suave.
   */
  private updateFollow(delta: number, player?: THREE.Object3D): void {
    const step = Math.min(delta, 0.1);
    const { forward, right } = this.planarInput();
    if (forward || right) {
      this.followDetached = true;
      // Más lejos, más rápido: así el desplazamiento se siente igual con cualquier zoom.
      const speed = this.followPanSpeed * (this.followDistance / this.initialFollowDistance)
        * (this.pressedKeys.has('shift') ? this.followPanBoost : 1);
      this.setPlanarMovement(forward, right, this.followAzimuth).normalize().multiplyScalar(speed * step);
      this.followFocus.add(this.movement);
      this.followFocus.x = THREE.MathUtils.clamp(this.followFocus.x, this.minPosition.x, this.maxPosition.x);
      this.followFocus.z = THREE.MathUtils.clamp(this.followFocus.z, this.minPosition.z, -this.minPosition.z);
    } else if (!this.followDetached && player) {
      this.movement.set(player.position.x, player.position.y + 6, player.position.z);
      if (this.followNeedsSnap) this.followFocus.copy(this.movement);
      else this.followFocus.lerp(this.movement, 1 - Math.exp(-10 * step));
      this.followNeedsSnap = false;
    }
    this.target.copy(this.followFocus);
    this.updatePlayerView();
  }

  private planarInput(): { forward: number; right: number } {
    return {
      forward: Number(this.pressedKeys.has('w')) - Number(this.pressedKeys.has('s')),
      right: Number(this.pressedKeys.has('d')) - Number(this.pressedKeys.has('a')),
    };
  }

  /** Dirección horizontal de WASD según hacia dónde mira la cámara (yaw). */
  private setPlanarMovement(forward: number, right: number, yaw: number): THREE.Vector3 {
    return this.movement.set(
      right * Math.cos(yaw) - forward * Math.sin(yaw), 0,
      -right * Math.sin(yaw) - forward * Math.cos(yaw),
    );
  }

  dispose(): void {
    this.clearInput();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.clearInput);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerEnd);
    this.canvas.removeEventListener('pointercancel', this.onPointerEnd);
    this.canvas.removeEventListener('lostpointercapture', this.onPointerEnd);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.style.touchAction = this.initialTouchAction;
  }
}
