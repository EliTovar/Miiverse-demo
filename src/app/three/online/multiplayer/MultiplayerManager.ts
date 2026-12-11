// three/multiplayer/MultiplayerManager.ts
import * as THREE from 'three';
import { Socket } from 'socket.io-client';
import { CharacterController, AnimationName } from '../characters/character-controller';
import { loadCharacter } from '../loaders/character-loader';
import { loadSavedAppearance, parseAppearance } from '../loaders/mii-appearance-storage';
import { isDevMode } from '@angular/core';
import { disposePlayableMii, loadPlayableMii, PlayableMii } from '../loaders/playable-mii';
import { InputGate } from '../characters/InputGate';

type ClientMode = 'spectator' | 'player';

interface NetworkPlayer {
  id: string;
  username: string;
  position: { x: number; y: number; z: number };
  rotation: { y: number };
  animation?: AnimationName;
  avatar?: PlayableMii;
  /** Mii del editor por piezas guardado en la cuenta (se usa si no hay `avatar`). */
  appearance?: unknown;
}

/** Identifica el aspecto de un jugador para saber si hay que volver a cargar su modelo. */
function lookKey(player: NetworkPlayer): string {
  return JSON.stringify([player.avatar ?? null, player.appearance ?? null]);
}

interface RemotePlayer {
  mesh: THREE.Group;
  controller: CharacterController;
  username: string;
  avatarKey: string;
  targetPosition?: THREE.Vector3;
  targetRotationY?: number;
  targetAnimation?: AnimationName;
}

export class MultiplayerManager {
  private socket: Socket;
  private scene: THREE.Scene;

  private mode: ClientMode;

  localController?: CharacterController;
  localPlayer?: THREE.Group;
  private initialLocalPosition?: THREE.Vector3;
  private initialLocalRotationY?: number;
  private localAvatar?: PlayableMii;
  private localAppearance?: unknown;
  private spawningLocal = false;

  private resolveSync!: () => void;
  private syncPromise: Promise<void>;

  private pendingUpdates = new Map<string, NetworkPlayer>();
  private loadingRemotes = new Map<string, symbol>();
  private requestedAvatars = new Map<string, NetworkPlayer>();
  private disposed = false;
  private lastSendTime = 0;
  private readonly SEND_INTERVAL = 33; // como máximo 30 envíos por segundo mientras el jugador se mueve
  /** Si el jugador está quieto, se envía igualmente cada segundo ("sigo aquí"), así el servidor guarda su última posición. */
  private readonly IDLE_SEND_INTERVAL = 1000;
  /** Último estado enviado, para no repetir mensajes idénticos 30 veces por segundo. */
  private lastSent?: { x: number; y: number; z: number; rotY: number; animation: string };

  remotePlayers = new Map<string, RemotePlayer>();

  constructor(
    socket: Socket,
    scene: THREE.Scene,
    mode: ClientMode
  ) {
    this.socket = socket;
    this.scene = scene;
    this.mode = mode;

    this.syncPromise = this.waitForPlayer();

    this.registerEvents();

    this.socket.emit('request-current-players');
  }

  /* =========================
     SOCKET EVENTS
  ========================= */

  private registerEvents() {
    this.socket.on('current-players', (players: NetworkPlayer[]) => {
      console.log('📡 Jugadores actuales recibidos:', players.length);
      players.forEach((p) => {
        if (this.mode === 'player' && p.id === this.socket.id) {
          // Capturar posición inicial desde persistencia del servidor
          this.initialLocalPosition = new THREE.Vector3(p.position.x, p.position.y, p.position.z);
          this.initialLocalRotationY = p.rotation.y;
          this.localAvatar = p.avatar;
          this.localAppearance = p.appearance;
          this.resolveSync();
          return;
        }
        this.addRemotePlayer(p);
      });
      if (this.mode === 'spectator') this.resolveSync();
    });

    this.socket.on('player-joined', (player: NetworkPlayer) => {
      console.log('📡 Nuevo jugador unido:', player.username, player.id);
      if (this.mode === 'player' && player.id === this.socket.id) return;
      this.addRemotePlayer(player);
    });

    this.socket.on('player-avatar-changed', (player: NetworkPlayer) => {
      if (player.id === this.socket.id) {
        this.localAvatar = player.avatar;
        this.localAppearance = player.appearance;
      } else void this.addRemotePlayer(player);
    });

    this.socket.on('player-left', (id: string) => {
      if (id === this.socket.id) {
        console.log('🧹 Soy yo, eliminando jugador local');
        this.disposeLocalPlayer();
        return;
      }
      this.removeRemotePlayer(id);
    });

    this.socket.on('player-moved', (data: NetworkPlayer) => {
      if (data.id === this.socket.id) return;
      this.updateRemotePlayer(data);
    });

    this.socket.on('player-posted', (data: { id: string, drawing_url: string }) => {
      console.log('📡 Jugador publicó dibujo:', data.id);
      if (data.id === this.socket.id) return;
      
      const remote = this.remotePlayers.get(data.id);
      if (remote) {
        remote.controller.setSocialBubble(data.drawing_url);
      }
    });
  }

