# Mii Creator en Miiverse

En el frontend local de desarrollo, **Mi Mii** (`/social/mii`) abre directamente el editor del repositorio de AnonymousUser98. Angular sirve el editor, sus modelos, texturas, audio y WASM en `/mii-creator/`, desde el mismo host y puerto que Miiverse. El backend usa su arranque habitual.

El editor forma parte de `Miiverse-demo-frontend` en la rama `desarrollo`. Se ejecuta con el frontend Angular y el backend Nest de Miiverse.

## Arranque

1. Ejecuta `npm ci` y `npm start` desde el frontend. Si ya tienes el paquete en `tools/mii-creator/vendor/public/`, el arranque usa esa copia. En un clon nuevo, `prestart` descarga el commit fijado del repositorio original y prepara los recursos. Entra a **Mi Mii** con tu sesión habitual.
2. Si necesitas instalar el paquete sin acceso a GitHub desde Git, extrae el contenido del [ZIP del commit d0fded9](https://github.com/AnonymousUser98/mii-creator/archive/d0fded9b77858c4ae1eca3aad4f808c365e33055.zip) en `tools/mii-creator/vendor/`. El directorio `vendor/public/` debe contener `index.html`, `FFLResHigh.dat` y el subdirectorio `dist/`.
3. Para compilar el frontend de desarrollo sin iniciarlo, ejecuta `npm run mii:prepare` y después `npm run build -- --configuration development`. Configura PostgreSQL y el backend por separado con las variables del proyecto.

## Uso

- **Crear desde cero** abre las plantillas **Male** y **Female**. **Editar mi Mii** abre el personaje guardado en tu cuenta. **Save & Exit** guarda el Mii en PostgreSQL y lo activa para la plaza. Salir sin guardar conserva la versión anterior.
- Si todavía no tienes un Mii en tu cuenta y hay uno de la versión anterior en el navegador, puedes abrirlo tras confirmar. Queda asociado a tu cuenta al guardarlo.
- Al entrar a la plaza, Socket.IO entrega la apariencia del jugador con su posición. Los demás clientes de desarrollo reconstruyen el personaje con los mismos recursos. Un guardado también actualiza la apariencia que ven los demás si el jugador sigue conectado.

## Mantenimiento

- Al guardar se genera el retrato frontal de 128 × 128 con el renderizador del editor. El PNG se persiste junto a los rasgos de la cuenta y se usa como foto de perfil social. Los Miis anteriores necesitan guardarse de nuevo para obtener su retrato.

- `prepare.cjs` conserva el paquete original y genera una copia local en `runtime/` con rutas relativas, una política que limita las conexiones a recursos del propio frontend y dos ajustes al bundle para inicializar el rostro y el audio. Las dos carpetas están ignoradas por Git. Angular copia `runtime/` al sitio en desarrollo y en producción. Para producción, el workflow de GitHub Pages ejecuta `npm run mii:prepare` antes de compilar.
- El backend añade `users.mii` al arrancar. El editor accede a los datos con las rutas autenticadas `GET /users/me/mii` y `PUT /users/me/mii`. Socket.IO comparte los rasgos de renderizado con la plaza.
- `creator-menu.js` conecta el flujo del editor con el guardado por cuenta. `creator-model.js` construye una copia animada para la plaza mediante un marco interno en el mismo frontend. El GLB se genera en cada navegador y permanece en memoria. Si un jugador no tiene Mii de Mii Creator, la plaza usa su Mii por piezas guardado en la cuenta o, si no tiene ninguno, el maniquí.
