// Se inserta en el módulo de Mii Creator para reutilizar su editor y su biblioteca local.
async function Library() {
  await prepareFFLAsync();
  await ensureFFLReady();
  currentShader = await getSetting("shaderType");
  currentBodyModel = await getSetting("bodyModel");

  const existing = (await getAllMiis()).reverse().find(({ mii }) => {
    try {
      new Mii(mii).validate();
      return true;
    } catch {
      return false;
    }
  });

  const menu = new Html("main").class("miiverse-avatar-menu").appendTo("body");
  shutdown = () => menu.cleanup();
  menu.append(new Html("h1").text("Mi Mii"));

  if (existing) {
    menu.append(new Html("button").text("Editar mi Mii").on("click", () => {
      shutdown();
      new MiiEditor2(0, async (appearance, shouldSave) => {
        if (shouldSave) await saveMiiverseMii(existing.id, appearance);
        await Library();
      }, existing.mii);
    }));
  }

  menu.append(new Html("button").text("Crear desde cero").on("click", newFromScratch));
}

const playableMiiFields = [
  "hatType", "hatCommonColor", "hatFavoriteColor", "shirtColor", "pantsColor",
  "shoesColor", "clothesType", "wigType", "eyeSclera",
];

async function saveMiiverseMii(id, appearance) {
  await import_localforage12.default.setItem(id, appearance);
  const mii = new Mii(appearance);
  localStorage.setItem("miiverse-playable-mii", JSON.stringify({
    studio: mii.exportHex("studioData"),
    parts: playableMiiFields.map(field => Number.isInteger(mii[field]) ? mii[field] : -1),
  }));
}
