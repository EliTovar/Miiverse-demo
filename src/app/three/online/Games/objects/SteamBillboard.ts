// three/Games/objects/SteamBillboard.ts

import * as THREE from 'three';

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = `
  uniform sampler2D tex1;
  uniform sampler2D tex2;
  uniform vec2 uvScale1;
  uniform vec2 uvScale2;
  uniform float transition;
  uniform float uOpacity;
  uniform float emissiveIntensity;
  varying vec2 vUv;

  // Rellena el rectángulo con un recorte centrado, sin deformar la imagen.
  vec4 samplePoster(sampler2D tex, vec2 scale) {
    vec2 uv = (vUv - 0.5) * scale + 0.5;
    return texture2D(tex, uv);
  }

  void main() {
    vec4 color1 = samplePoster(tex1, uvScale1);
    vec4 color2 = samplePoster(tex2, uvScale2);
    
    vec4 finalColor = mix(color1, color2, transition);
    
    // Multiplicar por intensidad de emisión y por opacidad externa
    gl_FragColor = vec4(finalColor.rgb * emissiveIntensity, finalColor.a * uOpacity);

    // Pasa el color de espacio lineal a sRGB: sin esto las imágenes se ven apagadas.
    #include <colorspace_fragment>
  }
`;

/** Opacidad del borde de cristal sin oclusión. */
const GLASS_OPACITY = 0.6;

export class SteamBillboard {
  public mesh: THREE.Group;

  private material: THREE.ShaderMaterial;
  /** Bloque de cristal que rodea la imagen (icono de la plaza de Wii U). */
  private glassMaterial: THREE.MeshPhysicalMaterial;
  
  private bitmapLoader = new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY' });
  private blackTex: THREE.Texture;

  private width: number;
  private height: number;
  private thickness: number;

