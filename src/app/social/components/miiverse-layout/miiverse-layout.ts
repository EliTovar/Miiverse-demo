import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { catchError, filter, map, of, startWith, switchMap } from 'rxjs';
import { AuthStateService } from '../../../core/auth/auth-state.service';
import { ComposerService } from '../../services/composer.service';
import { API_CONFIG } from '../../../core/config/api.config';
import { MANNEQUIN_AVATAR } from '../shared/mii-avatar/mii-avatar.pipe';

/** Datos que cada ruta hija puede declarar en `data` para configurar el marco. */
interface LayoutRouteData {
  title?: string;
  showPostButton?: boolean;
  /** Usa casi todo el ancho de la pantalla (vista de moderación). */
  wide?: boolean;
}

/**
 * Marco visual estilo Miiverse de Wii U: menú lateral con iconos, barra superior
 * verde con el título de la sección y botón flotante "Publicar".
 * Envuelve las rutas de la red social y las de login/registro.
 */
@Component({
  selector: 'app-miiverse-layout',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './miiverse-layout.html',
  styleUrl: './miiverse-layout.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiiverseLayout {
  auth = inject(AuthStateService);
  private router = inject(Router);
  private composer = inject(ComposerService);
  private http = inject(HttpClient);
  private portraitRequest = computed(() => ({ id: this.auth.userId(), revision: this.auth.miiPortraitRevision() }));
  readonly portrait = toSignal(toObservable(this.portraitRequest).pipe(
    switchMap(({ id }) => id
      ? this.http.get<{ mii: { portrait?: string } | null }>(`${API_CONFIG.BASE_URL}/users/me/mii`).pipe(
          map(({ mii }) => mii?.portrait ?? MANNEQUIN_AVATAR),
          catchError(() => of(MANNEQUIN_AVATAR)),
          startWith(MANNEQUIN_AVATAR),
        )
      : of(MANNEQUIN_AVATAR)),
  ), { initialValue: MANNEQUIN_AVATAR });

  /** Datos de la ruta hija activa; se recalculan en cada navegación. */
  routeData = toSignal(
    this.router.events.pipe(
      filter(e => e instanceof NavigationEnd),
      startWith(null),
      map(() => this.deepestChildData()),
    ),
    { initialValue: {} as LayoutRouteData },
  );

  private deepestChildData(): LayoutRouteData {
    // Se lee del estado global del router: siempre refleja la ruta ya resuelta.
    let snapshot = this.router.routerState.snapshot.root;
    while (snapshot.firstChild) snapshot = snapshot.firstChild;
    return snapshot.data as LayoutRouteData;
  }

  openComposer() {
    this.composer.open();
  }

  logout() {
    this.auth.logout();
    this.router.navigate(['/social']);
  }
}
