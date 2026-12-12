import * as THREE from 'three';
import { InputGate } from './InputGate';
import { SocialBubble } from './SocialBubble';

export type AnimationName = 'idle' | 'walk' | 'back' | 'jump';
export const PLAYER_MAP_LIMIT = 40;

interface KeyState {
  w: boolean;
  a: boolean;
  s: boolean;
  d: boolean;
  space: boolean;
  shift: boolean;
}

export class CharacterController {
private enabled = true;


  personaje: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction> = {};
  currentAction?: THREE.AnimationAction;
  currentAnimationName: string = '';
  
  // 🟢 Social Bubble (Burbuja de dibujo)
  public socialBubble?: SocialBubble;

  // movimiento
  velocity = new THREE.Vector3();
  direction = new THREE.Vector3();
  speed = 10; // unidades por segundo
  rotationSpeed = 3;

  // salto
  isJumping = false;
  jumpVelocity = 0;
  jumpForce = 15;
  gravity = -40;

  // input
  keys: KeyState = {
    w: false,
    a: false,
    s: false,
    d: false,
    space: false,
    shift: false,
  };

  // persistent math objects to avoid GC pressure
  private tempVector = new THREE.Vector3();
  private destination?: THREE.Vector3;
  private keyboardEnabled = false;
  private keyboardViewYaw?: number;
  private readonly sprintMultiplier = 1.8;

  /** En tercera persona las teclas se orientan a la cámara, no al cuerpo. */
  setKeyboardViewYaw(yaw?: number): void {
    if ((this.keyboardViewYaw === undefined) !== (yaw === undefined)) this.clearKeys();
    this.keyboardViewYaw = yaw;
  }

  get isWalkingToDestination(): boolean {
    return this.destination !== undefined;
  }