  constructor(width = 20, height = 20, radius = 0.6, thickness = 2.4) {
    this.width = width;
    this.height = height;
    this.thickness = thickness;
    this.mesh = new THREE.Group();

    // 1. Inicializar texturas negras por defecto
    const blackData = new Uint8Array([10, 15, 23, 255]);
    const blackTex = new THREE.DataTexture(blackData, 1, 1, THREE.RGBAFormat);
    blackTex.needsUpdate = true;
    this.blackTex = blackTex;

    // 2. Crear forma con esquinas redondeadas
    const shape = this.createRoundedRectShape(width, height, radius);
    const geometry = new THREE.ShapeGeometry(shape);
    geometry.center();

    // NORMALIZACIÓN MANUAL DE UVs
    const uvAttribute = geometry.attributes['uv'];
    const positionAttribute = geometry.attributes['position'];
    
    if (uvAttribute && positionAttribute) {
        for (let i = 0; i < positionAttribute.count; i++) {
            const x = positionAttribute.getX(i);
            const y = positionAttribute.getY(i);
            const u = (x + width / 2) / width;
            const v = (y + height / 2) / height;
            uvAttribute.setXY(i, u, v);
        }
        uvAttribute.needsUpdate = true;
    }

    // 3. Material del póster con Shader Personalizado (GPU-side transitions)
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tex1: { value: this.blackTex },
        tex2: { value: this.blackTex },
        uvScale1: { value: new THREE.Vector2(1, 1) },
        uvScale2: { value: new THREE.Vector2(1, 1) },
        transition: { value: 1.0 },
        uOpacity: { value: 1.0 },
        emissiveIntensity: { value: 1.0 }
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      side: THREE.DoubleSide
    });

    this.poster = new THREE.Mesh(geometry, this.material);

    // 4. BLOQUE DE CRISTAL: borde grueso, redondeado y translúcido alrededor de la imagen.
    const rim = Math.max(width, height) * 0.08;
    const bevel = rim * 0.6;
    const frameShape = this.createRoundedRectShape(
      width + rim * 2 - bevel * 2,
      height + rim * 2 - bevel * 2,
      Math.max(radius + rim - bevel, 0.1),
    );

    const frameGeometry = new THREE.ExtrudeGeometry(frameShape, {
      steps: 1,
      depth: this.thickness,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelOffset: 0,
      bevelSegments: 6,
    });
    frameGeometry.center();

    this.glassMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xf4f8fb,
      roughness: 0.08,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: GLASS_OPACITY,
      depthWrite: false,
    });

    this.glass = new THREE.Mesh(frameGeometry, this.glassMaterial);

    // La imagen va justo delante de la cara frontal del cristal.
    this.poster.position.z = this.thickness / 2 + bevel + 0.02;
    this.poster.renderOrder = 1;

    this.mesh.add(this.glass);
    this.mesh.add(this.poster);
  }

  private poster: THREE.Mesh;
  private glass: THREE.Mesh;
  private hoverScale = 1;
  private targetHoverScale = 1;

  private createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
    const shape = new THREE.Shape();
    const x = -width / 2;
    const y = -height / 2;
    shape.moveTo(x, y + radius);
    shape.lineTo(x, y + height - radius);
    shape.quadraticCurveTo(x, y + height, x + radius, y + height);
    shape.lineTo(x + width - radius, y + height);
    shape.quadraticCurveTo(x + width, y + height, x + width, y + height - radius);
    shape.lineTo(x + width, y + radius);
    shape.quadraticCurveTo(x + width, y, x + width - radius, y);
    shape.lineTo(x + radius, y);
    shape.quadraticCurveTo(x, y, x, y + radius);
    return shape;
  }

  setPosition(x: number, y: number, z: number) {
    this.mesh.position.set(x, y, z);
  }

  private transitionAlpha = 1.0; 
  private transitionSpeed = 0.04;

  setImage(url: string) {
    // 🔥 ULTRA-OPTIMIZACIÓN: Cargar como ImageBitmap (decodificación en Worker)
    this.bitmapLoader.load(
      url,
      (imageBitmap) => {
        const texture = new THREE.Texture(imageBitmap);
        texture.colorSpace = THREE.SRGBColorSpace;
        
        // ⚡ DESACTIVAR MIPMAPS: Evita el pico de CPU/GPU al procesar la imagen nueva
        texture.generateMipmaps = false;
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        
        // 🧹 LIBERAR MEMORIA: Desechar la textura vieja que ya no se ve
        const oldTex = this.material.uniforms['tex1'].value;
        if (oldTex && oldTex !== this.blackTex) {
           oldTex.dispose();
        }

        // Rotar texturas
        this.material.uniforms['tex1'].value = this.material.uniforms['tex2'].value;
        this.material.uniforms['tex2'].value = texture;
        this.updateImageFit(imageBitmap.width, imageBitmap.height);
        this.transitionAlpha = 0; 
      },
      undefined,
      () => {
        this.setErrorMessage('⚠️ Error de Carga');
      }
    );
  }

  /** Cada textura conserva su propio encuadre durante la transición. */
  private updateImageFit(imageWidth: number, imageHeight: number): void {
    const panelAspect = this.width / this.height;
    const imageAspect = imageWidth / imageHeight;
    const previous: THREE.Vector2 = this.material.uniforms['uvScale1'].value;
    const current: THREE.Vector2 = this.material.uniforms['uvScale2'].value;
    previous.copy(current);
    current.set(Math.min(1, panelAspect / imageAspect), Math.min(1, imageAspect / panelAspect));
  }

  /** Muestra un texto en vez de imagen. `color`: rojo para errores, el del cartel para avisos. */
  public setErrorMessage(text: string, color = '#ff4444') {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(512 * this.width / this.height);
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Fondo claro, como el resto de la plaza
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(1, '#eceff3');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Franja de color arriba (rojo para errores, el del cartel para avisos)
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, 24);

    // Texto
    ctx.fillStyle = color;
    ctx.font = '800 46px Nunito, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, 246);

    ctx.fillStyle = '#777777';
    ctx.font = '700 24px Nunito, Arial, sans-serif';
    ctx.fillText('Reintentando en unos minutos...', canvas.width / 2, 310);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;

    // Rotar texturas
    // La textura que sale de tex1 ya no se muestra: se libera también si era otro
    // aviso (CanvasTexture). Antes esas se quedaban en la GPU con cada reintento.
    const oldTex = this.material.uniforms['tex1'].value;
    if (oldTex && oldTex !== this.blackTex && oldTex !== this.material.uniforms['tex2'].value) {
        oldTex.dispose();
    }

    this.material.uniforms['tex1'].value = this.material.uniforms['tex2'].value;
    this.material.uniforms['tex2'].value = texture;
    this.updateImageFit(canvas.width, canvas.height);
    
    // Si la textura anterior era negra, mostramos el error instantáneamente
    if (this.material.uniforms['tex1'].value === this.blackTex) {
        this.transitionAlpha = 1.0;
        this.material.uniforms['transition'].value = 1.0;
    } else {
        this.transitionAlpha = 0;
    }
  }

  private setFallback() {
    this.setImage('https://cdn.cloudflare.steamstatic.com/steam/apps/570/library_600x900_2x.jpg');
  }

  /** Al pasar el ratón el icono crece un poco, como al señalar un icono en Wii U. */
  onHover(active: boolean) {
    this.targetHoverScale = active ? 1.06 : 1;
  }

  update(time: number) {
    // 1. Manejar transición de imagen (Uniforme para el shader)
    if (this.transitionAlpha < 1) {
      this.transitionAlpha = Math.min(1, this.transitionAlpha + this.transitionSpeed);
      this.material.uniforms['transition'].value = this.transitionAlpha;
    }

    // 2. Escala suave al pasar el ratón
    this.hoverScale = THREE.MathUtils.lerp(this.hoverScale, this.targetHoverScale, 0.2);
    this.mesh.scale.setScalar(this.hoverScale);
  }

  /**
   * Gira el icono solo en horizontal hacia la cámara: se queda vertical, como en
   * la plaza de Wii U, y desde arriba se ve el grosor del cristal.
   */
  lookAt(camera: THREE.Camera) {
    const p = camera.position;
    this.mesh.lookAt(p.x, this.mesh.position.y, p.z);
  }

  setOpacity(val: number) {
    this.material.uniforms['uOpacity'].value = val;
    this.glassMaterial.opacity = GLASS_OPACITY * val;
  }

  dispose() {
    this.blackTex.dispose();
    this.material.uniforms['tex1'].value?.dispose();
    this.material.uniforms['tex2'].value?.dispose();
    this.material.dispose();
    this.glassMaterial.dispose();
    this.glass.geometry.dispose();
    this.poster.geometry.dispose();
  }
}