  private waitForPlayer() {
    return new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 3000);
      this.resolveSync = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  setMode(mode: ClientMode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.localAvatar = undefined;
    this.localAppearance = undefined;
    this.initialLocalPosition = undefined;
    this.initialLocalRotationY = undefined;
    this.resolveSync();
    if (mode === 'player') {
      this.syncPromise = this.waitForPlayer();
      this.socket.emit('request-current-players');
    }
  }

  /* =========================
     LOCAL PLAYER
  ========================= */

  async spawnLocalPlayer() {
    if (this.mode !== 'player') return;
    if (this.localPlayer || this.localController || this.spawningLocal) {
      console.warn('⚠️ Local player already spawned, skipping...');
      return;
    }

    InputGate.enabled = true;
    this.spawningLocal = true;

    await this.syncPromise;

    console.log('🚀 Escena iniciada');
    try {
      const { model, animations } = await loadPlayableMii(this.localAvatar)
        ?? await loadCharacter(isDevMode() ? null : parseAppearance(this.localAppearance) ?? loadSavedAppearance());
      if (this.disposed || this.mode !== 'player') {
        disposePlayableMii(model);
        return;
      }

      // 1. Aplicar posición inicial persistente ANTES de dar de alta al jugador
      if (this.initialLocalPosition) {
        model.position.copy(this.initialLocalPosition);
      }
      if (typeof this.initialLocalRotationY === 'number') {
        model.rotation.y = this.initialLocalRotationY;
      }

      // 2. Añadir a la escena
      this.scene.add(model);

      // 3. REGISTRAR EL PLAYER (solo ahora sendUpdates podrá verlo con su posición correcta)
      this.localPlayer = model;

      this.localController = new CharacterController(
        model,
        animations,
        document.body,
        true
      );
    } catch (e) {
      console.error('❌ No se pudo cargar el personaje', e);
    } finally {
      this.spawningLocal = false;
    }
  }

  dispose() {
    console.log('☠️ CharacterController dispose', this);
    InputGate.enabled = false;

    this.disposed = true;
    this.loadingRemotes.clear();
    this.requestedAvatars.clear();
    this.pendingUpdates.clear();

    if (this.localController) {
      this.localController.disable();
      this.localController.dispose(); // quita sus listeners de teclado de window
      this.localController = undefined;
    }

    if (this.localPlayer) {
      this.scene.remove(this.localPlayer);
      disposePlayableMii(this.localPlayer);
      this.localPlayer = undefined;
    }

    this.remotePlayers.forEach((_, id) => this.removeRemotePlayer(id));

    this.socket.off('current-players');
    this.socket.off('player-joined');
    this.socket.off('player-avatar-changed');
    this.socket.off('player-left');
    this.socket.off('player-moved');
    this.socket.off('player-posted');

    this.mode = 'spectator';
    this.localAvatar = undefined;
    this.localAppearance = undefined;
    this.initialLocalPosition = undefined;
    this.initialLocalRotationY = undefined;
  }

  public disposeLocalPlayer() {
    InputGate.enabled = false;

    if (this.localController) {
      this.localController.disable();
      this.localController.dispose();
      this.localController = undefined;
    }

    if (this.localPlayer) {
      this.scene.remove(this.localPlayer);
      disposePlayableMii(this.localPlayer);
      this.localPlayer = undefined;
    }

    this.mode = 'spectator';
  }

  /* =========================
     REMOTE PLAYERS
  ========================= */

  private async addRemotePlayer(player: NetworkPlayer) {
    if (this.disposed || player.id === this.socket.id) return;
    const id = player.id;
    this.requestedAvatars.set(id, player);
    const avatarKey = lookKey(player);
    if (this.remotePlayers.get(id)?.avatarKey === avatarKey || this.loadingRemotes.has(id)) return;

    const request = Symbol();
    this.loadingRemotes.set(id, request);
    try {
      const { model, animations } = await loadPlayableMii(player.avatar)
        ?? await loadCharacter(parseAppearance(player.appearance));
      const requested = this.requestedAvatars.get(id);
      if (this.loadingRemotes.get(id) !== request || !requested || lookKey(requested) !== avatarKey) {
        disposePlayableMii(model);
        return;
      }

      const previous = this.remotePlayers.get(id);
      const latest = this.pendingUpdates.get(id) ?? requested;
      model.position.set(latest.position.x, latest.position.y, latest.position.z);
      model.rotation.y = latest.rotation?.y ?? 0;
      if (previous) {
        model.position.copy(previous.mesh.position);
        model.rotation.copy(previous.mesh.rotation);
        this.scene.remove(previous.mesh);
        previous.controller.dispose();
        disposePlayableMii(previous.mesh);
      }
      this.scene.add(model);

      const controller = new CharacterController(model, animations, null, false);
      const targetAnimation = previous?.targetAnimation ?? latest.animation;
      if (targetAnimation) controller.play(targetAnimation);

      this.remotePlayers.set(id, {
        mesh: model,
        controller,
        username: latest.username,
        avatarKey,
        targetPosition: previous?.targetPosition ?? model.position.clone(),
        targetRotationY: previous?.targetRotationY ?? model.rotation.y,
        targetAnimation,
      });
      this.pendingUpdates.delete(id);
    } catch (error) {
      console.error('No se pudo cargar el personaje remoto.', error);
    } finally {
      if (this.loadingRemotes.get(id) === request) {
        this.loadingRemotes.delete(id);
        const next = this.requestedAvatars.get(id);
        if (next && lookKey(next) !== avatarKey) void this.addRemotePlayer(next);
      }
    }
  }

