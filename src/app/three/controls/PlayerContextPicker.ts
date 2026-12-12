import * as THREE from 'three';

export interface PickablePlayer {
  id: string;
  username: string;
  mesh: THREE.Object3D;
}

/** Selecciona el Mii más cercano bajo el cursor, también si es una malla hija. */
export class PlayerContextPicker {
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: THREE.Camera,
    private readonly scene: THREE.Scene,
    private readonly getPlayers: () => PickablePlayer[],
    private readonly onSelect: (player: PickablePlayer, x: number, y: number) => void,
    private readonly onClose: () => void,
  ) {
    canvas.addEventListener('contextmenu', this.onContextMenu);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onClose);
  }

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const players = this.getPlayers().filter(player => player.mesh.visible);
    const byMesh = new Map(players.map(player => [player.mesh, player]));
    this.pointer.set(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      -(event.clientY - rect.top) / rect.height * 2 + 1,
    );
    this.camera.updateMatrixWorld(true);
    this.scene.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    for (const hit of this.raycaster.intersectObjects([...byMesh.keys()], true)) {
      let object: THREE.Object3D | null = hit.object;
      while (object && object.visible) {
        const player = byMesh.get(object);
        if (player) {
          this.onSelect(player, event.clientX - rect.left, event.clientY - rect.top);
          return;
        }
        object = object.parent;
      }
    }
    this.onClose();
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 2) this.onClose();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') this.onClose();
  };

  dispose(): void {
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onClose);
  }
}
