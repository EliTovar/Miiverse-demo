// three/multiplayer/MultiplayerManager.ts
import * as THREE from 'three';
import { Socket } from 'socket.io-client';
import { CharacterController, AnimationName } from '../characters/character-controller';
import { loadCharacter, LoadedCharacter } from '../loaders/character-loader';
import { loadSavedAppearance, parseAppearance } from '../loaders/mii-appearance-storage';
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
  private confirmedPlayer?: NetworkPlayer;
  private localRequest?: symbol;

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

    this.registerEvents();
    this.requestRoster();
  }

  /* =========================
     SOCKET EVENTS
  ========================= */

  private requestRoster = (): void => {
    if (!this.disposed && this.socket.connected) this.socket.emit('request-current-players');
  };

  private onDisconnect = (): void => {
    this.disposeLocalPlayer();
    for (const id of this.requestedAvatars.keys()) this.removeRemotePlayer(id);
    for (const id of this.remotePlayers.keys()) this.removeRemotePlayer(id);
    this.pendingUpdates.clear();
  };

  private registerEvents() {
    this.socket.on('connect', this.requestRoster);
    this.socket.on('disconnect', this.onDisconnect);
    this.socket.on('current-players', (players: NetworkPlayer[]) => {
      const active = new Set(players.map(player => player.id));
      for (const id of this.requestedAvatars.keys()) if (!active.has(id)) this.removeRemotePlayer(id);
      for (const player of players) {
        if (player.id === this.socket.id) {
          if (this.mode === 'player') {
            this.confirmedPlayer = player;
            void this.spawnLocalPlayer(player);
          }
        } else {
          void this.addRemotePlayer(player);
          this.updateRemotePlayer(player);
        }
      }
    });

    this.socket.on('player-joined', (player: NetworkPlayer) => {
      if (player.id !== this.socket.id) void this.addRemotePlayer(player);
    });

    this.socket.on('player-avatar-changed', (player: NetworkPlayer) => {
      if (player.id === this.socket.id) this.confirmedPlayer = player;
      else void this.addRemotePlayer(player);
    });

    this.socket.on('player-left', (id: string) => {
      if (id === this.socket.id) this.disposeLocalPlayer();
      else this.removeRemotePlayer(id);
    });

    this.socket.on('player-moved', (data: NetworkPlayer) => {
      if (data.id !== this.socket.id) this.updateRemotePlayer(data);
    });

    this.socket.on('player-posted', (data: { id: string, drawing_url: string }) => {
      if (data.id !== this.socket.id) this.remotePlayers.get(data.id)?.controller.setSocialBubble(data.drawing_url);
    });
  }

  setMode(mode: ClientMode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.disposeLocalPlayer();
    this.requestRoster();
  }

  /** No crea un personaje hasta que el servidor confirme su registro. */
  private async spawnLocalPlayer(player: NetworkPlayer) {
    if (this.mode !== 'player' || !this.socket.connected || player.id !== this.socket.id || this.localPlayer || this.localRequest) return;
    const request = Symbol();
    this.localRequest = request;
    try {
      const { model, animations } = await loadPlayableMii(player.avatar)
        ?? await loadCharacter(parseAppearance(player.appearance) ?? loadSavedAppearance());
      if (this.disposed || this.mode !== 'player' || this.localRequest !== request || !this.socket.connected || player.id !== this.socket.id) {
        disposePlayableMii(model);
        return;
      }
      const latest = this.confirmedPlayer ?? player;
      model.position.set(latest.position.x, latest.position.y, latest.position.z);
      model.rotation.y = latest.rotation?.y ?? 0;
      this.scene.add(model);
      this.localPlayer = model;
      InputGate.enabled = true;
      this.localController = new CharacterController(model, animations, document.body, true);
    } catch (error) {
      console.error('No se pudo cargar el personaje local.', error);
    } finally {
      if (this.localRequest === request) this.localRequest = undefined;
    }
  }

  dispose() {
    this.disposed = true;
    this.onDisconnect();
    this.socket.off('current-players');
    this.socket.off('player-joined');
    this.socket.off('player-avatar-changed');
    this.socket.off('player-left');
    this.socket.off('player-moved');
    this.socket.off('player-posted');
    this.socket.off('connect', this.requestRoster);
    this.socket.off('disconnect', this.onDisconnect);
    this.mode = 'spectator';
  }

  private disposeLocalPlayer() {
    InputGate.enabled = false;
    this.confirmedPlayer = undefined;
    this.localRequest = undefined;
    this.lastSent = undefined;
    this.lastSendTime = 0;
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
    const stillCurrent = () => this.loadingRemotes.get(id) === request
      && this.requestedAvatars.has(id)
      && lookKey(this.requestedAvatars.get(id)!) === avatarKey;

    try {
      const appearance = parseAppearance(player.appearance);
      // Mostrar primero un maniquí mientras se genera el Mii personalizado.
      if (!this.remotePlayers.has(id) && (player.avatar || appearance)) {
        try {
          const placeholder = await loadCharacter();
          if (!stillCurrent()) { disposePlayableMii(placeholder.model); return; }
          this.installRemote(player, placeholder, 'loading:' + avatarKey);
        } catch (error) {
          console.warn('No se pudo cargar el maniquí provisional.', error);
        }
      }

      let loaded = await loadPlayableMii(player.avatar);
      if (!stillCurrent()) {
        if (loaded) disposePlayableMii(loaded.model);
        return;
      }
      if (!loaded && appearance) loaded = await loadCharacter(appearance);
      if (!loaded) {
        const fallback = this.remotePlayers.get(id);
        if (fallback?.avatarKey === 'loading:' + avatarKey) {
          fallback.avatarKey = avatarKey;
          return;
        }
        loaded = await loadCharacter();
      }
      if (!stillCurrent()) { disposePlayableMii(loaded.model); return; }
      this.installRemote(player, loaded, avatarKey);
    } catch (error) {
      // Si falla el modelo personalizado, conservar el maniquí visible.
      const fallback = this.remotePlayers.get(id);
      if (fallback?.avatarKey === 'loading:' + avatarKey) fallback.avatarKey = avatarKey;
      console.error('No se pudo cargar el personaje remoto.', error);
    } finally {
      if (this.loadingRemotes.get(id) === request) {
        this.loadingRemotes.delete(id);
        const next = this.requestedAvatars.get(id);
        if (next && lookKey(next) !== avatarKey) void this.addRemotePlayer(next);
      }
    }
  }

  private installRemote(player: NetworkPlayer, loaded: LoadedCharacter, avatarKey: string): void {
    const { model, animations } = loaded;
    const id = player.id;
    const previous = this.remotePlayers.get(id);
    const latest = this.pendingUpdates.get(id) ?? this.requestedAvatars.get(id) ?? player;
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
      username: player.username,
      avatarKey,
      targetPosition: previous?.targetPosition ?? model.position.clone(),
      targetRotationY: previous?.targetRotationY ?? model.rotation.y,
      targetAnimation,
    });
    this.pendingUpdates.delete(id);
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
    if (this.mode !== 'player' || !this.socket.connected || this.confirmedPlayer?.id !== this.socket.id) return;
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
