function startMiiverseModelRenderer() {
  let queue = Promise.resolve();
  window.addEventListener("message", event => {
    if (event.origin !== location.origin || event.source !== parent || event.data?.type !== "miiverse:model-request") return;
    const { id, avatar } = event.data;
    queue = queue.then(async () => {
      try {
        const model = await exportMiiverseModel(avatar);
        parent.postMessage({ type: "miiverse:model-result", id, model }, location.origin, [model]);
      } catch (error) {
        console.error("No se pudo preparar el Mii para la plaza", error);
        parent.postMessage({ type: "miiverse:model-result", id, model: null, error: String(error) }, location.origin);
      }
    });
  });
  parent.postMessage({ type: "miiverse:model-ready" }, location.origin);
}

async function exportMiiverseModel(avatar) {
  const THREE = _THREE();
  const mii = new Mii(avatar.studio);
  playableMiiFields.forEach((field, i) => { mii[field] = avatar.parts[i]; });
  mii.validate();
  await prepareFFLAsync();
  await ensureFFLReady();
  const host = Object.assign(document.createElement("div"), { style: "width:256px;height:256px" });
  document.body.append(host);
  const preview = new Mii3DScene(mii, host, 1);
  const materials = new Set();
  const textures = new Set();
  try {
    await preview.init();
    await preview.updateBody(1);
    preview.mixer?.update(0);
    await preview.updateMiiHead();
    const scene = preview.getScene();
    scene.updateMatrixWorld(true);
    preview.animators.get("head_bone")?.();
    const model = clone(scene.getObjectByName(`${preview.type}-body-root`));
    const head = preview.getHead().clone(true);
    model.updateMatrixWorld(true);
    model.getObjectByName("head").attach(head);

    const meshes = [];
    model.traverse(object => { if (object.isMesh) meshes.push(object); });
    for (const mesh of meshes) {
      const material = mesh.material;
      const data = mesh.geometry.userData;
      const usesTintMask = data.modulateMode === FFLModulateMode.ALPHA_OPA;
      if (!material.isShaderMaterial && !usesTintMask) continue;
      const color = new THREE.Color();
      if (material.isShaderMaterial && material.color) color.copy(material.color);
      else if (Array.isArray(data.modulateColor)) color.fromArray(data.modulateColor);
      else if (data.modulateColor?.x !== undefined) color.setRGB(data.modulateColor.x, data.modulateColor.y, data.modulateColor.z);

      const charModel = preview.charModel;
      const part = data.modulateType;
      const mask = part === FFLModulateType.SHAPE_MASK;
      const target = mask ? charModel?._maskTargets[charModel.expression]
        : part === FFLModulateType.SHAPE_FACELINE ? charModel?._facelineTarget : null;
      const mode = target ? FFLModulateMode.TEXTURE_DIRECT : data.modulateMode;
      let map = material.map ?? null;
      if (target) {
        map = await renderTargetToDataTexture(target, preview.getRenderer());
        textures.add(map);
      }
      const exportMap = miiverseExportTexture(map, THREE, mode);
      if (exportMap && exportMap !== map) textures.add(exportMap);
      if (exportMap && mode === FFLModulateMode.TEXTURE_DIRECT) color.setRGB(1, 1, 1);
      if (mask && !exportMap) mesh.visible = false;
      const transparent = material.transparent || mask || part === FFLModulateType.SHAPE_NOSELINE
        || part === FFLModulateType.SHAPE_GLASS;
      mesh.material = new THREE.MeshStandardMaterial({ color, map: exportMap, roughness: 0.85,
        transparent, alphaTest: transparent ? 0.015 : 0, side: material.side, depthWrite: !transparent });
      materials.add(mesh.material);
    }

    const animations = miiverseBodyAnimations(model, THREE);
    return await new GLTFExporter().parseAsync(model, { binary: true, animations });
  } finally {
    for (const material of materials) material.dispose();
    for (const texture of textures) texture.dispose();
    preview.shutdown();
    preview.charModel?.dispose();
    preview.getRenderer().setAnimationLoop(null);
    preview.getRenderer().dispose();
    preview.getRenderer().forceContextLoss();
    host.remove();
  }
}

function miiverseExportTexture(texture, THREE, mode) {
  const image = texture?.image;
  if (!image?.width || !image.height) return null;
  const usesRedAsAlpha = mode === FFLModulateMode.ALPHA || mode === FFLModulateMode.LUMINANCE_ALPHA;
  const usesRedAsLuminance = mode === FFLModulateMode.ALPHA_OPA;
  const isImage = image instanceof HTMLImageElement || image instanceof HTMLCanvasElement || image instanceof ImageBitmap;
  if (isImage && !usesRedAsAlpha && !usesRedAsLuminance) return texture;
  if (!isImage && !image.data) return null;

  const { width, height, data } = image;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d");
  if (isImage) context.drawImage(image, 0, 0);
  const source = isImage ? context.getImageData(0, 0, width, height).data : data;
  const channels = source.length / (width * height);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, src = 0; i < rgba.length; i += 4, src += channels) {
    const red = source[src];
    const green = channels > 1 ? source[src + 1] : red;
    const blue = channels > 2 ? source[src + 2] : red;
    const luminance = mode === FFLModulateMode.LUMINANCE_ALPHA ? green : 255;
    rgba[i] = usesRedAsAlpha ? luminance : red;
    rgba[i + 1] = usesRedAsAlpha ? luminance : usesRedAsLuminance ? red : green;
    rgba[i + 2] = usesRedAsAlpha ? luminance : usesRedAsLuminance ? red : blue;
    rgba[i + 3] = usesRedAsAlpha ? red : !usesRedAsLuminance && channels === 4 ? source[src + 3] : 255;
  }
  context.putImageData(new ImageData(rgba, width, height), 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = texture.wrapS;
  map.wrapT = texture.wrapT;
  map.flipY = texture.flipY;
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function miiverseBodyAnimations(model, THREE) {
  const bones = ["arm_l1", "arm_r1", "foot_l1", "foot_r1"].map(name => model.getObjectByName(name));
  const clip = (name, duration, samples) => new THREE.AnimationClip(name, duration, bones.map((bone, index) => {
    const rest = bone.quaternion.clone();
    const axis = new THREE.Vector3(1, 0, 0).applyQuaternion(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
    const times = samples.map((_, frame) => frame * duration / (samples.length - 1));
    const values = samples.flatMap(amount => {
      const direction = index % 2 === 0 ? 1 : -1;
      const swing = new THREE.Quaternion().setFromAxisAngle(axis, amount * direction * (index < 2 ? -0.7 : 1));
      return swing.multiply(rest).toArray();
    });
    return new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, values);
  }));

  return [clip("idle", 1, [0, 0]), clip("walk", 0.8, [0, 0.45, 0, -0.45, 0]),
    clip("back", 1, [0, -0.35, 0, 0.35, 0]), clip("jump", 0.25, [0, 0.2, 0])];
}