  private updateRemotePlayer(data: NetworkPlayer) {
    const remote = this.remotePlayers.get(data.id);
    
    if (!remote) {
      if (this.loadingRemotes.has(data.id)) {
        this.pendingUpdates.set(data.id, data);
      }
      return;
    }

    remote.targetPosition?.set(
      data.position.x,
      data.position.y,
      data.position.z
    );

    if (typeof data.rotation?.y === 'number') {
      remote.targetRotationY = data.rotation.y;
    }

    if (data.animation) {
      remote.targetAnimation = data.animation;
    }
  }

  /* =========================
     UPDATE LOOP
  ========================= */

  private readonly POSITION_THRESHOLD = 0.001;
  private readonly ROTATION_THRESHOLD = 0.001;

  update(dt: number) {
    const clampedDt = Math.min(dt, 0.1); 

    if (this.localController && this.localPlayer) {
      this.localController.update(clampedDt);
    }

    const LERP_FACTOR = 1 - Math.exp(-35 * clampedDt); 

    this.remotePlayers.forEach((remote) => {
      remote.controller.update(clampedDt);

      if (remote.targetPosition) {
        const distSq = remote.mesh.position.distanceToSquared(remote.targetPosition);
        
        if (distSq > 25) { 
          remote.mesh.position.copy(remote.targetPosition);
        } else if (distSq > this.POSITION_THRESHOLD) {
          remote.mesh.position.lerp(remote.targetPosition, LERP_FACTOR);
        } else {
          remote.mesh.position.copy(remote.targetPosition);
        }
      }

      if (typeof remote.targetRotationY === 'number') {
        const currentRot = remote.mesh.rotation.y;
        let diff = remote.targetRotationY - currentRot;
        
        while (diff < -Math.PI) diff += Math.PI * 2;
        while (diff > Math.PI) diff -= Math.PI * 2;

        if (Math.abs(diff) > this.ROTATION_THRESHOLD) {
          remote.mesh.rotation.y += diff * LERP_FACTOR;
        } else {
          remote.mesh.rotation.y = remote.targetRotationY;
        }
      }

      if (
        remote.targetAnimation &&
        remote.controller.currentAnimationName !== remote.targetAnimation
      ) {
        remote.controller.play(remote.targetAnimation);
      }
    });
  }

  /* =========================
     NETWORK SYNC
  ========================= */

  sendUpdates(time: number) {
    if (this.mode !== 'player') return;
    if (!this.localController || !this.localPlayer) return;

    const elapsed = time - this.lastSendTime;
    if (elapsed < this.SEND_INTERVAL) return;

    const { x, y, z } = this.localPlayer.position;
    const rotY = this.localPlayer.rotation.y;
    const animation = this.localController.currentAnimationName;

    // Quieto y sin cambio de animación: no hace falta avisar a nadie salvo el "sigo aquí".
    const last = this.lastSent;
    const unchanged =
      last !== undefined &&
      last.animation === animation &&
      Math.abs(last.x - x) < this.POSITION_THRESHOLD &&
      Math.abs(last.y - y) < this.POSITION_THRESHOLD &&
      Math.abs(last.z - z) < this.POSITION_THRESHOLD &&
      Math.abs(last.rotY - rotY) < this.ROTATION_THRESHOLD;
    if (unchanged && elapsed < this.IDLE_SEND_INTERVAL) return;

    this.lastSendTime = time;
    this.lastSent = { x, y, z, rotY, animation };

    this.socket.emit('update-position', {
      position: { x, y, z },
      rotation: { y: rotY },
      animation,
    });
  }

  /* =========================
     CLEANUP
  ========================= */

  private removeRemotePlayer(id: string) {
    this.requestedAvatars.delete(id);
    this.loadingRemotes.delete(id);
    this.pendingUpdates.delete(id);
    const remote = this.remotePlayers.get(id);
    if (!remote) return;

    this.scene.remove(remote.mesh);
    remote.controller.dispose?.();
    disposePlayableMii(remote.mesh);
    this.remotePlayers.delete(id);
  }
}
