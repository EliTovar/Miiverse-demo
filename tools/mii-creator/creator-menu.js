// Se inserta en el módulo del editor para mantener la edición y el guardado por cuenta en el mismo flujo.
let accountMii;
let unsavedMii;
let saveError;
let accountRequestId = 0;

function requestAccountMii(type, mii) {
  return new Promise((resolve, reject) => {
    const id = ++accountRequestId;
    const timer = setTimeout(() => {
      window.removeEventListener("message", receive);
      reject(new Error("El editor no pudo comunicarse con Miiverse."));
    }, 10000);

    function receive(event) {
      if (event.origin !== location.origin || event.source !== parent
        || event.data?.type !== "miiverse:account-mii" || event.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.mii);
    }

    window.addEventListener("message", receive);
    parent.postMessage({ type, id, mii }, location.origin);
  });
}

async function Library() {
  const menu = new Html("main").class("miiverse-avatar-menu").appendTo("body");
  shutdown = () => menu.cleanup();
  menu.append(new Html("h1").text("Mi Mii"));
  const status = new Html("p").attr({ role: "status" }).text("Cargando tu Mii…").appendTo(menu);
  try {
    await prepareFFLAsync();
    await ensureFFLReady();
    if (accountMii === undefined) accountMii = await requestAccountMii("miiverse:load-account-mii");
  } catch (error) {
    status.text(error.message);
    menu.append(new Html("button").text("Reintentar").on("click", () => { shutdown(); void Library(); }));
    return;
  }

  if (saveError) status.text(saveError);
  else status.cleanup();

  const ownMii = unsavedMii ?? accountMii?.editorData;
  const localMii = !ownMii && (await getAllMiis()).reverse().find(({ mii }) => {
    try { new Mii(mii).validate(); return true; }
    catch { return false; }
  });

  function edit(appearance) {
    shutdown();
    new MiiEditor2(0, async (data, shouldSave) => {
      if (shouldSave) await saveMiiverseMii(data);
      await Library();
    }, appearance);
  }

  if (ownMii || localMii) {
    menu.append(new Html("button").text("Editar mi Mii").on("click", () => {
      if (ownMii) return edit(ownMii);
      Modal_default.modal("Mii guardado en este navegador", "Si guardas los cambios, este Mii se asociará a tu cuenta actual.", "body",
        { text: "Continuar", callback: () => edit(localMii.mii) }, { text: "Cancelar" });
    }));
  }
  menu.append(new Html("button").text("Crear desde cero").on("click", newFromScratch));
}

const playableMiiFields = [
  "hatType", "hatCommonColor", "hatFavoriteColor", "shirtColor", "pantsColor",
  "shoesColor", "clothesType", "wigType", "eyeSclera",
];

async function createProfilePortrait(mii) {
  let timer;
  try {
    const { url } = await Promise.race([
      getMiiIcon(mii, "profile", "face", 128, 0, false),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("No se pudo generar el retrato del Mii.")), 15000);
      }),
    ]);
    return url;
  } finally {
    clearTimeout(timer);
  }
}

async function saveMiiverseMii(appearance) {
  const mii = new Mii(appearance);
  unsavedMii = appearance;
  try {
    const portrait = await createProfilePortrait(mii);
    accountMii = await requestAccountMii("miiverse:save-account-mii", {
      editorData: appearance,
      portrait,
      avatar: {
        studio: mii.exportHex("studioData"),
        parts: playableMiiFields.map(field => Number.isInteger(mii[field]) ? mii[field] : -1),
      },
    });
    unsavedMii = undefined;
    saveError = undefined;
  } catch (error) {
    saveError = `${error.message} Vuelve a editar el borrador para guardar.`;
  }
}
