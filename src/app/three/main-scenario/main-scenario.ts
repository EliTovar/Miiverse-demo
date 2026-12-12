import { Component, ElementRef, ViewChild, AfterViewInit, OnDestroy, NgZone, effect, signal } from '@angular/core';
import * as THREE from 'three';
import { Subscription } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { Socket } from 'socket.io-client';
import { API_CONFIG } from '../../core/config/api.config';

import { SceneManager } from '../core/SceneManager';
import { RendererManager } from '../core/RendererManager';
import { CameraManager } from '../core/CameraManager';
import { LoopManager } from '../core/LoopManager';
import { ResizeManager } from '../core/ResizeManager';
import { CameraMode, OrbitControlManager } from '../controls/OrbitControlManager';
import { PointClickMovement } from '../controls/PointClickMovement';
import { PickablePlayer, PlayerContextPicker } from '../controls/PlayerContextPicker';
import { PlayerContextMenu, PlayerMenuData } from './player-context-menu/player-context-menu';
import { LightsManager } from '../lighting/LightsManager';
import { DebugHud } from '../debug/DebugHud';
import { WorldBillboards, WORLD_PAN_LIMIT } from '../online/Games/managers/WorldBillboards';

import { FloorManager } from '../environment/FloorManager';
import { SocketService } from '../../core/socket/socket.service';
import { MultiplayerManager } from '../online/multiplayer/MultiplayerManager';
import { AuthStateService } from '../../core/auth/auth-state.service';
import { ComposerService } from '../../social/services/composer.service';

@Component({
  selector: 'main-scenario',
  standalone: true,
  imports: [PlayerContextMenu],
  templateUrl: './main-scenario.html',
  styleUrl: './main-scenario.css',
})
export class MainScenario implements AfterViewInit, OnDestroy {
  private loopManager?: LoopManager;
  private multiplayer?: MultiplayerManager;

  private sceneManager!: SceneManager;
  private cameraManager!: CameraManager;
  private rendererManager!: RendererManager;

  private billboards?: WorldBillboards;
  private floorManager?: FloorManager;
  private debugHud?: DebugHud;
  private resizeManager?: ResizeManager;
  private orbitControls?: OrbitControlManager;
  private pointClick?: PointClickMovement;
  private playerPicker?: PlayerContextPicker;
  readonly playerMenu = signal<PlayerMenuData | null>(null);
  private playerMenuRequest = 0;
  readonly cameraMode = signal<CameraMode>('free');
  readonly hasPlayer = signal(false);
  readonly keyboardEnabled = signal(false);
  private permissionSub?: Subscription;
  private permissionSocket?: Socket;
  private postCreatedSub?: Subscription;
  /** true en cuanto Angular destruye el componente; las tareas asíncronas lo miran antes de crear nada. */
  private destroyed = false;

  private pickablePlayers(): PickablePlayer[] {
    const players: PickablePlayer[] = [];
    this.multiplayer?.remotePlayers.forEach((player, id) => {
      players.push({ id, username: player.username, mesh: player.mesh });
    });
    const local = this.multiplayer?.localPlayer;
    const username = this.auth.username();
    const id = this.socketService.getSocket().id;
    if (local && username && id) players.push({ id, username, mesh: local });
    return players;
  }

  closePlayerMenu(): void {
    if (!this.playerMenu()) return;
    this.playerMenuRequest++;
    this.ngZone.run(() => this.playerMenu.set(null));
  }

  private openPlayerMenu(player: PickablePlayer, x: number, y: number): void {
    const request = ++this.playerMenuRequest;
    const { clientWidth, clientHeight } = this.container.nativeElement;
    const position = {
      x: Math.max(12, Math.min(x + 14, clientWidth - 296)),
      y: Math.max(12, Math.min(y + 10, clientHeight - 310)),
    };
    const menu: PlayerMenuData = { playerId: player.id, username: player.username, ...position, status: 'loading' };
    this.ngZone.run(() => this.playerMenu.set(menu));
    const socket = this.socketService.getSocket();
    if (!socket.connected) {
      this.ngZone.run(() => this.playerMenu.set({ ...menu, status: 'error' }));
      return;
    }
    socket.timeout(3500).emit('get-player-context', { id: player.id }, (error: Error | null, result: unknown) => {
      if (this.destroyed || request !== this.playerMenuRequest) return;
      const info = result as { hasDrawing?: unknown; category?: unknown } | null;
      const valid = !error && typeof info?.hasDrawing === 'boolean'
        && (info.category === null || typeof info.category === 'string');
      this.ngZone.run(() => this.playerMenu.set(valid
        ? { ...menu, status: 'ready', hasDrawing: info.hasDrawing as boolean, category: info.category as string | null }
        : { ...menu, status: 'error' }));
    });
  }

