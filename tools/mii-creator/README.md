# Mii Creator en Miiverse

En el frontend local de desarrollo, **Mi Mii** (`/social/mii`) abre directamente el editor del repositorio de AnonymousUser98. Angular sirve el editor, sus modelos, texturas, audio y WASM en `/mii-creator/`, desde el mismo host y puerto que Miiverse. El backend usa su arranque habitual.

El editor forma parte de `Miiverse-demo-frontend` en la rama `desarrollo`. Se ejecuta con el frontend Angular y el backend Nest de Miiverse.

## Arranque

1. Si falta `vendor/`, extrae el contenido del [ZIP del commit d0fded9](https://github.com/AnonymousUser98/mii-creator/archive/d0fded9b77858c4ae1eca3aad4f808c365e33055.zip) en `tools/mii-creator/vendor/`. Deben existir `vendor/public/index.html`, `vendor/public/dist/main.js` y `vendor/public/FFLResHigh.dat`.
2. Ejecuta `npm start` desde el frontend. `prestart` prepara los archivos automáticamente. Entra a **Mi Mii** con tu sesión habitual.
3. Para compilar el frontend de desarrollo sin iniciarlo, ejecuta `npm run mii:prepare` y después `npm run build -- --configuration development`.

## Uso

- **Crear desde cero** abre las plantillas **Male** y **Female**. **Editar mi Mii** abre el personaje guardado en tu cuenta. **Save & Exit** guarda el Mii en PostgreSQL y lo activa para la plaza. Salir sin guardar conserva la versión anterior.
- Si todavía no tienes un Mii en tu cuenta y hay uno de la versión anterior en el navegador, puedes abrirlo tras confirmar. Queda asociado a tu cuenta al guardarlo.
- Al entrar a la plaza, Socket.IO entrega la apariencia del jugador con su posición. Los demás clientes de desarrollo reconstruyen el personaje con los mismos recursos. Un guardado también actualiza la apariencia que ven los demás si el jugador sigue conectado.

## Mantenimiento

- `prepare.cjs` conserva el paquete original y genera una copia local en `runtime/` con rutas relativas, una política que limita las conexiones a recursos del propio frontend y dos ajustes al bundle para inicializar el rostro y el audio. Las dos carpetas están ignoradas por Git. Angular copia `runtime/` únicamente en desarrollo.
- El backend añade `users.mii` al arrancar. El editor accede a los datos con las rutas autenticadas `GET /users/me/mii` y `PUT /users/me/mii`. Socket.IO comparte los rasgos de renderizado con la plaza.
- `creator-menu.js` conecta el flujo del editor con el guardado por cuenta. `creator-model.js` construye una copia animada para la plaza mediante un marco interno en el mismo frontend. El GLB se genera en cada navegador y permanece en memoria. La compilación de producción conserva el editor y el modelo de respaldo de Miiverse.