  setDestination(x: number, z: number): void {
    if (!this.isLocal || !this.enabled || !InputGate.enabled || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.destination = new THREE.Vector3(
      THREE.MathUtils.clamp(x, -PLAYER_MAP_LIMIT, PLAYER_MAP_LIMIT), 0,
      THREE.MathUtils.clamp(z, -PLAYER_MAP_LIMIT, PLAYER_MAP_LIMIT),
    );
    this.clearKeys();
  }

  cancelDestination(): void {
    this.destination = undefined;
  }

  setKeyboardEnabled(enabled: boolean): void {
    if (this.keyboardEnabled === enabled) return;
    this.keyboardEnabled = enabled;
    if (!enabled) this.clearKeys();
  }

  private clearKeys = (): void => {
    this.keys = { w: false, a: false, s: false, d: false, space: false, shift: false };
  };

  constructor(
    personaje: THREE.Group,
    animations: THREE.AnimationClip[],
    private domElement: HTMLElement | null,
    private isLocal = false
  ) {
    console.log('🧟 CharacterController creado', this);
    this.personaje = personaje;
    this.mixer = new THREE.AnimationMixer(personaje);

    this.initAnimations(animations);

    if (this.isLocal) {
      this.initListeners();
    }

    // Inicializar burbuja (pero no mostrarla aún)
    this.socialBubble = new SocialBubble();
    this.personaje.parent?.add(this.socialBubble.mesh); // Agregar a la escena (parent del model)
  }

  /* =========================
     ANIMACIONES
  ========================= */

  private initAnimations(clips: THREE.AnimationClip[]) {
    if (!clips || clips.length === 0) {
      console.warn('⚠️ No se recibieron animaciones para el personaje');
      return;
    }
    clips.forEach((clip) => {
      const name = clip.name.toLowerCase();
      this.actions[name] = this.mixer.clipAction(clip);
    });

    this.play('idle');
    this.mixer.update(0); // 🔥 ARRANQUE FORZADO: Evita T-pose al aparecer
  }

  play(name: AnimationName) {
    if (this.currentAnimationName === name) return;

    const next = this.actions[name];
    if (!next) return;

    this.currentAction?.fadeOut(0.3);

    next
      .reset()
      .fadeIn(0.3)
      .play();

    if (name === 'jump') {
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    }

    this.currentAction = next;
    this.currentAnimationName = name;
  }

  /* =========================
     INPUT
  ========================= */

  private initListeners() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.clearKeys);
  }

  disable() {
    this.enabled = false;
    this.clearKeys();
    this.cancelDestination();
  }


  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.clearKeys);
    this.mixer.stopAllAction();
    this.socialBubble?.mesh.removeFromParent();
    this.socialBubble?.dispose();
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.enabled || !InputGate.enabled || !this.keyboardEnabled) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target;
    if (target instanceof HTMLElement && (target.matches('input, textarea, select, button') || target.isContentEditable)) return;
    const key = e.key.toLowerCase();
    if (!['w', 'a', 's', 'd', ' '].includes(key) && !(key === 'shift' && this.keyboardViewYaw !== undefined)) return;
    e.preventDefault();
    if (e.repeat && e.key === ' ') return;
    this.cancelDestination();
    this.setKey(e.key, true);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.setKey(e.key, false);
  };

  private setKey(key: string, pressed: boolean) {
    const k = key.toLowerCase();

    if (k === ' ') {
      this.keys.space = pressed;
      if (pressed && !this.isJumping) {
        this.jump();
      }
      return;
    }

    if (k in this.keys) {
      (this.keys as any)[k] = pressed;
    }
  }

  private jump() {
    if (this.isJumping) return;
    this.isJumping = true;
    this.jumpVelocity = this.jumpForce;
    this.play('jump');
  }

  setSocialBubble(url: string) {
    if (!this.socialBubble) return;
    
    // Asegurarnos que está en la escena principal
    if (this.personaje.parent && !this.socialBubble.mesh.parent) {
        this.personaje.parent.add(this.socialBubble.mesh);
    }
    
    this.socialBubble.show(url);
  }

  update(delta: number) {
    this.mixer.update(delta);
    if (!this.enabled) return;       // ⬅️ CLAVE
    if (!this.isLocal) return;
    if (!InputGate.enabled) {
      this.clearKeys();
      this.cancelDestination();
    }

    // rotación
    if (this.keyboardViewYaw === undefined && this.keys.a) {
      this.personaje.rotation.y += this.rotationSpeed * delta;
    }
    if (this.keyboardViewYaw === undefined && this.keys.d) {
      this.personaje.rotation.y -= this.rotationSpeed * delta;
    }

    // Movimiento hacia un punto de la plaza, sin sobrepasar el destino.
    let walkingToPoint = false;
    if (this.destination) {
      this.tempVector.subVectors(this.destination, this.personaje.position);
      this.tempVector.y = 0;
      const distance = this.tempVector.length();
      if (distance <= 0.05) {
        this.cancelDestination();
      } else {
        this.personaje.rotation.y = Math.atan2(this.tempVector.x, this.tempVector.z);
        const step = Math.min(distance, this.speed * delta);
        this.personaje.position.addScaledVector(this.tempVector, step / distance);
        walkingToPoint = step > 0;
        if (step === distance) this.cancelDestination();
      }
    }

    let walkingWithCamera = false;
    if (this.keyboardViewYaw !== undefined) {
      const forward = Number(this.keys.w) - Number(this.keys.s);
      const right = Number(this.keys.d) - Number(this.keys.a);
      if (forward || right) {
        const yaw = this.keyboardViewYaw;
        this.tempVector.set(
          right * Math.cos(yaw) - forward * Math.sin(yaw), 0,
          -right * Math.sin(yaw) - forward * Math.cos(yaw),
        ).normalize();
        this.personaje.rotation.y = Math.atan2(this.tempVector.x, this.tempVector.z);
        const speed = this.speed * (this.keys.shift ? this.sprintMultiplier : 1);
        this.personaje.position.addScaledVector(this.tempVector, speed * delta);
        walkingWithCamera = true;
      }
    }

    // animaciones
    if (!this.isJumping) {
      if (walkingWithCamera || walkingToPoint || (this.keyboardViewYaw === undefined && this.keys.w)) this.play('walk');
      else if (this.keyboardViewYaw === undefined && this.keys.s) this.play('back');
      else this.play('idle');
      // La animación existente de caminar se acelera sin añadir otro formato de red.
      this.currentAction?.setEffectiveTimeScale(walkingWithCamera && this.keys.shift ? this.sprintMultiplier : 1);
    }

    // movimiento adelante / atrás
    let dir = 0;
    if (this.keys.w) dir = 1;
    if (this.keys.s) dir = -1;

    if (this.keyboardViewYaw === undefined && dir !== 0) {
      this.tempVector.set(0, 0, 1);
      this.tempVector.applyQuaternion(this.personaje.quaternion);
      this.tempVector.y = 0;
      this.tempVector.normalize();
      // Multiplicar por delta para independencia de FPS
      this.tempVector.multiplyScalar(this.speed * dir * delta);
      this.personaje.position.add(this.tempVector);
    }

    // -------------------------------------------------------------------------
    // 🧱 LÍMITES DEL MAPA (MUROS INVISIBLES)
    // -------------------------------------------------------------------------
    const mapLimit = PLAYER_MAP_LIMIT;
    this.personaje.position.x = Math.max(-mapLimit, Math.min(mapLimit, this.personaje.position.x));
    this.personaje.position.z = Math.max(-mapLimit, Math.min(mapLimit, this.personaje.position.z));
    // -------------------------------------------------------------------------

    // salto + gravedad
    if (this.isJumping) {
      this.personaje.position.y += this.jumpVelocity * delta;
      this.jumpVelocity += this.gravity * delta;

      if (this.personaje.position.y <= 0) {
        this.personaje.position.y = 0;
        this.isJumping = false;
        this.play(this.keys.w || this.destination ? 'walk' : 'idle');
      }
    }

    // Actualizar burbuja social
    if (this.socialBubble && this.personaje.parent) {
      // Necesitamos acceso a la cámara. Como el controlador no la tiene, 
      // la pasaremos desde el update global o usaremos una referencia global de Three.
      // Opción B: Si no hay cámara, solo actualizamos posición y MainScenario maneja el lookAt.
      this.socialBubble.mesh.position.set(
        this.personaje.position.x,
        this.personaje.position.y + 11,
        this.personaje.position.z
      );
    }
  } 
}