  private refreshKeyboardPermission = (): void => {
    this.permissionSub?.unsubscribe();
    const userId = this.auth.userId();
    this.keyboardEnabled.set(false);
    if (!userId) return;
    this.permissionSub = this.http.get<{ keyboardEnabled: boolean }>(
      `${API_CONFIG.BASE_URL}/users/me/movement-controls`,
    ).subscribe({
      next: result => {
        if (this.auth.userId() === userId) this.keyboardEnabled.set(result.keyboardEnabled === true);
      },
      error: () => this.keyboardEnabled.set(false),
    });
  };

  setCameraMode(mode: CameraMode): void {
    if (mode !== 'free' && !this.multiplayer?.localPlayer) return;
    this.cameraMode.set(mode);
    this.closePlayerMenu();
    this.ngZone.runOutsideAngular(() => {
      this.multiplayer?.localController?.cancelDestination();
      // En la isométrica WASD desplaza la cámara; el Mii usa el teclado solo en tercera persona, sin permiso de admin.
      this.multiplayer?.localController?.setKeyboardEnabled(mode === 'third');
      this.orbitControls?.setMode(mode);
      this.orbitControls?.update(0, this.multiplayer?.localPlayer);
      this.multiplayer?.localController?.setKeyboardViewYaw(this.orbitControls?.movementYaw);
    });
    this.focusCameraCanvas();
  }

  private focusCameraCanvas(): void {
    const canvas = this.rendererManager?.renderer.domElement;
    if (canvas) canvas.focus({ preventScroll: true });
  }

  private setupMultiplayer(): void {
    if (!this.loopManager || !this.sceneManager || this.destroyed) return;
    this.multiplayer = new MultiplayerManager(
      this.socketService.getSocket(),
      this.sceneManager.scene,
      this.auth.isGuest() ? 'spectator' : 'player',
    );
  }

  constructor(
    private socketService: SocketService,
    private auth: AuthStateService,
    private composerService: ComposerService,
    private ngZone: NgZone,
    private http: HttpClient,
  ) {
    effect(() => {
      const role = this.auth.role();
      this.refreshKeyboardPermission();
      if (!this.multiplayer) return;

      const mode = role === 'guest' ? 'spectator' : 'player';

      console.log('🔁 Role changed →', role);

      // Fuera de Angular por lo mismo que la escena (ver ngAfterViewInit):
      // el personaje añade listeners de teclado que no tocan ninguna plantilla.
      this.ngZone.runOutsideAngular(() => {
        this.multiplayer?.setMode(mode);
      });
    });
  }

  @ViewChild('canvasContainer', { static: true })
  container!: ElementRef<HTMLDivElement>;

  ngAfterViewInit(): void {
    this.permissionSocket = this.socketService.getSocket();
    this.permissionSocket.on('movement-controls-changed', this.refreshKeyboardPermission);
    this.permissionSocket.on('connect', this.refreshKeyboardPermission);
    // La escena entera vive FUERA de la zona de Angular. Angular (zone.js) revisa
    // todos los componentes tras cada requestAnimationFrame, setInterval o evento;
    // el bucle 3D corre 60 veces por segundo y no cambia ninguna plantilla, así
    // que dentro de la zona Angular trabajaría en cada fotograma para nada.
    this.ngZone.runOutsideAngular(() => this.initScene());
  }

