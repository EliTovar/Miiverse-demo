import { Pipe, PipeTransform } from '@angular/core';
import { backendUrl } from '../../../../core/config/api.config';

/** Foto de perfil de quien todavía no tiene una foto de su Mii: la cara del maniquí. */
export const MANNEQUIN_AVATAR = 'models/mii-parts/thumbs/mannequin/face.webp';

/**
 * Uso en una plantilla: `[src]="post.mii_avatar_url | miiAvatar"`.
 * Completa la ruta del retrato real y conserva el maniquí como imagen por defecto.
 */
@Pipe({ name: 'miiAvatar', standalone: true })
export class MiiAvatarPipe implements PipeTransform {
  transform(url: string | null | undefined): string {
    return !url || url.includes('ui-avatars.com') ? MANNEQUIN_AVATAR : backendUrl(url)!;
  }
}
