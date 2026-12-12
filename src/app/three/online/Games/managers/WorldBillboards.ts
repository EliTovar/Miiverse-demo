// three/online/Games/managers/WorldBillboards.ts
import * as THREE from 'three';

import { BillboardConfig, SteamBillboardManager } from './SteamBillboardManager';
import { SteamService } from '../services/SteamService.service';
import { DiscordService } from '../services/DiscordService.service';
import { SpotifyService } from '../services/SpotifyService.service';
import { AnimeService } from '../services/AnimeService.service';
import { MangaService } from '../services/MangaService.service';
import { PixivService } from '../services/PixivService.service';
import { TopPlayersService } from '../services/TopPlayersService.service';

const BILLBOARD_SIZE = { w: 37, h: 27, r: 3.0 };
const BILLBOARD_HEIGHT = 48;
const SPREAD_X = 2.55;
const SPREAD_Z = 2;
/** Límite del centro de vista: borde de los carteles más cinco unidades. */
export const WORLD_PAN_LIMIT = {
  x: 40 * SPREAD_X + BILLBOARD_SIZE.w * 0.58 + 5,
  y: BILLBOARD_HEIGHT + BILLBOARD_SIZE.h / 2 + BILLBOARD_SIZE.w * 0.08 + 5,
  z: 40 * SPREAD_Z + BILLBOARD_SIZE.w * 0.58 + 5,
};

/** Conserva el orden del óvalo original y amplía su separación. */
function billboardPosition(x: number, z: number): BillboardConfig['position'] {
  return { x: x * SPREAD_X, y: BILLBOARD_HEIGHT, z: z * SPREAD_Z };
}

/**
 * Los 8 carteles del mundo 3D: qué muestran y dónde están.
 * En óvalo alrededor del centro (las posiciones originales del proyecto),
 * flotando alto como los iconos de la plaza de Wii U.
 * x: Izquierda(-) / Derecha(+)  |  y: Altura  |  z: Profundidad
 */
function billboardConfigs(): BillboardConfig[] {
  const steamService = new SteamService();
  const discordService = new DiscordService();
  const spotifyService = new SpotifyService();
  const animeService = new AnimeService();
  const mangaService = new MangaService();
  const pixivService = new PixivService();
  const topPlayersService = new TopPlayersService();

  return [
    // 1. Cartel de Tendencias (Trending) - Izquierda
    {
      title: 'Trending Now',
      subtitle: 'Top by Concurrent Players',
      icon: '🔥',
      color: '#66c0f4',
      position: billboardPosition(-15, -40),
      size: BILLBOARD_SIZE,
      fetchMethod: () => steamService.getTrendingGames(),
    },
    // 2. Cartel de Novedades (Recent) - Derecha
    {
      title: 'New Releases',
      subtitle: 'Latest on Steam Store',
      icon: '✨',
      color: '#00ff88',
      position: billboardPosition(15, -40),
      size: BILLBOARD_SIZE,
      fetchMethod: () => steamService.getRecentGames(),
    },
    // 3. Top Discord Servers
    {
      title: 'Top Discord Servers',
      subtitle: 'Most Members on Discord',
      authorPrefix: '',
      icon: '🚪',
      color: '#7289da', // Color Discord Blurple
      position: billboardPosition(-40, -20),
      size: BILLBOARD_SIZE,
      fetchMethod: async () => {
        const bots = await discordService.getTopBots();
        // Mapear a la interfaz SteamGame para compatibilidad con el billboard
        return bots.map((bot) => ({
          appid: parseInt(bot.id) || 0,
          name: bot.name,
          author: bot.description, // "4.3M miembros · 409K en línea"
          image: bot.image, // Icono del servidor (CDN de Discord)
        }));
      },
    },
    // 4. Spotify Top 5
    {
      title: 'Spotify Top 5',
      subtitle: 'Global Daily Charts',
      icon: '🎵',
      color: '#1DB954', // Spotify Green
      position: billboardPosition(15, 40),
      size: BILLBOARD_SIZE,
      fetchMethod: () => spotifyService.getTopSongs(),
    },
    // 5. Anime (AniList)
    {
      title: 'Top Anime',
      subtitle: 'Trending now on AniList',
      icon: '📺',
      color: '#ffc107',
      position: billboardPosition(-40, 20),
      size: BILLBOARD_SIZE,
      fetchMethod: () => animeService.getTopAnime(),
    },
    // 6. Manga (AniList)
    {
      title: 'Top Manga',
      subtitle: 'Trending now on AniList',
      icon: '📚',
      color: '#9c27b0',
      position: billboardPosition(40, -20),
      size: BILLBOARD_SIZE,
      fetchMethod: () => mangaService.getTopManga(),
    },
    // 7. Pixiv
    {
      title: 'Pixiv Daily',
      subtitle: 'Top Daily Illustrations',
      icon: '🎨',
      color: '#0096fa',
      position: billboardPosition(40, 20),
      size: BILLBOARD_SIZE,
      fetchMethod: () => pixivService.getDailyRanking(),
    },
    // 8. Top 5 Players: usuarios con más Yeahs recibidos esta semana
    {
      title: 'Top 5 Players',
      subtitle: 'Most Yeahs this week (Mon–Sun)',
      authorPrefix: '',
      emptyMessage: 'Aún sin Yeahs',
      icon: '👑',
      color: '#ff4444',
      position: billboardPosition(-15, 40),
      size: BILLBOARD_SIZE,
      fetchMethod: () => topPlayersService.getWeeklyTopPlayers(),
    },
  ];
}

/**
 * Crea, actualiza y libera todos los carteles del mundo. También detecta qué
 * carteles tapan a un jugador para volverlos semitransparentes.
 */
export class WorldBillboards {
  private readonly managers: SteamBillboardManager[];
  private readonly occlusionRaycaster = new THREE.Raycaster();
  private readonly direction = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly camera: THREE.Camera,
  ) {
    this.managers = billboardConfigs().map(
      (config) => new SteamBillboardManager(scene, camera, config),
    );
  }

  /** Carga los datos de todos los carteles. */
  init(): Promise<void[]> {
    return Promise.all(this.managers.map((m) => m.init()));
  }

  /** Llamar en cada frame. `players` son las mallas de los jugadores visibles. */
  update(dt: number, time: number, players: THREE.Object3D[]): void {
    this.updateOcclusion(players);
    this.managers.forEach((m) => m.update(dt, time));
  }

  dispose(): void {
    this.managers.forEach((m) => m.dispose());
  }

  private updateOcclusion(players: THREE.Object3D[]): void {
    // 1. Resetear estados de oclusión al inicio del frame
    this.managers.forEach((m) => m.setOccluded(false));

    const camPos = this.camera.position;
    const billMeshes = this.managers.map((m) => m.mesh);

    // 2. Detectar oclusión para cada jugador
    players.forEach((player) => {
      // Vector reutilizado: crear uno nuevo por jugador y fotograma solo da trabajo al recolector de basura.
      const direction = this.direction.subVectors(player.position, camPos).normalize();
      const distanceToPlayer = player.position.distanceTo(camPos);

      this.occlusionRaycaster.set(camPos, direction);
      const intersects = this.occlusionRaycaster.intersectObjects(billMeshes, true);

      for (const intersect of intersects) {
        // Si el objeto está más cerca que el jugador, lo marcamos como oclusor
        if (intersect.distance < distanceToPlayer - 1) {
          this.managers.forEach((m) => {
            if (m.mesh === intersect.object || m.mesh.children.includes(intersect.object)) {
              m.setOccluded(true);
            }
          });
        }
      }
    });
  }
}