  private initScene(): void {
    const width = this.container.nativeElement.clientWidth;
    const height = this.container.nativeElement.clientHeight;

    /* =========================
       CORE
    ========================= */

    this.sceneManager = new SceneManager();
    this.cameraManager = new CameraManager(width, height);
    this.rendererManager = new RendererManager(
      this.container.nativeElement,
      width,
      height
    );

    /* =========================
       ENVIRONMENT
    ========================= */

    // Plaza estilo Wii U: el suelo visual es grande y se funde con la niebla;
    // la zona por la que se camina sigue siendo de 80x80 (CharacterController).
    this.floorManager = new FloorManager(this.sceneManager.scene, 600);
    new LightsManager(this.sceneManager.scene);
    this.sceneManager.setupEnvironment(this.rendererManager.renderer);

    this.loopManager = new LoopManager(
      this.rendererManager.renderer,
      this.sceneManager.scene,
      this.cameraManager.camera
    );

    /* =========================
       CAMERA
    ========================= */

    // 🔧 LÍMITE DE LA CÁMARA (Para no perderse en el vacío)
    const orbitControls = new OrbitControlManager(
      this.cameraManager.camera,
      this.rendererManager.renderer,
      WORLD_PAN_LIMIT,
      new THREE.Vector3(0, 27, 6),
    );
    this.orbitControls = orbitControls;
    this.rendererManager.renderer.domElement.tabIndex = 0;

    // -------------------------------------------------------------------------
    // 🔧 PUNTO DE ENFOQUE INICIAL (Donde mira la cámara al empezar)
    // -------------------------------------------------------------------------
    // Centro de la plaza, para encuadrar el óvalo de iconos.
    // -------------------------------------------------------------------------

    this.loopManager.addUpdateCallback((dt, time) => {
      this.multiplayer?.localController?.setKeyboardEnabled(this.cameraMode() === 'third');
      this.multiplayer?.localController?.setKeyboardViewYaw(this.orbitControls?.movementYaw);
      this.multiplayer?.update(dt);
      this.multiplayer?.sendUpdates(time);
      const hasPlayer = Boolean(this.multiplayer?.localPlayer);
      if (hasPlayer !== this.hasPlayer()) this.ngZone.run(() => {
        this.hasPlayer.set(hasPlayer);
        if (!hasPlayer) this.setCameraMode('free');
      });
      orbitControls.update(dt, this.multiplayer?.localPlayer);
      this.pointClick?.update();
    });

    this.pointClick = new PointClickMovement(
      this.rendererManager.renderer.domElement,
      this.cameraManager.camera,
      this.sceneManager.scene,
      () => this.cameraMode() === 'follow' ? this.multiplayer?.localController : undefined,
    );
    this.playerPicker = new PlayerContextPicker(
      this.rendererManager.renderer.domElement,
      this.cameraManager.camera,
      this.sceneManager.scene,
      () => this.pickablePlayers(),
      (player, x, y) => this.openPlayerMenu(player, x, y),
      () => this.closePlayerMenu(),
    );

    // 🛠️ DEBUG HUD (Coordenadas en pantalla + FPS + Draggable)
    const debugHud = new DebugHud(this.cameraManager.camera, orbitControls.target);
    this.debugHud = debugHud;
    this.loopManager.addUpdateCallback(() => debugHud.update());

    this.resizeManager = new ResizeManager(
      this.container.nativeElement,
      this.cameraManager.camera,
      this.rendererManager.renderer
    );

    // 🎨 CONEXIÓN COMPOSER -> 3D BUBBLE
    this.postCreatedSub = this.composerService.postCreated.subscribe((post) => {
      if (post.drawing_url && this.multiplayer?.localController) {
        // 1. Mostrar localmente
        this.multiplayer.localController.setSocialBubble(post.drawing_url);
        
        // 2. Notificar al servidor para que otros lo vean
        this.socketService.getSocket().emit('show-post-bubble', { 
            drawing_url: post.drawing_url 
        });
      }
    });

    /* =========================
       START LOOP
    ========================= */

    // Se empieza a dibujar ya: la plaza no espera al socket (hasta 3 s) ni a la
    // descarga del personaje. El multijugador y los datos de los carteles van
    // llegando después, sin bloquear.
    this.loopManager.start();
    /* =========================
       CARTELES (Steam, Discord, Spotify, AniList, Pixiv, Top Players)
    ========================= */
    const billboards = new WorldBillboards(this.sceneManager.scene, this.cameraManager.camera);
    this.billboards = billboards;
    // Cada cartel ya captura sus propios errores de red (muestra "Error de Red").
    billboards.init();

    // 🔥 Multijugador en paralelo (espera al socket y carga el personaje)
    this.setupMultiplayer();

    this.loopManager.addUpdateCallback((dt, time) => {
      // Jugadores que un cartel puede tapar (local + remotos)
      const players: THREE.Object3D[] = [];
      if (this.multiplayer?.localPlayer) players.push(this.multiplayer.localPlayer);
      this.multiplayer?.remotePlayers.forEach(p => players.push(p.mesh));

      billboards.update(dt, time, players);

      // Billboard logic para las burbujas sociales (Mirar cámara)
      if (this.multiplayer) {
        // Local
        const localPos = this.multiplayer.localPlayer?.position;
        if (localPos) {
          this.multiplayer.localController?.socialBubble?.update(this.cameraManager.camera, localPos);
        }

        // Remotos
        this.multiplayer.remotePlayers.forEach(p => {
          p.controller.socialBubble?.update(this.cameraManager.camera, p.mesh.position);
        });
      }
    });
  }

  ngOnDestroy(): void {
    console.log('💀 MainScenario DESTROYED - Cleaning up...');
    this.destroyed = true;
    this.permissionSub?.unsubscribe();
    this.permissionSocket?.off('movement-controls-changed', this.refreshKeyboardPermission);
    this.permissionSocket?.off('connect', this.refreshKeyboardPermission);

    if (this.multiplayer) {
      this.multiplayer.dispose();
    }

    if (this.loopManager) {
      this.loopManager.stop();
    }
    this.postCreatedSub?.unsubscribe();
    this.billboards?.dispose();
    this.debugHud?.dispose();
    this.floorManager?.dispose();
    this.sceneManager?.dispose();
    this.resizeManager?.dispose();
    this.pointClick?.dispose();
    this.playerPicker?.dispose();
    this.orbitControls?.dispose();
    this.rendererManager?.dispose();
  }
}
