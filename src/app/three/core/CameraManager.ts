// three/core/CameraManager.ts
import * as THREE from 'three';

export class CameraManager {
  camera: THREE.PerspectiveCamera;

  constructor(width: number, height: number) {
    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 1000);

    // -------------------------------------------------------------------------
    // 🔧 POSICIÓN INICIAL DE LA CÁMARA (MODIFICA AQUÍ)
    // Parámetros: (X, Y, Z) - Determina dónde empieza la cámara al cargar.
    // -------------------------------------------------------------------------
    // Plaza de Wii U: cámara lejana y alta con un ángulo de visión estrecho (40°),
    // así los iconos de delante y de atrás se ven de tamaño parecido.
    // Conserva la inclinación. En pantallas 4:3 se aleja un 25 % para
    // mantener los carteles laterales dentro del encuadre.
    const fit = THREE.MathUtils.clamp(1.67 / this.camera.aspect, 1, 1.25);
    this.camera.position.set(0, 27 + 144 * fit, 6 + 208.8 * fit);
    // -------------------------------------------------------------------------
  }
}
